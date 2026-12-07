//! 本地文件与记录（票 15）：列目录、选路径、两种记录文件、`log` 与关页收尾。
//!
//! 接缝 1：进程内起一个实例，用本地接口客户端去打；文件一律落在临时目录。
//! 板子那一头用接缝 4 的假板子（回环 TCP、伪终端对）充当。

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use dbg_app::client::LocalClient;
use dbg_app::{Options, serve, testutil::instance_dir};
use dbg_transport::testutil::PtyPair;
use dbg_transport::{NetSpec, SerialSpec, Spec};
use serde_json::{Value, json};
use tokio::io::AsyncWriteExt;
use tokio::net::TcpStream;

const WAIT: Duration = Duration::from_secs(5);

/// 一条测试自己的临时目录：不碰真实的用户文件，测试之间也不抢路径。
fn temp_dir(prefix: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-t15-{prefix}-{}-{}",
        std::process::id(),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

async fn start_with(pages: Vec<Spec>) -> dbg_app::Instance {
    serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("record-files")),
        ui: Default::default(),
        pages,
    })
    .await
    .unwrap()
}

async fn client(instance: &dbg_app::Instance) -> LocalClient {
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    // 核心按顺序处理消息：它回答了 ping，说明前面那条「外壳连上了」已经处理过。
    assert!(client.call("ping", json!({})).await.ok);
    client
}

async fn call(client: &LocalClient, method: &str, params: Value) -> Value {
    let response = client.call(method, params).await;
    assert!(response.ok, "{method} 没成功：{:?}", response.error);
    response.result.unwrap()
}

async fn call_err(client: &LocalClient, method: &str, params: Value) -> String {
    let response = client.call(method, params).await;
    assert!(
        !response.ok,
        "{method} 本该报错，结果成功了：{:?}",
        response.result
    );
    response.error.unwrap()
}

async fn pages(client: &LocalClient) -> Vec<Value> {
    call(client, "pages", json!({})).await["pages"]
        .as_array()
        .unwrap()
        .clone()
}

/// 轮询文件内容直到 `predicate` 成立。写盘是实时追加的，条件一直不成立就是行为坏了。
async fn wait_for_file(path: &Path, what: &str, mut predicate: impl FnMut(&str) -> bool) -> String {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let text = std::fs::read_to_string(path).unwrap_or_default();
        if predicate(&text) {
            return text;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "文件一直没等到：{what}，现在是 {text:?}"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

// ---- 列目录与选路径：界面自己的文件选择对话框靠这两个方法 ----

#[tokio::test]
async fn list_dir_lists_entries_and_reports_a_bad_directory_with_the_reason() {
    let instance = start_with(Vec::new()).await;
    let client = client(&instance).await;
    let dir = temp_dir("list");
    std::fs::create_dir(dir.join("child")).unwrap();
    std::fs::write(dir.join("payload.bin"), [0xAA]).unwrap();

    let result = call(
        &client,
        "list_dir",
        json!({ "path": dir.to_string_lossy() }),
    )
    .await;
    let entries = result["entries"].as_array().unwrap();
    let names: Vec<&str> = entries
        .iter()
        .map(|entry| entry["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["child", "payload.bin"], "目录在前，同类按名字排");
    assert_eq!(entries[0]["is_dir"], true);
    assert_eq!(
        PathBuf::from(entries[0]["path"].as_str().unwrap()),
        dir.join("child")
    );
    assert_eq!(entries[1]["is_dir"], false);

    // 目录不存在等 IO 错误带原因回来（界面照错误提示，不静默）。
    let missing = dir.join("nope");
    let error = call_err(
        &client,
        "list_dir",
        json!({ "path": missing.to_string_lossy() }),
    )
    .await;
    assert!(error.contains("列目录失败"), "{error}");
    assert!(error.contains("nope"), "错误里带路径或系统原因：{error}");

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn select_path_is_stored_in_the_core_and_survives_a_shell_reconnect() {
    let instance = start_with(Vec::new()).await;
    let first = client(&instance).await;
    call(&first, "new_page", json!({})).await;
    let dir = temp_dir("select");
    let path = dir.join("recv_data.log");

    let info = call(
        &first,
        "select_path",
        json!({ "page": "gui:0", "path": path.to_string_lossy() }),
    )
    .await;
    assert_eq!(info["selected_path"], path.to_string_lossy().as_ref());

    // 刷新网页 = 外壳断开重连：路径存在核心里，页面状态原样。
    drop(first);
    let second = client(&instance).await;
    let listed = pages(&second).await;
    assert_eq!(
        listed[0]["selected_path"],
        path.to_string_lossy().as_ref(),
        "路径跟着页面走，不跟着外壳"
    );

    // 空串 = 取消选择。
    let info = call(
        &second,
        "select_path",
        json!({ "page": "gui:0", "path": "" }),
    )
    .await;
    assert!(info.get("selected_path").is_none() || info["selected_path"].is_null());
    assert!(pages(&second).await[0].get("selected_path").is_none());

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}
