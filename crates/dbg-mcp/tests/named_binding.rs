//! 指名连（票 single-instance）：MCP 启动时把绑定目标定死——默认实例钉死
//! `instance.json`，命名实例（`connect_instance` 给的名字）钉死
//! `instance-<名字>.json`；连不上就报「实例没起来」，绝不重扫目录换别的实例。
//! 旧的「重绑到第一个活实例」机制被本票指名连取代，原重绑用例按新语义改写。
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
/// `name` 给了就是命名实例，落 `instance-<名字>.json`（票 single-instance）。
async fn start_instance_in(dir: &std::path::Path, name: Option<&str>) -> dbg_app::Instance {
    std::fs::write(dir.join("settings.json"), r#"{ "idle_exit_seconds": 0 }"#).unwrap();
    let instance = dbg_app::serve(dbg_app::Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(dir.to_path_buf()),
        instance_name: name.map(str::to_owned),
        settings_path: Some(dir.join("settings.json")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: Vec::new(),
    })
    .await
    .unwrap();
    // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这些测试测的是
    // 指名绑定与不回退，不测审批，挂一个自动批准人替界面点框。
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
async fn the_default_binding_connects_to_instance_json_and_never_to_others() {
    let dir = instance_dir();
    // 默认实例和命名实例并存（票 single-instance：守卫按目标文件判，互不挤占）。
    let default = start_instance_in(&dir, None).await;
    let named = start_instance_in(&dir, Some("lab")).await;

    // 默认绑定连的是 instance.json 那个：gui_url 是默认实例的，不是目录里
    // 别的活实例（旧重绑语义会盲选，新语义只认目标文件）。
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;
    let listed = call(&client, "transport_list", json!({})).await.unwrap();
    assert_eq!(
        listed["gui_url"],
        json!(default.url()),
        "默认绑定连 instance.json 的实例"
    );
    let error = call(&client, "send", json!({ "conn_id": "gui:0", "text": "ls" }))
        .await
        .unwrap_err();
    assert!(
        error.contains("收发页未连接"),
        "该是绑定的默认实例在回答：{error}"
    );

    client.close().await.unwrap();
    default.shutdown().await;
    named.shutdown().await;
}

#[tokio::test]
async fn a_named_binding_connects_to_its_own_file() {
    let dir = instance_dir();
    let named = start_instance_in(&dir, Some("lab")).await;

    // 指名连：绑定目标是 instance-lab.json，gui_url 是它的。
    let mut client = mcp_client(
        DebugPortMcp::connect_instance(&dir, Some("lab"))
            .await
            .unwrap(),
    )
    .await;
    let listed = call(&client, "transport_list", json!({})).await.unwrap();
    assert_eq!(listed["gui_url"], json!(named.url()), "指名连同名实例");

    client.close().await.unwrap();
    named.shutdown().await;
}

#[tokio::test]
async fn when_the_bound_instance_is_gone_the_call_errors_and_never_falls_back() {
    let dir = instance_dir();
    // 绑定的命名实例先起来，默认实例随后也活着（旧语义下 MCP 会被重绑拽过去）。
    let named = start_instance_in(&dir, Some("lab")).await;
    let default = start_instance_in(&dir, None).await;
    let mut client = mcp_client(
        DebugPortMcp::connect_instance(&dir, Some("lab"))
            .await
            .unwrap(),
    )
    .await;

    // 绑定的实例退场（它自己会删发现文件）：下一次调用报「实例没起来」，
    // 不回退到还活着的默认实例（票 single-instance 用户故事 5、12）。
    named.shutdown().await;
    let error = call(&client, "send", json!({ "conn_id": "gui:0", "text": "ls" }))
        .await
        .unwrap_err();
    assert!(
        error.contains("lab"),
        "报错要自述是谁没起来（指名的名字）：{error}"
    );
    assert!(
        error.contains("不会自动换实例"),
        "报错要如实说 MCP 不换实例：{error}"
    );
    // gui_url 不换：没回退到默认实例。
    let listed = call(&client, "transport_list", json!({})).await.unwrap();
    assert!(
        listed["gui_url"].is_null(),
        "没回退就不该有别的实例的 gui_url：{:?}",
        listed["gui_url"]
    );

    client.close().await.unwrap();
    default.shutdown().await;
}
