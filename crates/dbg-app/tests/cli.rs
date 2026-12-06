//! 真的 `debug-port` 二进制跑一遍 `serve`：打出带令牌的地址，外壳照着连得上，Ctrl+C 能退出。

use std::io::{BufRead, BufReader, Read};
#[cfg(unix)]
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use dbg_core::wire::{Request, Response};
use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;

/// 另一头动作最多等这么久。
const WAIT: Duration = Duration::from_secs(20);

/// 读标准输出，取第一行里出现的地址。
fn first_url(stdout: impl Read + Send + 'static) -> String {
    let (found, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Some((_before, url)) = line.split_once("http://") {
                let _ = found.send(format!("http://{url}"));
                return;
            }
        }
    });
    rx.recv_timeout(WAIT)
        .expect("debug-port 没有打出地址")
        .trim()
        .to_owned()
}

/// 把地址拆成“主机:端口”和 `#` 片段里的令牌。
fn split_url(url: &str) -> (String, String) {
    let rest = url.strip_prefix("http://").expect("地址以 http:// 开头");
    let (addr, token) = rest.split_once("/#").expect("令牌在 # 片段里");
    (addr.to_owned(), token.to_owned())
}

fn start_serve() -> Child {
    Command::new(env!("CARGO_BIN_EXE_debug-port"))
        .args(["serve", "--listen", "127.0.0.1:0"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        // 自己一个进程组，发给它的信号不会波及测试进程。
        .process_group(0)
        .spawn()
        .expect("起得来 debug-port")
}

#[test]
fn serve_prints_an_address_a_shell_can_connect_to_and_exits_on_ctrl_c() {
    let mut child = start_serve();

    let url = first_url(child.stdout.take().unwrap());
    let (addr, token) = split_url(&url);
    assert!(
        addr.starts_with("127.0.0.1:"),
        "只监听回环地址，地址是 {addr}"
    );
    assert_eq!(token.len(), 64);

    tokio::runtime::Runtime::new().unwrap().block_on(async {
        let request = format!("ws://{addr}/ws?token={token}")
            .into_client_request()
            .unwrap();
        let (mut shell, _response) = connect_async(request).await.expect("外壳连得上");

        let ping = Request {
            id: Some(1),
            method: "ping".into(),
            params: serde_json::json!({}),
        };
        shell
            .send(WsMessage::text(serde_json::to_string(&ping).unwrap()))
            .await
            .unwrap();
        let answer = tokio::time::timeout(WAIT, shell.next())
            .await
            .expect("核心没有回答 ping")
            .expect("外壳断了")
            .unwrap()
            .into_text()
            .expect("回答是文本")
            .to_string();
        let answer: Response = serde_json::from_str(&answer).unwrap();
        assert_eq!(
            answer,
            Response::ok(Some(1), serde_json::json!({ "pong": true }))
        );
    });

    // Ctrl+C：发 SIGINT，它该自己收尾退出。
    let signaled = Command::new("kill")
        .args(["-INT", &child.id().to_string()])
        .status()
        .expect("发得出 SIGINT");
    assert!(signaled.success(), "SIGINT 没发出去");

    let deadline = Instant::now() + WAIT;
    let status = loop {
        match child.try_wait().expect("等得到退出状态") {
            Some(status) => break status,
            None if Instant::now() > deadline => {
                let _ = child.kill();
                panic!("Ctrl+C 之后 debug-port 没有退出")
            }
            None => std::thread::sleep(Duration::from_millis(20)),
        }
    };
    assert!(status.success(), "退出状态是 {status}");
}
