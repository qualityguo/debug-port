//! MCP 工具层的审批门（票 `.scratch/ai-operation-modes/issues/01-approval-gate.md`）。
//!
//! 从 AI 的视角断言：`send` 阻塞到人批准才回话；拒绝收到指路文案；批准后
//! 板子真收到字节。人点框的路在核心（`resolve_approval`），测试里用第二个
//! 本地接口客户端替界面外壳点。

use std::path::PathBuf;
use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_transport::testutil::SshTestServer;
use rmcp::ServiceExt;
use rmcp::model::CallToolRequestParams;
use rmcp::service::{RoleClient, RunningService};
use serde_json::{Value, json};

const WAIT: Duration = Duration::from_secs(5);

/// 发现文件的目录，每条测试自己的。
fn instance_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-mcp-approval-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

type Mcp = std::sync::Arc<RunningService<RoleClient, ()>>;

async fn start() -> (dbg_app::Instance, SshTestServer, Mcp, LocalClient) {
    let dir = instance_dir();
    let board = SshTestServer::start().await.unwrap();
    std::fs::write(dir.join("settings.json"), r#"{ "idle_exit_seconds": 0 }"#).unwrap();
    let instance = dbg_app::serve(dbg_app::Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(dir.clone()),
        instance_name: None,
        settings_path: Some(dir.join("settings.json")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![board.spec()],
    })
    .await
    .unwrap();
    board.wait_for_shell().await;

    let (client_transport, server_transport) = tokio::io::duplex(64 * 1024);
    tokio::spawn(async move {
        let service = dbg_mcp::DebugPortMcp::connect(&dir).await.unwrap();
        let service = service.serve(server_transport).await.unwrap();
        service.waiting().await.unwrap();
    });
    let mcp = std::sync::Arc::new(().serve(client_transport).await.unwrap());

    // 替界面外壳点框的人。
    let human: LocalClient = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    (instance, board, mcp, human)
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

/// `send` 阻塞到人批准才回话（票 01 挂起语义的 MCP 侧）：批准前工具没回话、
/// 板子没收到字节；批准后回话、字节落板。
#[tokio::test]
async fn send_blocks_until_approved() {
    let (instance, board, mcp, human) = start().await;

    let send = {
        let mcp = mcp.clone();
        tokio::spawn(async move {
            call(
                mcp.as_ref(),
                "send",
                json!({ "conn_id": "gui:0", "text": "ls" }),
            )
            .await
        })
    };
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(!send.is_finished(), "没批准 send 本该还挂着，不该提前回话");

    let pending = human.call("list_pending_approvals", json!({})).await;
    assert!(pending.ok, "{:?}", pending.error);
    let request = pending.result.unwrap()["requests"][0]["request"].clone();
    let resolved = human
        .call(
            "resolve_approval",
            json!({ "request": request, "choice": "allow-once" }),
        )
        .await;
    assert!(resolved.ok, "{:?}", resolved.error);

    let answer = tokio::time::timeout(WAIT, send).await.unwrap().unwrap();
    assert!(answer.is_ok(), "批准后 send 该成功：{answer:?}");
    assert_eq!(board.received(2).await, b"ls");

    instance.shutdown().await;
}

/// 拒绝收到指路文案（票 01）：工具按业务失败回话，文案指路而非一句报错。
#[tokio::test]
async fn denied_send_returns_guidance() {
    let (instance, board, mcp, human) = start().await;

    let send = {
        let mcp = mcp.clone();
        tokio::spawn(async move {
            call(
                mcp.as_ref(),
                "send",
                json!({ "conn_id": "gui:0", "text": "reboot" }),
            )
            .await
        })
    };
    tokio::time::sleep(Duration::from_millis(500)).await;
    let pending = human.call("list_pending_approvals", json!({})).await;
    let request = pending.result.unwrap()["requests"][0]["request"].clone();
    human
        .call(
            "resolve_approval",
            json!({ "request": request, "choice": "deny" }),
        )
        .await;

    let answer = tokio::time::timeout(WAIT, send).await.unwrap().unwrap();
    let error = answer.expect_err("拒绝后 send 本该报错");
    assert!(error.contains("拒绝") && error.contains("重发"), "{error}");
    // 板子一个字节都没收到（received 是「到这一刻收到的头 N 个字节」，没有
    // 就是 0 个）。等一小会再对，免得字节还在路上就下了断言。
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(board.received(0).await.is_empty(), "拒绝了不该有字节落板");

    instance.shutdown().await;
}
