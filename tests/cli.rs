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

/// 后台线程把一整股输出收成字符串，收完发回。
fn collect_output(stderr: impl Read + Send + 'static) -> std::sync::mpsc::Receiver<String> {
    let (found, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let text = BufReader::new(stderr)
            .lines()
            .map_while(Result::ok)
            .collect::<Vec<_>>()
            .join("\n");
        let _ = found.send(text);
    });
    rx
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
    /// 起一个 serve：实例发现文件写进测试专用目录（[`temp_dir`]），不碰默认
    /// 发现目录——别的测试（尤其 MCP 子进程的实例扫描）不该看见它。
    fn start_isolated(tag: &str) -> (Self, std::path::PathBuf) {
        let dir = temp_dir(tag);
        let serve = Self::start_with(
            &["serve", "--listen", "127.0.0.1:0"],
            &[(
                "DEBUG_PORT_INSTANCE_DIR",
                dir.to_string_lossy().into_owned(),
            )],
        );
        (serve, dir)
    }

    /// 同 [`Self::start_with`]，但标准错误也接回来：单实例守卫的拒绝文案
    /// （票 single-instance）写在标准错误上，测试要断言它。
    fn start_with_captured_stderr(
        args: &[&str],
        env: &[(&str, String)],
    ) -> (Self, std::sync::mpsc::Receiver<String>) {
        let mut command = Command::new(env!("CARGO_BIN_EXE_debug-port"));
        command.args(args);
        for (name, value) in env {
            command.env(name, value);
        }
        let mut child = command
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .process_group(0)
            .spawn()
            .expect("起得来 debug-port");
        let stderr = child.stderr.take().unwrap();
        let receiver = collect_output(stderr);
        (Serve(child), receiver)
    }

    /// 带上参数和环境变量起 `debug-port`。
    fn start_with(args: &[&str], env: &[(&str, String)]) -> Self {
        let mut command = Command::new(env!("CARGO_BIN_EXE_debug-port"));
        command.args(args);
        for (name, value) in env {
            command.env(name, value);
        }
        Serve(
            command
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

/// 给它发 SIGTERM（kill 的默认信号；票 sigterm-leftover-instance/01 的场景）。
fn send_sigterm(serve: &Serve) {
    let signaled = Command::new("kill")
        .args([&serve.0.id().to_string()])
        .status()
        .expect("发得出 SIGTERM");
    assert!(signaled.success(), "SIGTERM 没发出去");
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
    let (mut serve, dir) = Serve::start_isolated("serve-ctrl-c");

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
            Response::ok(Some(1), serde_json::json!({ "pong": true, "gui": true }))
        );
    });

    press_ctrl_c(&serve);
    let status = serve.finish();
    assert!(status.success(), "退出状态是 {status}");
    sweep_instances(&dir);
}

#[test]
fn serve_exits_on_ctrl_c_while_a_shell_is_still_connected() {
    let (mut serve, dir) = Serve::start_isolated("serve-shell");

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
    sweep_instances(&dir);
}

#[test]
fn serve_exits_on_sigterm_and_removes_the_discovery_file() {
    let (mut serve, dir) = Serve::start_isolated("serve-sigterm");

    let url = first_url(serve.0.stdout.take().unwrap());
    let (_addr, _token) = split_url(&url);
    // 实例活着，发现文件在。
    let file = dbg_app::discovery::instance_path(&dir, None);
    assert!(file.exists(), "起实例后该有发现文件");

    // kill（SIGTERM）走与 Ctrl+C 同一条收尾（票 sigterm-leftover-instance/01）：
    // 此前默认信号直接掐死进程，发现文件没人删——MCP 懒重连连着死地址，
    // 看门狗放弃后无人拉起。
    send_sigterm(&serve);
    let status = serve.finish();
    assert!(status.success(), "退出状态是 {status}");
    assert!(
        !file.exists(),
        "SIGTERM 收尾该删掉发现文件，不能留死文件坑懒重连"
    );
    sweep_instances(&dir);
}

/// 把 `dir` 里还活着的实例收掉（SIGKILL）：测试中途失败或被自动拉起捞起来的
/// 实例都不该漏成孤儿进程（正常退出的实例自己会删发现文件，这里兜底）。
fn sweep_instances(dir: &std::path::Path) {
    for instance in dbg_app::discovery::find_alive(dir) {
        let _ = Command::new("kill")
            .args(["-KILL", &instance.pid.to_string()])
            .status();
    }
}

/// 每条测试自己的临时目录。
fn temp_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-cli-{tag}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// 等一个文件里出现内容，返回它。
fn read_when_written(path: &std::path::Path) -> String {
    let deadline = Instant::now() + WAIT;
    loop {
        match std::fs::read_to_string(path) {
            Ok(text) if !text.trim().is_empty() => return text.trim().to_owned(),
            _ if Instant::now() > deadline => panic!("{} 一直没有写进东西", path.display()),
            _ => std::thread::sleep(Duration::from_millis(20)),
        }
    }
}

#[test]
fn running_debug_port_without_arguments_hands_the_address_to_the_browser() {
    let dir = temp_dir("browser");
    // 假浏览器：把它收到的参数原样写进文件。
    let script = dir.join("browser.sh");
    let seen = dir.join("seen.txt");
    std::fs::write(
        &script,
        format!(
            "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"{}\"\n",
            seen.display()
        ),
    )
    .unwrap();
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();

    let mut serve = Serve::start_with(
        &[],
        &[
            ("BROWSER", script.to_string_lossy().into_owned()),
            (
                "DEBUG_PORT_INSTANCE_DIR",
                dir.to_string_lossy().into_owned(),
            ),
        ],
    );
    let url = read_when_written(&seen);

    let (addr, token) = split_url(&url);
    assert!(addr.starts_with("127.0.0.1:"), "地址是 {addr}");
    assert_eq!(token.len(), 64, "令牌在地址的 # 片段里");
    // 标准输出上也有一行。
    let printed = first_url(serve.0.stdout.take().unwrap());
    assert_eq!(printed, url);

    press_ctrl_c(&serve);
    let status = serve.finish();
    assert!(status.success(), "退出状态是 {status}");
    sweep_instances(&dir);
}

#[test]
fn mcp_lists_its_tools_over_stdio_and_says_why_a_call_fails() {
    let dir = temp_dir("mcp");
    let child = Command::new(env!("CARGO_BIN_EXE_debug-port"))
        .args(["mcp"])
        // 实例发现目录隔离：只扫测试自己的目录，别的测试（serve 类）的真实例
        // 不该被当成这里的结果。
        .env("DEBUG_PORT_INSTANCE_DIR", &dir)
        // 这个用例只验「列工具 + 调用失败的文案」，不验自动拉起（那在 dbg-mcp
        // 的 autostart 测试里用假拉起覆盖）。开关不关的话，MCP 子进程会在后台
        // 真拉起一个 serve：它和 id=2 的回答竞速（实例就绪时重绑逮住，回答变
        // 「终端页未连接」），且 MCP 进程退出后留一个收不掉的孤儿 serve。
        .env("DBGMCP_AUTOSTART_GUI", "0")
        // 自动拉起日志也落进自己的目录，不跟别的运行混写。
        .env("DBGMCP_LOG_DIR", &dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .process_group(0)
        .spawn()
        .expect("起得来 debug-port mcp");
    // 中途失败也不留孤儿进程。
    struct Kill(Child);
    impl Drop for Kill {
        fn drop(&mut self) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
    let mut child = Kill(child);

    use std::io::Write;
    let mut stdin = child.0.stdin.take().unwrap();
    let stdout = child.0.stdout.take().unwrap();
    let lines = std::thread::spawn(move || {
        BufReader::new(stdout)
            .lines()
            .map_while(Result::ok)
            .map(|line| line.trim().to_owned())
            .filter(|line| !line.is_empty())
            .collect::<Vec<_>>()
    });

    let mut send = |message: &str| {
        stdin.write_all(message.as_bytes()).unwrap();
        stdin.write_all(b"\n").unwrap();
        stdin.flush().unwrap();
    };
    send(
        r#"{"jsonrpc":"2.0","id":0,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"cli-test","version":"0"}}}"#,
    );
    send(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#);
    send(r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#);
    send(
        r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"send","arguments":{"conn_id":"gui:0","text":"a"}}}"#,
    );
    drop(stdin);

    let deadline = Instant::now() + WAIT;
    while !lines.is_finished() {
        assert!(
            Instant::now() < deadline,
            "debug-port mcp 没有在标准输入关掉后退出"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
    let answers = lines.join().unwrap().join("\n");
    let listed = answers
        .lines()
        .find(|line| line.contains(r#""id":1"#))
        .expect("有 tools/list 的回答");
    assert!(
        listed.contains(r#""name":"send""#) && listed.contains(r#""name":"recv""#),
        "{listed}"
    );
    let called = answers
        .lines()
        .find(|line| line.contains(r#""id":2"#))
        .expect("有 tools/call 的回答");
    assert!(called.contains("没有在运行"), "{called}");
    // 收尾兜底：这个目录里不该再有活着的实例。
    sweep_instances(&dir);
}

// ---- 票 single-instance：默认单实例，多实例显式命名 ----

#[test]
fn a_second_serve_in_the_same_directory_is_rejected_with_the_running_url() {
    let dir = temp_dir("single-instance");
    let instance_dir_env = dir.to_string_lossy().into_owned();
    let (mut first, _) = Serve::start_with_captured_stderr(
        &["serve", "--listen", "127.0.0.1:0"],
        &[("DEBUG_PORT_INSTANCE_DIR", instance_dir_env.clone())],
    );
    let url = {
        // 第一个实例的地址从标准输出拿（captured 变体的标准输出是接回的）。
        let stdout = first.0.stdout.take().expect("标准输出是接回的");
        first_url(stdout)
    };

    // 默认实例已在跑：同目录再跑一次 serve 被单实例守卫拒绝（退出非零），
    // 文案里有现有实例的 gui_url 和「并行隔离用 --instance <名字>」的逃生口。
    let (second, stderr) = Serve::start_with_captured_stderr(
        &["serve", "--listen", "127.0.0.1:0"],
        &[("DEBUG_PORT_INSTANCE_DIR", instance_dir_env)],
    );
    let status = second.finish();
    assert!(!status.success(), "第二个 serve 应该被拒绝：{status}");
    let message = stderr
        .recv_timeout(WAIT)
        .expect("守卫的拒绝文案写在标准错误上");
    assert!(message.contains(&url), "文案要带现有实例的地址：{message}");
    assert!(
        message.contains("--instance"),
        "文案要带逃生口提示：{message}"
    );

    press_ctrl_c(&first);
    assert!(first.finish().success());
    sweep_instances(&dir);
}

#[test]
fn a_named_instance_lands_in_its_own_discovery_file() {
    let dir = temp_dir("named-instance");
    let serve = Serve::start_with(
        &["serve", "--listen", "127.0.0.1:0", "--instance", "lab"],
        &[(
            "DEBUG_PORT_INSTANCE_DIR",
            dir.to_string_lossy().into_owned(),
        )],
    );

    // 命名实例落同名发现文件 instance-lab.json，名字进了文件内容。
    let file = read_when_written(&dir.join("instance-lab.json"));
    let info: dbg_app::discovery::InstanceInfo = serde_json::from_str(&file).unwrap();
    assert_eq!(info.name.as_deref(), Some("lab"), "名字进发现内容：{file}");

    // 默认实例的位置空着：命名实例不占 instance.json。
    assert!(!dir.join("instance.json").exists());

    press_ctrl_c(&serve);
    let status = serve.finish();
    assert!(status.success(), "退出状态是 {status}");
    sweep_instances(&dir);
}
