//! 主题方法（票 23）：核心启动时定下的主题偏好经 `theme` 给外壳。接缝 1：
//! 进程内起实例（主题直接从 `Options` 注入，不碰进程环境），用本地接口客户端去打。
//! 环境变量到 `Options` 的那一步在 serve 进程入口（`src/main.rs`），解析规则归
//! `dbg-core/tests/theme.rs`，e2e 用带环境变量的实例验整条链。

use dbg_app::client::LocalClient;
use dbg_app::{
    Options, serve,
    testutil::{instance_dir, settings_file},
};
use dbg_core::wire::Theme;
use serde_json::{Value, json};

async fn start(forced: Theme) -> dbg_app::Instance {
    serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("theme")),
        instance_name: None,
        settings_path: Some(settings_file("theme")),
        ui: Default::default(),
        pages: Vec::new(),
        theme: forced,
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn the_theme_method_reports_the_forced_theme() {
    let instance = start(Theme::Dark).await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    let response = client.call("theme", json!({})).await;
    assert!(response.ok, "theme 该成功：{:?}", response.error);
    assert_eq!(response.result, Some(json!({ "theme": "dark" })));
}

#[tokio::test]
async fn light_is_reported_as_light() {
    let instance = start(Theme::Light).await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    let response = client.call("theme", json!({})).await;
    assert_eq!(response.result, Some(json!({ "theme": "light" })));
}

#[tokio::test]
async fn unset_means_system_and_the_shell_decides_by_itself() {
    let instance = start(Theme::System).await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    let response = client.call("theme", json!({})).await;
    assert_eq!(response.result, Some(json!({ "theme": "system" })));
}

/// 参数不是必须的：`theme` 没有参数，空参数和缺参数都行。
#[tokio::test]
async fn the_theme_method_takes_no_params() {
    let instance = start(Theme::System).await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    let bare = client.call("theme", Value::Null).await;
    assert!(bare.ok, "不带参数也该成功：{:?}", bare.error);
}
