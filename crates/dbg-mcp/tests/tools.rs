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
    assert_eq!(names, ["recv", "send"]);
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
    assert_eq!(tools.len(), 2);

    let error = call(&client, "send", json!({ "conn_id": "gui:0", "text": "a" }))
        .await
        .unwrap_err();
    assert!(error.contains("没有在运行"), "{error}");

    let error = call(&client, "recv", json!({ "conn_id": "gui:0" }))
        .await
        .unwrap_err();
    assert!(error.contains("没有在运行"), "{error}");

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
