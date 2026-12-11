//! 设置落盘与读写接口（票 07 建了模型，这里落盘）。接缝 1。
//!
//! 设置文件一律注入临时目录（附录 C 第 7 条），不读写真实的用户设置。

use dbg_app::client::LocalClient;
use dbg_app::{Options, serve, testutil::instance_dir};
use dbg_core::settings::Settings;
use dbg_transport::testutil::SshTestServer;

/// 这条测试自己的、还没写出来的设置文件路径。
fn fresh_settings_path() -> std::path::PathBuf {
    instance_dir("settings").join("settings.json")
}

async fn serve_with(settings_path: Option<std::path::PathBuf>) -> dbg_app::Instance {
    serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        pages: Vec::new(),
        instance_dir: Some(fresh_settings_path()),
        instance_name: None,
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        settings_path,
    })
    .await
    .unwrap()
}

async fn client(instance: &dbg_app::Instance) -> LocalClient {
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(client.call("ping", serde_json::json!({})).await.ok);
    client
}

async fn get_settings(client: &LocalClient) -> Settings {
    let response = client.call("get_settings", serde_json::json!({})).await;
    assert!(response.ok, "get_settings 没成功：{:?}", response.error);
    let result = response.result.unwrap();
    serde_json::from_value(result["settings"].clone()).unwrap()
}

async fn set_settings(client: &LocalClient, settings: &Settings) -> Result<Settings, String> {
    let response = client
        .call(
            "set_settings",
            serde_json::json!({ "settings": serde_json::to_value(settings).unwrap() }),
        )
        .await;
    if !response.ok {
        return Err(response.error.unwrap());
    }
    let result = response.result.unwrap();
    Ok(serde_json::from_value(result["settings"].clone()).unwrap())
}

#[tokio::test]
async fn a_fresh_install_reads_defaults_and_writes_nothing() {
    let path = fresh_settings_path();
    let instance = serve_with(Some(path.clone())).await;
    let shell = client(&instance).await;

    let settings = get_settings(&shell).await;
    assert_eq!(settings, Settings::default());
    assert_eq!(settings.idle_exit_seconds, 600, "默认 10 分钟");
    // 读不落盘：文件还没写，就是还没写。
    assert!(!path.exists(), "读设置不该把文件写出来");

    instance.shutdown().await;
}

#[tokio::test]
async fn settings_are_read_from_the_file_at_startup() {
    let path = fresh_settings_path();
    std::fs::write(
        &path,
        r#"{ "net": { "port": "/dev/ttyUSB0" }, "idle_exit_seconds": 3 }"#,
    )
    .unwrap();
    let instance = serve_with(Some(path.clone())).await;
    let shell = client(&instance).await;

    let settings = get_settings(&shell).await;
    assert_eq!(settings.net.port, "/dev/ttyUSB0");
    assert_eq!(settings.idle_exit_seconds, 3);
    // 没写的键照旧是默认值。
    assert_eq!(settings.tabs, Default::default());

    instance.shutdown().await;
}

#[tokio::test]
async fn a_broken_file_falls_back_to_defaults_and_unknown_fields_are_ignored() {
    // 手改坏了：从默认值开始，实例照常起来（能改坏是「能手改」的另一面）。
    let path = fresh_settings_path();
    std::fs::write(&path, "{ 这不是 JSON }").unwrap();
    let instance = serve_with(Some(path.clone())).await;
    let shell = client(&instance).await;
    assert_eq!(get_settings(&shell).await, Settings::default());
    instance.shutdown().await;

    // 未知字段不报错：未来的版本加的键，这版照常读。
    let path = fresh_settings_path();
    std::fs::write(&path, r#"{ "future_key": true }"#).unwrap();
    let instance = serve_with(Some(path.clone())).await;
    let shell = client(&instance).await;
    assert_eq!(get_settings(&shell).await, Settings::default());
    instance.shutdown().await;
}

#[tokio::test]
async fn set_settings_writes_the_file_back_and_answers_with_what_was_stored() {
    let path = fresh_settings_path();
    let instance = serve_with(Some(path.clone())).await;
    let shell = client(&instance).await;

    let mut wanted = Settings::default();
    wanted.net.port = "/dev/ttyUSB1".to_owned();
    wanted.idle_exit_seconds = 0;
    let stored = set_settings(&shell, &wanted).await.unwrap();
    assert_eq!(stored, wanted, "回答里是落盘之后的全量设置");

    // 文件落了盘，内容就是这套设置，能手改也能备份。
    let text = std::fs::read_to_string(&path).unwrap();
    let on_disk: Settings = serde_json::from_str(&text).unwrap();
    assert_eq!(on_disk, wanted);
    assert_eq!(get_settings(&shell).await, wanted, "再读还是它");
    assert!(text.trim_end().ends_with('}'), "pretty JSON");
    assert!(text.ends_with('\n'), "文件以换行收尾");

    // 重启实例（新进程也一样）：读回来还是这套。
    instance.shutdown().await;
    let instance = serve_with(Some(path.clone())).await;
    let shell = client(&instance).await;
    let settings = get_settings(&shell).await;
    assert_eq!(settings, wanted);

    instance.shutdown().await;
}

#[tokio::test]
async fn set_settings_with_bad_params_is_an_error_not_a_reset() {
    let path = fresh_settings_path();
    let instance = serve_with(Some(path.clone())).await;
    let shell = client(&instance).await;

    let response = shell
        .call("set_settings", serde_json::json!({ "no_settings_here": 1 }))
        .await;
    assert!(!response.ok, "参数不对该报错：{:?}", response.result);
    let error = response.error.unwrap();
    assert!(error.contains("set_settings 的参数不对"), "{error}");
    // 报错之后核心照常服务。
    assert!(shell.call("ping", serde_json::json!({})).await.ok);

    instance.shutdown().await;
}

// ---- 终端页的 SSH 记忆（票 21）：连接成功才写回，密码从不落盘 ----

#[tokio::test]
async fn a_successful_ssh_connection_remembers_host_port_user_but_never_the_password() {
    let path = fresh_settings_path();
    let board = SshTestServer::start().await.unwrap();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        pages: Vec::new(),
        instance_dir: Some(instance_dir("settings")),
        instance_name: None,
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        settings_path: Some(path.clone()),
    })
    .await
    .unwrap();
    let shell = client(&instance).await;

    // 开一条终端页，带凭据连上测试服务器（首次启动的默认两页在，新页面认它
    // 自己的 id，别数位置）。
    let opened = shell
        .call("new_page", serde_json::json!({ "plugin": "terminal" }))
        .await;
    assert!(opened.ok, "终端页开不出来：{:?}", opened.error);
    let created = opened.result.unwrap();
    let page = created["id"].as_str().expect("新页面带 id").to_owned();
    let answer = shell
        .call(
            "connect",
            serde_json::json!({
                "page": page,
                "open": true,
                "conn_type": "ssh",
                "host": "127.0.0.1",
                "port": board.addr().port(),
                "user": "调试者",
                "password": "secret",
            }),
        )
        .await;
    assert!(answer.ok, "connect 没成功：{:?}", answer.error);
    let info = answer.result.unwrap();
    assert_eq!(info["state"], "open", "连上了才谈记忆：{info}");

    // 主机、端口、用户记进了设置文件；密码一个字都不在。
    let text = std::fs::read_to_string(&path).unwrap();
    let on_disk: Settings = serde_json::from_str(&text).unwrap();
    assert_eq!(on_disk.terminal.ssh_host, "127.0.0.1");
    assert_eq!(on_disk.terminal.ssh_port, board.addr().port());
    assert_eq!(on_disk.terminal.ssh_user, "调试者");
    assert!(!text.contains("secret"), "密码不落盘：{text}");

    // 接口读到的也是这套。
    assert_eq!(get_settings(&shell).await.terminal, on_disk.terminal);

    instance.shutdown().await;
}

#[tokio::test]
async fn a_failed_ssh_connection_writes_nothing_back() {
    let path = fresh_settings_path();
    // 拒收密码的服务器：启动页一上来就连，握不上手。
    let board = SshTestServer::start_rejecting_passwords().await.unwrap();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        pages: vec![board.spec()],
        instance_dir: Some(instance_dir("settings")),
        instance_name: None,
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        settings_path: Some(path.clone()),
    })
    .await
    .unwrap();
    let shell = client(&instance).await;

    // 连接没成，凭据一个字都不写：文件还没写出来，接口读到默认值。
    let settings = get_settings(&shell).await;
    assert_eq!(settings.terminal, Settings::default().terminal);
    assert!(!path.exists(), "没成功的连接不该写设置文件");

    instance.shutdown().await;
}
