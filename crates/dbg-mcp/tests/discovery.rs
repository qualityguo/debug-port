//! 实例发现（票 16 定稿、票 single-instance 改语义）：MCP 按绑定的目标文件
//! 指名连——默认绑定连 `instance.json`，指名连 `instance-<名字>.json`；不再
//! 「按槽位顺序盲选第一个活的」。
//!
//! 旧断言「两个实例并存时 MCP 连主槽位、主槽位死了自动落到存活的」（重绑
//! 语义）已按票 single-instance 改写：绑定不漂移，连不上就报「实例没起来」。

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
/// `name` 给了就是命名实例（票 single-instance），落 `instance-<名字>.json`。
async fn start_instance_in(
    dir: &std::path::Path,
    name: Option<&str>,
    pages: Vec<dbg_transport::Spec>,
) -> dbg_app::Instance {
    // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这些夹具不测
    // 审批，挂一个自动批准人替界面点框。
    let instance = dbg_app::serve(dbg_app::Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(dir.to_path_buf()),
        instance_name: name.map(str::to_owned),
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
async fn default_and_named_instances_are_bound_by_their_own_files() {
    let dir = instance_dir();
    // 主路径的实例有一条 SSH 页（对着测试服务器），命名的「aux」没有页面；
    // 两个实例在同一目录并存（票 single-instance：守卫按目标文件判）。
    let board = dbg_transport::testutil::SshTestServer::start()
        .await
        .unwrap();
    let primary = start_instance_in(&dir, None, vec![board.spec()]).await;
    board.wait_for_shell().await;
    let named = start_instance_in(&dir, Some("aux"), Vec::new()).await;

    // 默认绑定连的是 instance.json 那个：send 到 gui:0 能通（它有一条真页面）。
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;
    let listed = call(&client, "transport_list", json!({})).await.unwrap();
    assert_eq!(
        listed["gui_url"],
        json!(primary.url()),
        "默认绑定连 instance.json 的实例"
    );
    call(&client, "send", json!({ "conn_id": "gui:0", "text": "ls" }))
        .await
        .expect("默认实例的 gui:0 是一条真页面");
    client.close().await.unwrap();

    // 指名连「aux」：gui_url 是命名实例的，互不错绑。
    let mut client = mcp_client(
        DebugPortMcp::connect_instance(&dir, Some("aux"))
            .await
            .unwrap(),
    )
    .await;
    let listed = call(&client, "transport_list", json!({})).await.unwrap();
    assert_eq!(
        listed["gui_url"],
        json!(named.url()),
        "指名连绑定 instance-aux.json 的实例"
    );
    client.close().await.unwrap();

    // 绑定的默认实例退场后，指名连「aux」的连接照常工作（目标文件没动）；
    // 而新的默认绑定会报「实例没起来」——它只有 aux 可看也不换（票
    // single-instance：重绑退役，连不上就如实报）。
    primary.shutdown().await;
    let mut client = mcp_client(DebugPortMcp::connect(&dir).await.unwrap()).await;
    let error = call(&client, "send", json!({ "conn_id": "gui:0", "text": "ls" }))
        .await
        .unwrap_err();
    assert!(
        error.contains("没有在运行"),
        "默认目标文件没了要报「实例没起来」，不该落到 aux 上：{error}"
    );
    client.close().await.unwrap();

    named.shutdown().await;
}
