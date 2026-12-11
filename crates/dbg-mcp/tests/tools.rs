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
            "gui_restart",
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
    // 票 01 拆分软约束的说明半边：send/send_and_wait 的说明立「优先拆条发送」的规矩。
    for name in ["send", "send_and_wait"] {
        let doc = tools
            .iter()
            .find(|tool| tool.name.as_ref() == name)
            .unwrap_or_else(|| panic!("{name} 该在工具列表里"))
            .description
            .as_deref()
            .expect("上面查过每个工具都有说明");
        assert!(doc.contains("分条发送"), "{name} 的说明没立拆条规矩：{doc}");
    }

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

    // 末尾回车归一化（评审定稿）：text 已带 \r 时 append_newline 不再补发，
    // 板子只见到一次 Enter，返回值带 hint 说明；显式关掉补发则原样照发。
    let sent: Value = call(
        &client,
        "send",
        json!({ "conn_id": "gui:0", "text": "df -h\r", "append_newline": true }),
    )
    .await
    .unwrap();
    assert_eq!(
        sent["sent"],
        json!(6),
        "补发被归一化：只发 text 自带的 6 字节"
    );
    // `received` 是从头累计的字节：前 4 个是先前的 ls\r\x03，这一条接在其后。
    assert_eq!(&board.received(10).await[4..], b"df -h\r");
    assert!(
        sent["hint"].as_str().unwrap().contains("未再补发"),
        "{sent}"
    );
    call(
        &client,
        "send",
        json!({ "conn_id": "gui:0", "text": "\r\r", "append_newline": false }),
    )
    .await
    .unwrap();
    // 显式关补发原样照发：两个 \r 都落板（累计到第 12 个字节，取尾部两个）。
    assert_eq!(&board.received(12).await[10..], b"\r\r");

    client.close().await.unwrap();
    instance.shutdown().await;
}

/// 票 01 拆分软约束的行为半边：终端页发含 &&/; 的文本，返回值附非致命 hint
/// （不拒绝、内容原样到调试机）。
#[tokio::test]
async fn send_hints_to_split_compound_commands_on_terminal_pages() {
    let dir = instance_dir();
    let (instance, board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    // 含 &&：带 hint；字节原样到调试机——软约束不动内容也不拦。
    let sent = call(
        &client,
        "send",
        json!({ "conn_id": "gui:0", "text": "make && make install", "append_newline": true }),
    )
    .await
    .unwrap();
    assert!(
        sent["hint"].as_str().unwrap().contains("拆成多条发送"),
        "{sent}"
    );
    assert_eq!(sent["sent"], 21);
    assert_eq!(board.received(21).await, b"make && make install\r");

    // 含 ;：同样带 hint。
    let sent = call(
        &client,
        "send",
        json!({ "conn_id": "gui:0", "text": "echo a; echo b", "append_newline": true }),
    )
    .await
    .unwrap();
    assert!(
        sent["hint"].as_str().unwrap().contains("拆成多条发送"),
        "{sent}"
    );
    assert_eq!(
        board.received(36).await,
        b"make && make install\recho a; echo b\r"
    );

    client.close().await.unwrap();
    instance.shutdown().await;
}

/// 票 ai-operation-modes/02：hint 只对终端页的文本发送的拆分约束——普通文本、
/// hex 发送、收发页都不给拆分 hint（收发页不是 shell，`&&`/`;` 是普通数据；
/// hex 是字节不是命令行）。缺 intent 的非致命提示（同票）不分页面、不分
/// text/hex，这几条都不带 intent，所以都有意图 hint——断言按此更新。
#[tokio::test]
async fn send_only_hints_terminal_pages_and_text_sends() {
    // gui:0 终端页（SSH 假调试机）+ gui:1 收发页（TCP client 对着本地监听，
    // 握手由内核 backlog 兜着，不用 accept）。
    let board_side = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = board_side.local_addr().unwrap();
    let dir = instance_dir();
    let board = SshTestServer::start().await.unwrap();
    std::fs::write(dir.join("settings.json"), r#"{ "idle_exit_seconds": 0 }"#).unwrap();
    let instance = dbg_app::serve(dbg_app::Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(dir.to_path_buf()),
        instance_name: None,
        settings_path: Some(dir.join("settings.json")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![
            board.spec(),
            dbg_transport::Spec::TcpClient(dbg_transport::NetSpec {
                host: addr.ip().to_string(),
                port: addr.port(),
            }),
        ],
    })
    .await
    .unwrap();
    board.wait_for_shell().await;
    // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这条测的是拆分
    // hint 的面，不测审批，挂一个自动批准人替界面点框。
    dbg_app::testutil::auto_approve(&instance).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    // 等收发页握手完成：连上才有得发。
    let mut connected = false;
    for _ in 0..40 {
        let status = call(&client, "transport_status", json!({ "conn_id": "gui:1" }))
            .await
            .unwrap();
        if status["connected"] == json!(true) {
            connected = true;
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    assert!(connected, "收发页该连上本地监听");

    // 终端页普通文本：只有意图 hint，没有拆分 hint。
    let sent = call(
        &client,
        "send",
        json!({ "conn_id": "gui:0", "text": "ls", "append_newline": true }),
    )
    .await
    .unwrap();
    let hint = sent["hint"].as_str().expect("缺 intent 该有非致命提示");
    assert!(hint.contains("意图"), "{sent}");
    assert!(!hint.contains("拆成多条发送"), "{sent}");

    // 终端页 hex 发送：同样只有意图 hint。
    let sent = call(&client, "send", json!({ "conn_id": "gui:0", "hex": "03" }))
        .await
        .unwrap();
    let hint = sent["hint"].as_str().expect("缺 intent 该有非致命提示");
    assert!(hint.contains("意图"), "{sent}");

    // 收发页发含 && 的文本：只有意图 hint——拆分 hint 不出终端页。
    let sent = call(
        &client,
        "send",
        json!({ "conn_id": "gui:1", "text": "echo a && echo b" }),
    )
    .await
    .unwrap();
    let hint = sent["hint"].as_str().expect("缺 intent 该有非致命提示");
    assert!(hint.contains("意图"), "{sent}");
    assert!(!hint.contains("拆成多条发送"), "{sent}");

    client.close().await.unwrap();
    instance.shutdown().await;
}

/// 票 ai-operation-modes/02 的行为半边：缺 `intent` 的 `send` 返回值附非致命
/// 提示（不拒绝、内容照常到调试机），带 `intent` 就不提示——与拆分 hint 同一
/// 模式，两者都缺时合成一条。
#[tokio::test]
async fn send_hints_a_missing_intent_and_stays_quiet_when_it_is_declared() {
    let dir = instance_dir();
    let (instance, board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    // 缺 intent：带意图 hint；字节照常到调试机——非致命，不拦不改。
    let sent = call(
        &client,
        "send",
        json!({ "conn_id": "gui:0", "text": "ls", "append_newline": true }),
    )
    .await
    .unwrap();
    let hint = sent["hint"].as_str().expect("缺 intent 该有非致命提示");
    assert!(hint.contains("意图"), "{sent}");
    assert_eq!(sent["sent"], 3);
    assert_eq!(board.received(3).await, b"ls\r");

    // 带 intent：没有 hint。
    let sent = call(
        &client,
        "send",
        json!({
            "conn_id": "gui:0",
            "text": "pwd",
            "append_newline": true,
            "intent": "确认当前目录",
        }),
    )
    .await
    .unwrap();
    assert!(sent.get("hint").is_none(), "{sent}");
    assert_eq!(sent["sent"], 4);
    // 板子的 received 从头累计（tools.rs 同款口径）：含上一条的 "ls\r"。
    assert_eq!(board.received(7).await, b"ls\rpwd\r");

    client.close().await.unwrap();
    instance.shutdown().await;
}

/// 票 ai-operation-modes/02：缺 intent 的提示与拆分 hint 合成一条（都非致命）。
#[tokio::test]
async fn missing_intent_hint_combines_with_the_split_hint() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    let sent = call(
        &client,
        "send",
        json!({ "conn_id": "gui:0", "text": "make && make install", "append_newline": true }),
    )
    .await
    .unwrap();
    let hint = sent["hint"].as_str().unwrap();
    assert!(hint.contains("意图"), "{sent}");
    assert!(hint.contains("拆成多条发送"), "{sent}");

    client.close().await.unwrap();
    instance.shutdown().await;
}

/// 票 ai-operation-modes/02：说明半边——send/send_and_wait 的说明立「开始新
/// 动作前申报 intent」的规矩；send_and_wait 同样收 intent（事件半边在 dbg-app
/// 的 ai_intent 测过透传，这里只看说明与缺省不报错）。
#[tokio::test]
async fn send_docs_state_the_intent_rule() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    let tools = client.list_all_tools().await.unwrap();
    for name in ["send", "send_and_wait"] {
        let doc = tools
            .iter()
            .find(|tool| tool.name.as_ref() == name)
            .unwrap_or_else(|| panic!("{name} 该在工具列表里"))
            .description
            .as_deref()
            .expect("工具都有说明")
            .to_owned();
        assert!(doc.contains("intent"), "{name} 的说明没立意图规矩：{doc}");
    }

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
    assert_eq!(tools.len(), 13);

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
    // 没有实例就没有网址（票 gui-url/01：字段恒在，值可为 null）。
    assert!(listed.get("gui_url").is_some());
    assert!(listed["gui_url"].is_null());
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
    // 有实例就有给人打开的网址：addr 加 # 片段令牌（票 gui-url/01）。
    let url = listed["gui_url"].as_str().unwrap();
    assert!(url.starts_with("http://"), "{url}");
    assert!(url.contains('#'), "令牌要在 # 片段里: {url}");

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

// ---------- gui_restart（票 29）：收尾照 exit 同路、拉起可注入、看门狗复位 ----------

mod restart {
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex};

    use dbg_mcp::autostart::{Config, EnvFn, LaunchFn, NowFn};
    use dbg_mcp::{Clock, DebugPortMcp, FakeClock};

    use super::*;

    /// `gui_restart` 测试用的重新拉起编排：显示器算有、命令走自定义的假词
    /// （真跑起来也不存在）、拉起动作注入、时钟真走（maybe_autostart 的内部
    /// 等就绪在真钟下立即放弃，等待由 gui_restart 自己的循环承担）。
    pub fn config(dir: &Path, launch: LaunchFn) -> Config {
        let env: EnvFn = Arc::new(|key: &str| match key {
            "DISPLAY" => Some(":0".to_owned()),
            "DBGMCP_GUI_CMD" => Some("fake-gui serve".to_owned()),
            _ => None,
        });
        let now: NowFn = Arc::new(|| {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_secs_f64()
        });
        Config {
            instance_dir: dir.to_path_buf(),
            instance_name: None,
            log_dir: dir.to_path_buf(),
            env,
            now,
            sleep: Arc::new(|_| {}),
            launch,
        }
    }

    /// 拉起调用的记录：每条是（命令、日志路径）。
    pub type LaunchCalls = Arc<Mutex<Vec<(Vec<String>, PathBuf)>>>;

    /// 记下每次拉起的（命令、日志路径），零真子进程。
    pub fn fake_launcher() -> (LaunchFn, LaunchCalls) {
        let calls: LaunchCalls = Arc::default();
        let record = calls.clone();
        let launch: LaunchFn = Arc::new(move |command: &[String], log_path: &Path| {
            record
                .lock()
                .unwrap()
                .push((command.to_vec(), log_path.to_path_buf()));
            Ok(4321)
        });
        (launch, calls)
    }

    /// 假拉起顺手把一个活实例放进发现文件（进程号是本进程，is_alive 算真）：
    /// 模拟「核心起来了」，gui_restart 的等待于是能在第一轮就看到 gui=true。
    pub fn launching_and_listing(dir: &Path) -> (LaunchFn, LaunchCalls) {
        let (launch, calls) = fake_launcher();
        let listing = dir.to_path_buf();
        let launch: LaunchFn = Arc::new(move |command: &[String], log_path: &Path| {
            let info = dbg_app::discovery::InstanceInfo {
                pid: std::process::id(),
                id: "restarted".to_owned(),
                addr: "127.0.0.1:1".parse().unwrap(),
                token: "t".to_owned(),
                name: None,
            };
            dbg_app::discovery::write(&listing, None, &info).unwrap();
            launch(command, log_path)
        });
        (launch, calls)
    }

    /// 注入假钟的服务（gui_restart 的等待循环拨表推进，不真等 10 秒）。
    pub async fn mcp_with_restart(
        dir: &Path,
        launch: LaunchFn,
    ) -> (DebugPortMcp, FakeClock, RunningService<RoleClient, ()>) {
        let fake = FakeClock::new();
        let server = DebugPortMcp::connect_with_restart(
            dir,
            Clock::Fake(fake.clone()),
            Some(config(dir, launch)),
        )
        .await
        .unwrap();
        let client = mcp_client(server.clone()).await;
        (server, fake, client)
    }

    /// 在旁边拨表：gui_restart 的等待循环问几点，这里就往前推。
    pub async fn advance_while_waiting(fake: FakeClock) {
        loop {
            tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            fake.advance(0.5);
        }
    }
}

/// 收尾照 exit 同路：gui_restart 之后实例退出、板子那头看到挂断、
/// 记录文件完整不截断、发现文件删掉——不另写第二套收尾。
#[tokio::test]
async fn gui_restart_tears_the_instance_down_through_the_exit_path() {
    let dir = instance_dir();
    let (instance, board) = start_an_instance_in(&dir).await;

    // 开上记录（接缝 1 的话本地接口开），板子说话落盘，给收尾留可验证的痕迹。
    let path = dir.join("records").join("restart_record.log");
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    let shell = dbg_app::client::LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    let answer = shell
        .call(
            "select_path",
            json!({ "page": "gui:0", "path": path.to_string_lossy() }),
        )
        .await;
    assert!(answer.ok, "select_path 该成功：{:?}", answer.error);
    let answer = shell
        .call(
            "record",
            json!({ "page": "gui:0", "on": true, "kind": "log" }),
        )
        .await;
    assert!(answer.ok, "record 该成功：{:?}", answer.error);
    board.write(b"BEFORE RESTART\n");
    let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(5);
    loop {
        if std::fs::read_to_string(&path)
            .unwrap_or_default()
            .contains("BEFORE RESTART")
        {
            break;
        }
        assert!(tokio::time::Instant::now() < deadline, "记录一直没落盘");
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
    }

    let (launch, calls) = restart::fake_launcher();
    let (_server, fake, mut client) = restart::mcp_with_restart(&dir, launch).await;
    let advancer = tokio::spawn(restart::advance_while_waiting(fake));

    let result = call(&client, "gui_restart", json!({})).await.unwrap();
    advancer.abort();

    // 拉起被触发了（假实现没起真核心，所以等待到点如实报 gui=false）。
    {
        let recorded = calls.lock().unwrap();
        assert_eq!(recorded.len(), 1, "拉起该被触发一次");
        assert_eq!(
            recorded[0].0,
            vec!["fake-gui".to_owned(), "serve".to_owned()]
        );
        assert_eq!(recorded[0].1, dir.join("gui-autostart.log"));
    }
    assert_eq!(result["gui"], false);
    assert!(result["note"].as_str().unwrap().contains("10s 内未见"));

    // 收尾是 exit 的那条路：发现文件没了、实例退出、板子看到挂断。
    assert!(
        dbg_app::discovery::find_alive(&dir).is_empty(),
        "gui_restart 后不该再有活着的实例"
    );
    tokio::time::timeout(
        std::time::Duration::from_secs(10),
        board.wait_for_disconnect(),
    )
    .await
    .expect("收尾该断开板子那头的连接");
    // 记录文件完整不截断（照 exit 的收尾语义）。
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(
        text.contains("BEFORE RESTART"),
        "记录文件该写完整：{text:?}"
    );

    client.close().await.unwrap();
}

/// 没有实例也照常重新拉起（旧版是掉线后的手动手段，不该先报「实例不在」）：
/// 假拉起把实例放进发现文件，gui_restart 等到它并报 gui=true 带日志路径。
#[tokio::test]
async fn gui_restart_without_an_instance_still_triggers_the_launch() {
    let dir = instance_dir();
    let (launch, calls) = restart::launching_and_listing(&dir);
    let (_server, _fake, mut client) = restart::mcp_with_restart(&dir, launch).await;

    let result = call(&client, "gui_restart", json!({})).await.unwrap();

    assert_eq!(result["gui"], true);
    assert_eq!(
        result["log"],
        dir.join("gui-autostart.log").to_str().unwrap()
    );
    let recorded = { calls.lock().unwrap().clone() };
    assert_eq!(recorded.len(), 1);
    assert_eq!(
        recorded[0].0,
        vec!["fake-gui".to_owned(), "serve".to_owned()]
    );

    client.close().await.unwrap();
}

/// 附录 B.7 第 6 条：看门狗的放弃标志置位后，gui_restart 手动介入把它复位，
/// 自动自愈恢复（循环本体归票 31，这里验标志本身）。
#[tokio::test]
async fn gui_restart_resets_the_watchdog_gave_up_flag() {
    let dir = instance_dir();
    let (launch, _calls) = restart::launching_and_listing(&dir);
    let (server, _fake, mut client) = restart::mcp_with_restart(&dir, launch).await;
    server.watchdog().lock().unwrap().gave_up = true;

    call(&client, "gui_restart", json!({})).await.unwrap();

    let gave_up = server.watchdog().lock().unwrap().gave_up;
    assert!(!gave_up, "手动拉起后放弃标志该复位");

    client.close().await.unwrap();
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
