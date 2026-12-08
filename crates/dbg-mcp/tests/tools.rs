//! 协议层测试（接缝 2）：内存里的 MCP 客户端连上服务，背后是一个真的核心。

use std::path::PathBuf;

use dbg_core::wire::{PageInfo, RecvResult, SendResult};
use dbg_mcp::DebugPortMcp;
use dbg_transport::testutil::SshTestServer;
use rmcp::ServiceExt;
use rmcp::model::CallToolRequestParams;
use rmcp::service::{RoleClient, RunningService};
use serde_json::{Value, json};

/// 发现文件的目录，每条测试自己的。
fn instance_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-mcp-{}-{}",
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
    // 空闲退出关掉：这里测的是工具，不是生命周期（票 16）。
    std::fs::write(dir.join("settings.json"), r#"{ "idle_exit_seconds": 0 }"#).unwrap();
    let instance = dbg_app::serve(dbg_app::Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(dir.to_path_buf()),
        settings_path: Some(dir.join("settings.json")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![board.spec()],
    })
    .await
    .unwrap();
    board.wait_for_shell().await;
    (instance, board)
}

/// 内存里把 MCP 客户端和服务接起来，初始化完。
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

#[tokio::test]
async fn the_client_can_list_send_and_recv() {
    let dir = instance_dir();
    let (instance, board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    let tools = client.list_all_tools().await.unwrap();
    let mut names: Vec<&str> = tools.iter().map(|tool| tool.name.as_ref()).collect();
    names.sort_unstable();
    assert_eq!(
        names,
        [
            "gui_close_page",
            "gui_new_page",
            "log_export",
            "recv",
            "screen",
            "send",
            "send_and_wait",
            "transport_close",
            "transport_list",
            "transport_open",
            "transport_status",
            "wait_for",
        ]
    );
    assert!(
        tools.iter().all(|tool| tool.description.is_some()),
        "每个工具都有说明"
    );

    // send：键入的内容到板子上。
    let sent: SendResult = serde_json::from_value(
        call(
            &client,
            "send",
            json!({ "conn_id": "gui:0", "text": "ls", "append_newline": true }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(sent.sent, 3);
    assert_eq!(board.received(3).await, b"ls\r");

    // recv：读到页面新到的数据；再读一次不重复。
    board.write(b"total 0\r\n");
    let first: RecvResult = serde_json::from_value(
        call(
            &client,
            "recv",
            json!({ "conn_id": "gui:0", "timeout": 5.0 }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(first.text, "total 0\r\n");
    assert_eq!(first.hex, "74 6F 74 61 6C 20 30 0D 0A");
    assert_eq!(first.bytes, 9);
    assert_eq!(first.conn_id, "gui:0");

    let again: RecvResult = serde_json::from_value(
        call(
            &client,
            "recv",
            json!({ "conn_id": "gui:0", "timeout": 0.2 }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(again.bytes, 0, "再读一次不重复");

    // send 也收 hex。
    call(&client, "send", json!({ "conn_id": "gui:0", "hex": "03" }))
        .await
        .unwrap();
    // `received` 给的是板子到这一刻收到的头几个字节，所以这里连上前面的一起对。
    assert_eq!(board.received(4).await, b"ls\r\x03");

    client.close().await.unwrap();
    instance.shutdown().await;
}

#[tokio::test]
async fn a_connection_id_that_is_not_a_page_is_refused_with_a_reason() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    let error = call(&client, "send", json!({ "conn_id": "tcp:1", "text": "a" }))
        .await
        .unwrap_err();
    assert!(error.contains("必须是界面页面"), "{error}");

    let error = call(&client, "recv", json!({ "conn_id": "gui:7" }))
        .await
        .unwrap_err();
    assert!(error.contains("页面不存在: gui:7"), "{error}");

    client.close().await.unwrap();
    instance.shutdown().await;
}

#[tokio::test]
async fn without_a_running_instance_the_tools_can_still_be_listed_and_say_why_they_fail() {
    let dir = instance_dir();
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    let tools = client.list_all_tools().await.unwrap();
    assert_eq!(tools.len(), 12);

    let error = call(&client, "send", json!({ "conn_id": "gui:0", "text": "a" }))
        .await
        .unwrap_err();
    assert!(error.contains("没有在运行"), "{error}");

    let error = call(&client, "recv", json!({ "conn_id": "gui:0" }))
        .await
        .unwrap_err();
    assert!(error.contains("没有在运行"), "{error}");

    // transport_list 不依赖实例：页面列空，仍给结构完整的回答（旧 test_mcp_server 的断言）。
    let listed = call(&client, "transport_list", json!({})).await.unwrap();
    assert_eq!(listed["gui_pages"], json!([]));
    assert!(listed["gui_note"].as_str().unwrap().contains("未运行"));
    assert!(listed["serial_ports"].is_array());
    assert!(listed["boards"].is_array());
    assert!(listed.get("board_info_file").is_some());

    client.close().await.unwrap();
}

#[tokio::test]
async fn bad_arguments_are_refused_with_the_core_s_reason() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    let error = call(
        &client,
        "send",
        json!({ "conn_id": "gui:0", "text": "a", "hex": "61" }),
    )
    .await
    .unwrap_err();
    assert!(error.contains("text 和 hex 必须二选一"), "{error}");

    client.close().await.unwrap();
    instance.shutdown().await;
}

#[tokio::test]
async fn the_page_list_is_reachable_through_the_local_interface() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;

    let shell = dbg_app::client::LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    let response = shell.call("pages", json!({})).await;
    let pages: Vec<PageInfo> =
        serde_json::from_value(response.result.unwrap()["pages"].take()).unwrap();

    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0].conn_type, "ssh");
    // screen 随票 12 落地：终端页报全量（旧版两页都报 send/recv/screen）。
    assert_eq!(pages[0].supported, ["send", "recv", "screen"]);

    instance.shutdown().await;
}

#[tokio::test]
async fn transport_list_reports_pages_serial_ports_and_board_info() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    let listed = call(&client, "transport_list", json!({})).await.unwrap();
    let pages = listed["gui_pages"].as_array().unwrap();
    assert_eq!(pages.len(), 1);
    assert_eq!(pages[0]["id"], "gui:0");
    assert!(listed["gui_note"].as_str().unwrap().contains("运行中"));
    assert!(listed["serial_ports"].is_array());
    assert!(listed["boards"].is_array());
    // 这台机器未必有 board_info.json：字段在就行，板子列表可为空。
    assert!(listed.get("board_info_file").is_some());

    client.close().await.unwrap();
    instance.shutdown().await;
}

#[tokio::test]
async fn transport_open_status_and_close_round_trip() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    // 打开：返回页面信息加提示（旧 server.py 的形状）。
    let opened = call(&client, "transport_open", json!({ "page": "gui:0" }))
        .await
        .unwrap();
    assert_eq!(opened["id"], "gui:0");
    assert_eq!(opened["connected"], true);
    assert!(opened["hint"].as_str().unwrap().contains("gui: id"));

    // 状态：页面种类、连接类型、连接状态、目标都在（spec 用户故事 77）。
    let status = call(&client, "transport_status", json!({ "conn_id": "gui:0" }))
        .await
        .unwrap();
    assert_eq!(status["plugin"], "terminal");
    assert_eq!(status["conn_type"], "ssh");
    assert_eq!(status["connected"], true);
    assert!(!status["target"].as_str().unwrap().is_empty());

    // 关闭：只断连接，页面保留（旧 transport_close 的返回）。
    let closed = call(&client, "transport_close", json!({ "conn_id": "gui:0" }))
        .await
        .unwrap();
    assert_eq!(closed["closed"], "gui:0");
    assert_eq!(closed["connected"], false);

    let status = call(&client, "transport_status", json!({ "conn_id": "gui:0" }))
        .await
        .unwrap();
    assert_eq!(status["connected"], false);

    client.close().await.unwrap();
    instance.shutdown().await;
}

#[tokio::test]
async fn transport_open_guards_kind_and_page() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    let error = call(
        &client,
        "transport_open",
        json!({ "kind": "serial", "page": "gui:0", "device": "/dev/ttyUSB0" }),
    )
    .await
    .unwrap_err();
    assert!(error.contains("纯 GUI 模式"), "{error}");

    let error = call(&client, "transport_open", json!({ "kind": "gui" }))
        .await
        .unwrap_err();
    assert!(error.contains("需要 page 参数"), "{error}");

    let error = call(&client, "transport_open", json!({ "page": "gui:9" }))
        .await
        .unwrap_err();
    assert!(error.contains("页面不存在"), "{error}");

    client.close().await.unwrap();
    instance.shutdown().await;
}

#[tokio::test]
async fn nonexistent_page_numbers_error_on_the_transport_tools() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    let error = call(&client, "transport_status", json!({ "conn_id": "gui:99" }))
        .await
        .unwrap_err();
    assert!(error.contains("页面不存在"), "{error}");

    let error = call(&client, "transport_close", json!({ "conn_id": "gui:99" }))
        .await
        .unwrap_err();
    assert!(error.contains("页面不存在"), "{error}");

    // 关页的页号校验在接口侧（附录 C 第 13 条），工具层透传核心的错误。
    let error = call(&client, "gui_close_page", json!({ "page": "gui:99" }))
        .await
        .unwrap_err();
    assert!(error.contains("页面不存在"), "{error}");

    client.close().await.unwrap();
    instance.shutdown().await;
}

#[tokio::test]
async fn screen_returns_the_current_screen_of_a_terminal_page() {
    let dir = instance_dir();
    let (instance, board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    board.write(b"hello screen\r\n");
    // screen 不等待：核心处理 arriving 字节需要一点时间，轮询到内容出现。
    let mut screen = Value::Null;
    for _ in 0..40 {
        screen = call(&client, "screen", json!({ "conn_id": "gui:0" }))
            .await
            .unwrap();
        if screen["text"].as_str().unwrap().contains("hello screen") {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert!(screen["text"].as_str().unwrap().contains("hello screen"));
    assert!(screen["size"].as_str().unwrap().contains('x'));
    assert_eq!(screen["conn_id"], "gui:0");

    client.close().await.unwrap();
    instance.shutdown().await;
}

#[tokio::test]
async fn log_export_writes_the_page_log_to_a_path() {
    let dir = instance_dir();
    let (instance, board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    board.write(b"evidence line\r\n");
    let path = dir.join("export.log");
    // 日志跟着屏幕走：等核心把字节处理进来再导出。
    let mut exported = Value::Null;
    for _ in 0..40 {
        exported = call(
            &client,
            "log_export",
            json!({ "conn_id": "gui:0", "path": path.to_str().unwrap() }),
        )
        .await
        .unwrap();
        let content = std::fs::read_to_string(&path).unwrap_or_default();
        if content.contains("evidence line") {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert_eq!(exported["exported"], path.to_str().unwrap());
    assert_eq!(exported["conn_id"], "gui:0");

    let content = std::fs::read_to_string(&path).unwrap();
    assert!(content.contains("evidence line"), "{content:?}");
    assert_eq!(exported["chars"], content.chars().count());

    client.close().await.unwrap();
    instance.shutdown().await;
}

#[tokio::test]
async fn gui_new_page_creates_a_page_and_gui_close_page_removes_it() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    // 不给 plugin：开默认种类（收发页，旧 server.py 文档字符串的语义）。
    let created = call(&client, "gui_new_page", json!({})).await.unwrap();
    assert_eq!(created["id"], "gui:1");
    assert_eq!(created["plugin"], "send_receive");
    assert!(!created["hint"].as_str().unwrap().is_empty());

    let status = call(&client, "transport_status", json!({ "conn_id": "gui:1" }))
        .await
        .unwrap();
    assert_eq!(status["connected"], false);

    // 关页连连接一起销毁，不弹确认；其余页号前移的提示带上。
    let closed = call(&client, "gui_close_page", json!({ "page": "gui:1" }))
        .await
        .unwrap();
    assert_eq!(closed["closed"], "gui:1");
    assert!(closed["note"].as_str().unwrap().contains("transport_list"));

    let error = call(&client, "transport_status", json!({ "conn_id": "gui:1" }))
        .await
        .unwrap_err();
    assert!(error.contains("页面不存在"), "{error}");

    client.close().await.unwrap();
    instance.shutdown().await;
}

/// 票 27 的行为修正（附录 C 第 2 条）：recv 走增量解码，跨块的半个多字节字符
/// 不再变替换符——先到的半个「你」留住，凑齐才出字。
#[tokio::test]
async fn recv_decodes_split_multibyte_characters_incrementally() {
    let dir = instance_dir();
    let (instance, board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    board.write("你好".as_bytes()); // UTF-8 各 3 字节

    // 第一块吃到「你」全部加「好」的头半个字节。
    let first: RecvResult = serde_json::from_value(
        call(
            &client,
            "recv",
            json!({ "conn_id": "gui:0", "max_bytes": 4, "timeout": 5.0 }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(first.bytes, 4);
    assert_eq!(first.hex, "E4 BD A0 E5");
    assert_eq!(first.text, "你");
    assert!(
        !first.text.contains('\u{FFFD}'),
        "半个字符不该变替换符：{:?}",
        first.text
    );

    // 第二块凑齐「好」：增量解码器把留住的半个字节拼上。
    let second: RecvResult = serde_json::from_value(
        call(
            &client,
            "recv",
            json!({ "conn_id": "gui:0", "max_bytes": 2, "timeout": 5.0 }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(second.text, "好");
    assert_eq!(second.bytes, 2);

    // 流上不剩字节、也不剩半个字符。
    let rest: RecvResult = serde_json::from_value(
        call(
            &client,
            "recv",
            json!({ "conn_id": "gui:0", "max_bytes": 64, "timeout": 0.2 }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(rest.bytes, 0);
    assert_eq!(rest.text, "");

    client.close().await.unwrap();
    instance.shutdown().await;
}

/// 游标语义（接缝 2 各一条）：新读者从当时的数据末尾开始读，历史不端上来。
#[tokio::test]
async fn a_new_reader_starts_from_the_current_end_of_the_stream() {
    let dir = instance_dir();
    let (instance, board) = start_an_instance_in(&dir).await;
    board.write(b"history\r\n");
    // 等核心把历史字节喂进来之后再接 MCP 读者。
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    let first: RecvResult = serde_json::from_value(
        call(
            &client,
            "recv",
            json!({ "conn_id": "gui:0", "timeout": 0.5 }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(first.bytes, 0, "历史不该端给新读者");
    assert!(!first.text.contains("history"));

    client.close().await.unwrap();
    instance.shutdown().await;
}

/// 游标语义：只消费新数据、紧接着再读 0 字节、历史不重复出现。
#[tokio::test]
async fn recv_consumes_only_new_data_and_never_repeats() {
    let dir = instance_dir();
    let (instance, board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    board.write(b"one\r\n");
    let first: RecvResult = serde_json::from_value(
        call(
            &client,
            "recv",
            json!({ "conn_id": "gui:0", "timeout": 5.0 }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(first.text, "one\r\n");

    // 紧接着再读：0 字节。
    let again: RecvResult = serde_json::from_value(
        call(
            &client,
            "recv",
            json!({ "conn_id": "gui:0", "timeout": 0.1 }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(again.bytes, 0);

    // 再来新数据：只拿新的，历史不重复。
    board.write(b"two\r\n");
    let next: RecvResult = serde_json::from_value(
        call(
            &client,
            "recv",
            json!({ "conn_id": "gui:0", "timeout": 5.0 }),
        )
        .await
        .unwrap(),
    )
    .unwrap();
    assert_eq!(next.text, "two\r\n");
    assert!(!next.text.contains("one"));

    client.close().await.unwrap();
    instance.shutdown().await;
}
