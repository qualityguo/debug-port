//! 全局「AI 写」开关在 MCP 工具面上的表现（票 `.scratch/ai-input-visibility/issues/04`）。
//!
//! 拒绝在核心的写入口（票 02 打来源标的地方），MCP 的 `send`/`send_and_wait`
//! 都经它落页，所以这里钉的是代理行为：错误文案原样透传给 agent、
//! `send_and_wait` 在等待开始前就快速失败、`screen` 这类只读工具照常。

use std::path::PathBuf;

use dbg_app::client::LocalClient;
use dbg_mcp::DebugPortMcp;
use dbg_transport::testutil::SshTestServer;
use rmcp::ServiceExt;
use rmcp::model::CallToolRequestParams;
use rmcp::service::{RoleClient, RunningService};
use serde_json::{Value, json};

/// 发现文件的目录，每条测试自己的。
fn instance_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-mcp-ai-write-switch-{}-{}",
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
    // 空闲退出关掉：这里测的是工具面，不是生命周期（票 16）。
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

/// 屏蔽态下：send 被拒（文案原样到 agent）、screen 照常、send_and_wait 在等待
/// 开始前快速失败；解除后 send 恢复。开关的翻转走本地接口方法（界面外壳和
/// MCP 都可调，票面原文）。
#[tokio::test]
async fn mcp_write_tools_are_rejected_while_blocked_but_reads_are_not() {
    let dir = instance_dir();
    let (instance, _board) = start_an_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;
    // 翻开关的外壳：本地接口客户端（哪种外壳都行，方法不认人）。
    let switch = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(switch.call("ping", json!({})).await.ok);

    call_local(&switch, "set_ai_write_allowed", json!({ "allowed": false })).await;

    // send 被拒：业务层文案一字不差地透传。
    let error = call(
        &client,
        "send",
        json!({ "conn_id": "gui:0", "text": "reboot" }),
    )
    .await
    .unwrap_err();
    assert!(error.contains("人已在界面屏蔽 AI 输入"), "{error}");

    // 只读照常：screen 拿得到当前画面。
    let screen = call(&client, "screen", json!({ "conn_id": "gui:0" }))
        .await
        .expect("screen 是只读的，屏蔽态照常");
    assert!(screen.get("text").is_some(), "{screen}");

    // send_and_wait 同拒：发送半边走 send 的路，等待还没开始就快速失败。
    let error = call(
        &client,
        "send_and_wait",
        json!({ "conn_id": "gui:0", "text": "dmesg", "timeout": 30.0 }),
    )
    .await
    .unwrap_err();
    assert!(error.contains("人已在界面屏蔽 AI 输入"), "{error}");

    // 解除后恢复：send 照常落页（调试机是活的 SSH 会话，字节能写出去）。
    call_local(&switch, "set_ai_write_allowed", json!({ "allowed": true })).await;
    let sent = call(
        &client,
        "send",
        json!({ "conn_id": "gui:0", "text": "echo ok" }),
    )
    .await
    .expect("解除后 send 照常");
    assert!(sent["sent"].as_u64().unwrap() > 0, "{sent}");

    client.close().await.unwrap();
    instance.shutdown().await;
    let _ = std::fs::remove_dir_all(&dir);
}

/// 本地接口客户端的方法调用（翻开关用；工具面的 call 进不了它）。
async fn call_local(client: &LocalClient, method: &str, params: Value) -> Value {
    let response = client.call(method, params).await;
    assert!(response.ok, "{method} 没成功：{:?}", response.error);
    response.result.unwrap()
}
