//! 协议层测试（接缝 2）：wait_for / send_and_wait 接上票 06 的等待状态机。
//!
//! 时间驱动的判定（宽限期、超时）用注入的假钟测：测试拨表推进，不真睡等。
//! 板子数据由拨表任务在等待进行中写进 SSH 假板子——recv 是游标语义，连接建好
//! 之后写的数据都会送到等待循环。

use std::path::PathBuf;

use dbg_mcp::{DebugPortMcp, FakeClock};
use dbg_transport::testutil::{BoardWriter, SshTestServer};
use rmcp::ServiceExt;
use rmcp::model::CallToolRequestParams;
use rmcp::service::{RoleClient, RunningService};
use serde_json::{Value, json};

/// 发现文件的目录，每条测试自己的。
fn instance_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-mcp-wait-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn start_an_instance_in(dir: &std::path::Path) -> (dbg_app::Instance, SshTestServer) {
    let board = SshTestServer::start().await.unwrap();
    std::fs::write(dir.join("settings.json"), r#"{ "idle_exit_seconds": 0 }"#).unwrap();
    let instance = dbg_app::serve(dbg_app::Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(dir.to_path_buf()),
        instance_name: None,
        settings_path: Some(dir.join("settings.json")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![board.spec()],
    })
    .await
    .unwrap();
    board.wait_for_shell().await;
    // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这些夹具不测
    // 审批，挂一个自动批准人替界面点框。
    dbg_app::testutil::auto_approve(&instance).await;
    (instance, board)
}

/// 内存里把 MCP 客户端和服务接起来（服务用注入的假钟），初始化完。
async fn mcp_client(server: DebugPortMcp) -> RunningService<RoleClient, ()> {
    let (client_transport, server_transport) = tokio::io::duplex(64 * 1024);
    tokio::spawn(async move {
        let service = server.serve(server_transport).await.unwrap();
        service.waiting().await.unwrap();
    });
    ().serve(client_transport).await.unwrap()
}

/// 调一个工具。成功回来结构化结果；工具报错回来错误的话。
async fn call(
    client: &RunningService<RoleClient, ()>,
    name: &str,
    args: Value,
) -> Result<Value, String> {
    let mut params = CallToolRequestParams::new(name.to_owned());
    params.arguments = Some(serde_json::from_value(args).unwrap());
    let result = client.call_tool(params).await;
    match result {
        Ok(result) => {
            assert!(
                !result.is_error.unwrap_or(false),
                "{name} 报错：{:?}",
                result.content
            );
            let structured = result.structured_content.expect("工具回结构化结果");
            Ok(serde_json::to_value(structured).unwrap())
        }
        Err(error) => Err(error.to_string()),
    }
}

/// 拨表任务：慢速推进假钟（等待循环的时间流），到点把各段数据写进板子。
/// `writes` 是（第几次拨表, 数据）：分开写才能分开喂——一轮 recv 一份，帧的
/// 起始和结束落在不同轮里（同轮里 pattern 判定先赢，见旧版 `_gui_wait`）。
fn drive(clock: FakeClock, writer: BoardWriter, writes: &[(usize, String)], steps: usize) {
    let writes: Vec<(usize, Vec<u8>)> = writes
        .iter()
        .map(|(at, data)| (*at, data.as_bytes().to_vec()))
        .collect();
    tokio::spawn(async move {
        for i in 0..steps {
            clock.advance(0.1);
            for (at, data) in &writes {
                if i == *at {
                    writer.write(data);
                }
            }
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
        }
    });
}

fn start_marker(uid: &str) -> String {
    format!("\x1b]3008;start={uid};type=command;cwd=/\x1b\\")
}

fn end_marker(uid: &str, exit: &str) -> String {
    format!("\x1b]3008;end={uid};exit={exit}\x1b\\")
}

/// 一条完整命令帧：起始标记 + 输出 + 结束标记。
fn frame(uid: &str, body: &str, exit: &str) -> String {
    format!("{}{body}{}", start_marker(uid), end_marker(uid, exit))
}

/// 带假钟的一整套环境：MCP 客户端 + 板子（写入把手从它拿） + 假钟。
async fn env() -> (
    PathBuf,
    dbg_app::Instance,
    SshTestServer,
    RunningService<RoleClient, ()>,
    FakeClock,
) {
    let dir = instance_dir();
    let (instance, board) = start_an_instance_in(&dir).await;
    let clock = FakeClock::new();
    let server = DebugPortMcp::connect_with(&dir, dbg_mcp::Clock::Fake(clock.clone()))
        .await
        .unwrap();
    let client = mcp_client(server).await;
    (dir, instance, board, client, clock)
}

/// 帧结束是权威边界：wait_for 等到命令帧结束立即返回，带 exit 退出码。
#[tokio::test]
async fn frame_end_is_the_authoritative_boundary_with_exit_code() {
    let (dir, instance, board, mut client, clock) = env().await;
    let writer = board.writer();
    // 起始帧先到（宽限期内认领），输出和结束帧后到：结束帧是权威边界。
    drive(
        clock.clone(),
        writer,
        &[
            (2, start_marker("u1")),
            (30, format!("READY\r\n{}", end_marker("u1", "success"))),
        ],
        60,
    );
    let out = call(
        &client,
        "wait_for",
        json!({ "conn_id": "gui:0", "pattern": "READY", "timeout": 5.0 }),
    )
    .await
    .unwrap();
    assert_eq!(out["matched"], true, "{out}");
    assert_eq!(out["frame"], true, "{out}");
    assert_eq!(out["exit"], "success", "{out}");
    assert_eq!(out["match"], "READY", "{out}");
    assert_eq!(out["conn_id"], "gui:0");
    assert!(out["text"].as_str().unwrap().contains("READY"), "{out}");
    // bytes 是帧文本的原始字节数；text 是清洗后的，两者不必相等。
    assert!(out["bytes"].as_u64().unwrap() > 0);

    client.close().await.unwrap();
    instance.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// 正则命中提前返回：帧还开着时不傻等帧结束，带提示。
#[tokio::test]
async fn a_regex_hit_returns_early_while_the_frame_is_still_open() {
    let (dir, instance, board, mut client, clock) = env().await;
    let writer = board.writer();
    drive(
        clock.clone(),
        writer,
        &[(2, format!("{}READY printed\r\n", start_marker("u2")))],
        40,
    );
    let out = call(
        &client,
        "wait_for",
        json!({ "conn_id": "gui:0", "pattern": "READY", "timeout": 5.0 }),
    )
    .await
    .unwrap();
    assert_eq!(out["matched"], true, "{out}");
    assert_eq!(out["match"], "READY", "{out}");
    assert!(out["note"].as_str().unwrap().contains("提前返回"), "{out}");
    assert!(out.get("frame").is_none(), "帧没结束就不算帧结局：{out}");

    client.close().await.unwrap();
    instance.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// 行为修正（附录 C 第 3 条）：字面量模式帧边界同生效——帧输出里出现该字面量
/// 也按命中返回，不再因为「帧没结束」报未命中。
#[tokio::test]
async fn a_literal_pattern_hits_inside_frame_output_before_the_frame_ends() {
    let (dir, instance, board, mut client, clock) = env().await;
    let writer = board.writer();
    drive(
        clock.clone(),
        writer,
        &[(2, format!("{}boot ok, continuing\r\n", start_marker("u3")))],
        40,
    );
    let out = call(
        &client,
        "wait_for",
        json!({ "conn_id": "gui:0", "pattern": "boot ok", "is_regex": false, "timeout": 5.0 }),
    )
    .await
    .unwrap();
    assert_eq!(out["matched"], true, "{out}");
    assert_eq!(out["match"], "boot ok", "{out}");
    assert!(out.get("note").is_none(), "字面量分支从不带提示：{out}");

    client.close().await.unwrap();
    instance.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// 回退路径：宽限期内没见到命令帧起始 = 无 shell 集成，pattern 照样命中（不带帧提示）。
#[tokio::test]
async fn without_shell_integration_the_pattern_still_matches_after_the_grace_window() {
    let (dir, instance, board, mut client, clock) = env().await;
    let writer = board.writer();
    // 第 20 次拨表才写数据（假时刻 ≈2.0s，已过 1.5s 宽限期），且不带任何帧标记。
    drive(clock.clone(), writer, &[(20, "READY\n".to_owned())], 80);
    let out = call(
        &client,
        "wait_for",
        json!({ "conn_id": "gui:0", "pattern": "READY", "timeout": 10.0 }),
    )
    .await
    .unwrap();
    assert_eq!(out["matched"], true, "{out}");
    assert_eq!(out["match"], "READY", "{out}");
    assert!(out.get("note").is_none(), "回退路径不带帧提示：{out}");
    assert!(out.get("frame").is_none(), "{out}");

    client.close().await.unwrap();
    instance.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// 超时：matched=false，带末尾 1500 字符的 recent_tail；帧开着时带「下次跳过本帧」提示。
#[tokio::test]
async fn timeout_returns_a_capped_recent_tail_and_notes_the_open_frame() {
    let (dir, instance, board, mut client, clock) = env().await;
    let writer = board.writer();
    drive(
        clock.clone(),
        writer,
        &[(2, format!("{}{}\n", start_marker("u5"), "x".repeat(2000)))],
        60,
    );
    let out = call(
        &client,
        "wait_for",
        json!({ "conn_id": "gui:0", "pattern": "NEVER", "timeout": 2.0 }),
    )
    .await
    .unwrap();
    assert_eq!(out["matched"], false, "{out}");
    assert!(out["reason"].as_str().unwrap().contains("未出现"), "{out}");
    let tail = out["recent_tail"].as_str().unwrap();
    assert_eq!(tail.chars().count(), 1500, "末尾 1500 字符封顶");
    assert!(out["note"].as_str().unwrap().contains("帧未结束"), "{out}");

    client.close().await.unwrap();
    instance.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// 记忆集合（协议层）：超时留下的开着帧，下一轮不得重复认领——同一 uuid 重现时
/// 不走帧完成路径（uuid 记忆本体与 1024 上限的钉子在 dbg-core 的 FrameMemory）。
#[tokio::test]
async fn a_frame_already_in_memory_is_not_adopted_again() {
    let (dir, instance, board, mut client, clock) = env().await;
    let writer = board.writer();
    // 第一轮：只有起始帧，超时收场（起始 uuid 进记忆，帧挂着）。
    drive(
        clock.clone(),
        writer.clone(),
        &[(1, start_marker("u7"))],
        20,
    );
    let first = call(
        &client,
        "wait_for",
        json!({ "conn_id": "gui:0", "pattern": "LATE", "timeout": 0.5 }),
    )
    .await
    .unwrap();
    assert_eq!(first["matched"], false, "{first}");
    assert!(
        first["note"].as_str().unwrap().contains("跳过本帧"),
        "{first}"
    );

    // 第二轮：同一 uuid 的帧又整条出现（旧帧重绘的形状）。不许认领完成。
    drive(
        clock.clone(),
        writer,
        &[(
            1,
            format!("{}LATE{}", start_marker("u7"), end_marker("u7", "success")),
        )],
        40,
    );
    let second = call(
        &client,
        "wait_for",
        json!({ "conn_id": "gui:0", "pattern": "LATE", "timeout": 3.0 }),
    )
    .await
    .unwrap();
    assert_eq!(second["matched"], true, "{second}");
    assert!(
        second.get("frame").is_none(),
        "旧帧不得被认领完成：{second}"
    );
    assert!(second.get("note").is_none(), "{second}");

    client.close().await.unwrap();
    instance.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// send_and_wait：发送走票 27 的 send 路径（板子收到命令），然后帧边界权威收场。
#[tokio::test]
async fn send_and_wait_sends_then_settles_on_the_frame_boundary() {
    let (dir, instance, board, mut client, clock) = env().await;
    let writer = board.writer();
    drive(
        clock.clone(),
        writer,
        &[(3, frame("u8", "file1\r\nfile2\r\n", "success"))],
        40,
    );
    let out = call(
        &client,
        "send_and_wait",
        json!({ "conn_id": "gui:0", "text": "ls" }),
    )
    .await
    .unwrap();
    assert_eq!(out["matched"], true, "{out}");
    assert_eq!(out["frame"], true, "{out}");
    assert_eq!(out["exit"], "success", "{out}");
    assert!(out["text"].as_str().unwrap().contains("file1"), "{out}");
    // 发送半边走票 27 的 send 路径：板子真收到了命令（含补的回车）。
    assert_eq!(board.received(3).await, b"ls\r");

    client.close().await.unwrap();
    instance.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// send_and_wait 的发送半边走 send 的路（票 ai-input-visibility/02）：
/// ai_input 事件一样广播，原文一致；intent（票 ai-operation-modes/02）同样透传。
#[tokio::test]
async fn send_and_wait_announces_ai_input_like_send() {
    let (dir, instance, board, mut client, clock) = env().await;
    // 观察者在 send_and_wait 出发前就连上：广播走在回答前面，回答到了事件必已排队。
    let observer = dbg_app::client::LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(observer.call("ping", serde_json::json!({})).await.ok);
    let writer = board.writer();
    drive(
        clock.clone(),
        writer,
        &[(3, frame("u8", "file1\r\nfile2\r\n", "success"))],
        40,
    );
    let out = call(
        &client,
        "send_and_wait",
        json!({ "conn_id": "gui:0", "text": "ls", "intent": "查看目录内容" }),
    )
    .await
    .unwrap();
    assert_eq!(out["matched"], true, "{out}");
    // 发送半边真落页：调试机收到命令（含补的回车）。
    assert_eq!(board.received(3).await, b"ls\r");
    // 同一条路、同样广播：观察者收到 ai_input，原文一致（不含补的回车），
    // 意图原样透传。
    let event = tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            match observer.next_event().await.unwrap() {
                event @ dbg_core::wire::CoreEvent::AiInput { .. } => return event,
                _ => continue,
            }
        }
    })
    .await
    .expect("等不到 ai_input 事件");
    match event {
        dbg_core::wire::CoreEvent::AiInput { page, text, intent } => {
            assert_eq!(page, dbg_core::wire::PageId(1));
            assert_eq!(text, "ls");
            assert_eq!(intent.as_deref(), Some("查看目录内容"));
        }
        other => panic!("该是 ai_input 事件，来的是 {other:?}"),
    }

    client.close().await.unwrap();
    instance.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// 没有实例在运行：wait_for 一调就报错，说清为什么。
#[tokio::test]
async fn wait_for_without_an_instance_says_why() {
    let dir = instance_dir();
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;
    let error = call(
        &client,
        "wait_for",
        json!({ "conn_id": "gui:0", "pattern": "READY" }),
    )
    .await
    .unwrap_err();
    assert!(error.contains("没有在运行"), "{error}");
    client.close().await.unwrap();
    let _ = std::fs::remove_dir_all(&dir);
}
