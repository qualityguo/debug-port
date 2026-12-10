//! 重绑（票 1）：MCP 启动时绑定的实例换了之后，下一次调用自动连上新实例；
//! 业务错误（页面不存在、参数错）不触发重绑。
//!
//! 接缝同 discovery.rs：起真实例、经内存管道调 MCP 工具，不 mock 协议。

use rmcp::ServiceExt;
use rmcp::model::CallToolRequestParams;
use rmcp::service::{RoleClient, RunningService};
use serde_json::{Value, json};

use dbg_mcp::DebugPortMcp;

/// 发现文件的目录，每条测试自己的。
fn instance_dir() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-mcp-rebind-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// 起一个实例：不给页面，首次默认开收发页和终端页（票 19），gui:0 是条没连的
/// 收发页——send 到它报「收发页未连接」，这句话是谁连的谁答的，分得清实例。
async fn start_instance_in(dir: &std::path::Path) -> dbg_app::Instance {
    std::fs::write(dir.join("settings.json"), r#"{ "idle_exit_seconds": 0 }"#).unwrap();
    let instance = dbg_app::serve(dbg_app::Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(dir.to_path_buf()),
        settings_path: Some(dir.join("settings.json")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: Vec::new(),
    })
    .await
    .unwrap();
    // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这些测试测的是
    // 重绑与业务错误映射，不测审批，挂一个自动批准人替界面点框。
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
async fn after_the_bound_instance_dies_the_next_call_rebinds_to_the_new_one() {
    let dir = instance_dir();
    let first = start_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    // 绑的是第一个实例：gui_url 是它的。
    let listed = call(&client, "transport_list", json!({})).await.unwrap();
    assert_eq!(listed["gui_url"], json!(first.url()), "启动时连第一个实例");

    // 第一个实例停了，第二个顶上占坑（票 A 保证死实例不算活着，重扫才不被骗住）。
    first.shutdown().await;
    let second = start_instance_in(&dir).await;
    assert_eq!(dbg_app::discovery::find_alive(&dir).len(), 1);

    // 不重启 MCP：下一次调用自动连上第二个实例——gui_url 跟着换，send 也通到
    // 新实例（它的 gui:0 是没连的收发页，报「收发页未连接」，是活着的新实例在答）。
    let listed = call(&client, "transport_list", json!({})).await.unwrap();
    assert_eq!(
        listed["gui_url"],
        json!(second.url()),
        "transport_list 的 gui_url 要随重绑更新"
    );
    let error = call(&client, "send", json!({ "conn_id": "gui:0", "text": "ls" }))
        .await
        .unwrap_err();
    assert!(
        error.contains("收发页未连接"),
        "重绑后该是第二个实例在回答：{error}"
    );

    client.close().await.unwrap();
    second.shutdown().await;
}

#[tokio::test]
async fn business_errors_do_not_rebind() {
    let dir = instance_dir();
    // 两个实例都在：MCP 绑第一个（槽位顺序），第二个随时可以被错绑过去。
    let first = start_instance_in(&dir).await;
    let second = start_instance_in(&dir).await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;

    // 业务错误：gui:0 在（收发页存在但没连），错的是用法不是连接。
    let error = call(&client, "send", json!({ "conn_id": "gui:0", "text": "ls" }))
        .await
        .unwrap_err();
    assert!(
        error.contains("收发页未连接"),
        "该是业务错误原样回来：{error}"
    );

    // 没重绑：gui_url 还是第一个实例的（真重绑了就换到第二个的地址了）。
    let listed = call(&client, "transport_list", json!({})).await.unwrap();
    assert_eq!(
        listed["gui_url"],
        json!(first.url()),
        "业务错误不该触发重绑，client 要原地不动"
    );

    client.close().await.unwrap();
    first.shutdown().await;
    second.shutdown().await;
}
