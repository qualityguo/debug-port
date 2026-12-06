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

/// 跑着的 `debug-port serve`。测试中途失败时由 [`Drop`] 收掉，不留孤儿进程。
struct Serve(Child);

impl Serve {
    fn start() -> Self {
        Serve(
            Command::new(env!("CARGO_BIN_EXE_debug-port"))
                .args(["serve", "--listen", "127.0.0.1:0"])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::inherit())
                // 自己一个进程组，发给它的信号不会波及测试进程。
                .process_group(0)
                .spawn()
                .expect("起得来 debug-port"),
        )
    }

    /// 等它自己退出，返回退出状态；超时就当失败。
    fn finish(mut self) -> std::process::ExitStatus {
        let deadline = Instant::now() + WAIT;
        loop {
            match self.0.try_wait().expect("等得到退出状态") {
                Some(status) => {
                    // 已经退出，不用再收。
                    std::mem::forget(self);
                    return status;
                }
                None if Instant::now() > deadline => panic!("Ctrl+C 之后 debug-port 没有退出"),
                None => std::thread::sleep(Duration::from_millis(20)),
            }
        }
    }
}

impl Drop for Serve {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

/// 给它发 Ctrl+C（SIGINT；它自己一个进程组，只发给它）。
fn press_ctrl_c(serve: &Serve) {
    let signaled = Command::new("kill")
        .args(["-INT", &serve.0.id().to_string()])
        .status()
        .expect("发得出 SIGINT");
    assert!(signaled.success(), "SIGINT 没发出去");
}

fn ping_request(id: u64) -> WsMessage {
    let request = Request {
        id: Some(id),
        method: "ping".into(),
        params: serde_json::json!({}),
    };
    WsMessage::text(serde_json::to_string(&request).unwrap())
}

#[test]
fn serve_prints_an_address_a_shell_can_connect_to_and_exits_on_ctrl_c() {
    let mut serve = Serve::start();

    let url = first_url(serve.0.stdout.take().unwrap());
    let (addr, token) = split_url(&url);
    assert!(
        addr.starts_with("127.0.0.1:"),
        "只监听回环地址，地址是 {addr}"
    );
    assert_eq!(token.len(), 64);

    let runtime = tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(async {
        let request = format!("ws://{addr}/ws?token={token}")
            .into_client_request()
            .unwrap();
        let (mut shell, _response) = connect_async(request).await.expect("外壳连得上");

        shell.send(ping_request(1)).await.unwrap();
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

    press_ctrl_c(&serve);
    let status = serve.finish();
    assert!(status.success(), "退出状态是 {status}");
}

#[test]
fn serve_exits_on_ctrl_c_while_a_shell_is_still_connected() {
    let mut serve = Serve::start();

    let url = first_url(serve.0.stdout.take().unwrap());
    let (addr, token) = split_url(&url);

    // 外壳连着不放，像界面的页面一直开着那样。
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let mut shell = runtime.block_on(async {
        let request = format!("ws://{addr}/ws?token={token}")
            .into_client_request()
            .unwrap();
        let (mut shell, _response) = connect_async(request).await.expect("外壳连得上");
        shell.send(ping_request(1)).await.unwrap();
        let answer = tokio::time::timeout(WAIT, shell.next())
            .await
            .expect("核心没有回答 ping")
            .expect("外壳断了")
            .unwrap();
        assert!(answer.is_text());
        shell
    });

    press_ctrl_c(&serve);
    let status = serve.finish();
    assert!(status.success(), "退出状态是 {status}");

    // 实例关掉后，连着的外壳也该被断开。
    let closed = runtime.block_on(async {
        tokio::time::timeout(WAIT, shell.next())
            .await
            .expect("实例关掉后外壳没有被断开")
    });
    assert!(
        matches!(closed, None | Some(Err(_)) | Some(Ok(WsMessage::Close(_)))),
        "{closed:?}"
    );
}
