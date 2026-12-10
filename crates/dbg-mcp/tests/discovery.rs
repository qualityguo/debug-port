//! 实例发现（票 16 定稿）：两个实例并存时，MCP 按槽位顺序找到活着的那一个。
//!
//! 旧断言「主路径实例 ping/pages 正常」「关掉主路径实例后 MCP 仍可连」「自动落到
//! 存活实例」（旧版靠候选套接字路径，新版靠发现文件的槽位）。接缝 2。

use rmcp::ServiceExt;
use rmcp::model::CallToolRequestParams;
use rmcp::service::{RoleClient, RunningService};
use serde_json::{Value, json};

use dbg_mcp::DebugPortMcp;

/// 发现文件的目录，每条测试自己的。
fn instance_dir() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-mcp-discovery-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// 起一个实例：给不给页面决定它有几条页面（数量分得清谁是谁）。
/// 两个实例共用目录里的设置文件，把空闲退出关掉——本文件测的是发现，不是生命周期。
async fn start_instance_in(
    dir: &std::path::Path,
    pages: Vec<dbg_transport::Spec>,
) -> dbg_app::Instance {
    // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这些夹具不测
    // 审批，挂一个自动批准人替界面点框。
    let instance = dbg_app::serve(dbg_app::Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(dir.to_path_buf()),
        settings_path: Some(dir.join("settings.json")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages,
    })
    .await
    .unwrap();
    dbg_app::testutil::auto_approve(&instance).await;
    instance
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
async fn with_two_instances_alive_the_mcp_service_serves_the_first_and_falls_to_the_next() {
    let dir = instance_dir();
    // 主槽位的实例有一条 SSH 页（对着测试服务器），落 -2 的那条没有页面。
    let board = dbg_transport::testutil::SshTestServer::start()
        .await
        .unwrap();
    let primary = start_instance_in(&dir, vec![board.spec()]).await;
    board.wait_for_shell().await;
    let secondary = start_instance_in(&dir, Vec::new()).await;

    // 槽位按顺序：先来的占主路径，后来的落 -2。
    let found = dbg_app::discovery::find_alive(&dir);
    assert_eq!(found.len(), 2);
    assert_eq!(found[0].token, primary.token(), "主槽位是先来的实例");
    assert_eq!(found[1].token, secondary.token());

    // MCP 连的是主槽位那条：send 到 gui:0 能通（它有一条页面）。
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;
    call(&client, "send", json!({ "conn_id": "gui:0", "text": "ls" }))
        .await
        .expect("主槽位实例的 gui:0 是一条真页面");
    client.close().await.unwrap();

    // 关掉主槽位的实例，MCP 再连：自动落到存活的那个（旧断言：关掉主路径实例后
    // MCP 仍可连）。它没给 CLI 启动页，首次默认开了收发页和终端页（票 19）：
    // gui:0 是条没连的收发页，send 到它报「收发页未连接」；主槽位那条的 gui:0
    // 是 SSH 终端页，报不出这句。说这话的是 -2 的实例。
    primary.shutdown().await;
    assert_eq!(dbg_app::discovery::find_alive(&dir).len(), 1);

    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;
    let error = call(&client, "send", json!({ "conn_id": "gui:0", "text": "ls" }))
        .await
        .unwrap_err();
    assert!(
        error.contains("收发页未连接"),
        "该是 -2 槽位的实例在回答（它的 gui:0 是首次默认的收发页）：{error}"
    );

    client.close().await.unwrap();
    secondary.shutdown().await;
}
