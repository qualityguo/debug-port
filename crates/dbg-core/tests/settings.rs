//! 设置模型：旧 QSettings 的 15 个键全建模、JSON 往返、未知字段向前兼容、
//! 历史列表规则（去重、最新在前、最多 8 条）。

use dbg_core::settings::{HISTORY_LIMIT, Settings, remember_history};

/// 旧版三处代码读写过的全部键，一个不少地映射到字段上。
fn settings_with_every_old_key() -> Settings {
    let json = serde_json::json!({
        "tabs": {"keys": ["term", "sr"], "titles": ["终端", "收发"], "current": 1},
        "net": {
            "port": "/dev/ttyUSB0",
            "remote_hosts": ["192.168.1.9"],
            "udp_remotes": ["192.168.1.9:5555"]
        },
        "input": {"wrap_interval": "200", "loop_interval": "3000"},
        "window": {"splitter": [400, 200]},
        "protocol": {
            "last_file": "/home/ghq/demo_protocol.json",
            "port": "2222",
            "remote_hosts": ["10.0.0.2"],
            "udp_remotes": ["10.0.0.2:6666"],
            "vsplit": [300, 500],
            "hsplit": [600, 100]
        },
        "terminal": {"ssh_host": "192.168.1.20", "ssh_port": 2222, "ssh_user": "pi"}
    });
    serde_json::from_value(json).unwrap()
}

#[test]
fn every_old_qsettings_key_has_a_typed_field() {
    let settings = settings_with_every_old_key();
    assert_eq!(settings.tabs.keys, ["term", "sr"]);
    assert_eq!(settings.tabs.titles, ["终端", "收发"]);
    assert_eq!(settings.tabs.current, 1);
    assert_eq!(settings.net.port, "/dev/ttyUSB0");
    assert_eq!(settings.net.remote_hosts, ["192.168.1.9"]);
    assert_eq!(settings.net.udp_remotes, ["192.168.1.9:5555"]);
    assert_eq!(settings.input.wrap_interval, "200");
    assert_eq!(settings.input.loop_interval, "3000");
    assert_eq!(settings.window.splitter, [400, 200]);
    assert_eq!(settings.protocol.last_file, "/home/ghq/demo_protocol.json");
    assert_eq!(settings.protocol.port, "2222");
    assert_eq!(settings.protocol.remote_hosts, ["10.0.0.2"]);
    assert_eq!(settings.protocol.udp_remotes, ["10.0.0.2:6666"]);
    assert_eq!(settings.protocol.vsplit, [300, 500]);
    assert_eq!(settings.protocol.hsplit, [600, 100]);
    assert_eq!(settings.terminal.ssh_host, "192.168.1.20");
    assert_eq!(settings.terminal.ssh_port, 2222);
    assert_eq!(settings.terminal.ssh_user, "pi");
}

#[test]
fn json_roundtrip_is_lossless() {
    let settings = settings_with_every_old_key();
    let text = serde_json::to_string(&settings).unwrap();
    let back: Settings = serde_json::from_str(&text).unwrap();
    assert_eq!(back, settings);
}

#[test]
fn empty_json_gives_defaults() {
    let settings: Settings = serde_json::from_str("{}").unwrap();
    assert_eq!(settings, Settings::default());
    assert_eq!(settings.tabs.current, 0);
    assert!(settings.net.remote_hosts.is_empty());
}

#[test]
fn unknown_fields_are_ignored_for_forward_compatibility() {
    let settings: Settings =
        serde_json::from_str(r#"{"net": {"port": "5", "future_key": true}}"#).unwrap();
    assert_eq!(settings.net.port, "5");
}

// ---- 终端页的 SSH 记忆（票 21：旧键 `terminal/*`，密码不落盘所以不建模） ----

#[test]
fn terminal_ssh_defaults_match_the_old_form() {
    // 旧版 _restore_ssh_settings 的缺省值：127.0.0.1 / 22 / root。
    let default = Settings::default();
    assert_eq!(default.terminal.ssh_host, "127.0.0.1");
    assert_eq!(default.terminal.ssh_port, 22);
    assert_eq!(default.terminal.ssh_user, "root");
    // 缺 `terminal` 键和默认值是同一条路。
    let settings: Settings = serde_json::from_str("{}").unwrap();
    assert_eq!(settings.terminal, default.terminal);
}

#[test]
fn the_password_is_never_a_settings_field() {
    // 手改文件塞进一个 password 字段：未知字段被忽略，落盘的文件里不会有它。
    let settings: Settings = serde_json::from_str(
        r#"{"terminal": {"ssh_host": "h", "ssh_port": 2222, "ssh_user": "u", "password": "secret"}}"#,
    )
    .unwrap();
    assert_eq!(settings.terminal.ssh_host, "h");
    let text = serde_json::to_string(&settings).unwrap();
    assert!(!text.contains("secret"), "密码不该出现在设置里：{text}");
    assert!(!text.contains("password"), "密码字段不该存在：{text}");
}

// ---- 空闲退出时长（行为变化第 12 条：实例空闲退出，M3 落） ----

#[test]
fn default_settings_give_a_ten_minute_idle_exit() {
    // 默认 10 分钟；`Default` 和缺字段走同一个默认值，两边不许分叉。
    assert_eq!(Settings::default().idle_exit_seconds, 600);
    let settings: Settings = serde_json::from_str("{}").unwrap();
    assert_eq!(settings.idle_exit_seconds, 600);
}

#[test]
fn idle_exit_seconds_can_be_configured_and_zero_disables_the_exit() {
    let settings: Settings = serde_json::from_str(r#"{"idle_exit_seconds": 3}"#).unwrap();
    assert_eq!(settings.idle_exit_seconds, 3);
    let settings: Settings = serde_json::from_str(r#"{"idle_exit_seconds": 0}"#).unwrap();
    assert_eq!(settings.idle_exit_seconds, 0, "0 表示不退出");
}

// ---- 历史列表规则 ----

#[test]
fn history_deduplicates_and_puts_the_newest_first() {
    let history = vec!["a".to_owned(), "b".to_owned()];
    assert_eq!(remember_history(&history, "b"), ["b", "a"]);
    assert_eq!(remember_history(&history, "c"), ["c", "a", "b"]);
}

#[test]
fn history_is_capped_at_eight() {
    let history: Vec<String> = (0..HISTORY_LIMIT).map(|i| i.to_string()).collect();
    let updated = remember_history(&history, "new");
    assert_eq!(updated.len(), HISTORY_LIMIT);
    assert_eq!(updated.first().map(String::as_str), Some("new"));
    // 挤出去的是排最末尾的最老条目。
    assert!(!updated.contains(&"7".to_owned()));
}
