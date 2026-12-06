//! board_info：附录 B.5 的六条向量、旧 test_mcp_core.py 的 board_info 断言、
//! 错误路径与密码回退优先级。文件都在临时目录里，不碰真实 `~/.config`。

use std::fs;
use std::path::{Path, PathBuf};

use dbg_core::board_info::{
    BOARD_FILE_NAME, BoardInfoError, LinkKind, fallback_password, find_board_file, load_boards,
    resolve, summarize,
};

const PEER_BOARD: &str = r#"{"boards": [{"name": "peer",
    "serial": [{"device": "/dev/ttyUSB9", "baud": 9600}],
    "ssh": [{"name": "eth0", "host": "192.168.1.50", "port": 2222, "user": "ol"}]}]}"#;

/// 每个测试一个自己的临时目录：`root/board_info.json` + `root/a/b` 子目录。
fn temp_root(tag: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!("dbg-core-bi-{tag}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("a").join("b")).unwrap();
    root
}

fn write(root: &Path, relative: &str, content: &str) -> PathBuf {
    let path = root.join(relative);
    fs::write(&path, content).unwrap();
    path
}

#[test]
fn finds_board_info_from_a_subdirectory() {
    let root = temp_root("walk-up");
    write(&root, BOARD_FILE_NAME, PEER_BOARD);
    let sub = root.join("a").join("b");
    assert_eq!(find_board_file(&sub), Some(root.join(BOARD_FILE_NAME)));
}

#[test]
fn missing_file_is_none() {
    let root = temp_root("missing");
    assert_eq!(find_board_file(&root), None);
}

#[test]
fn ssh_entry_resolves_host_port_user() {
    let root = temp_root("ssh");
    write(&root, BOARD_FILE_NAME, PEER_BOARD);
    let sub = root.join("a").join("b");
    let connection = resolve(Some("peer"), Some("eth0"), LinkKind::Ssh, &sub, &root).unwrap();
    let dbg_core::board_info::Connection::Ssh {
        host,
        port,
        user,
        password,
    } = connection
    else {
        panic!("应当是 SSH 连接");
    };
    assert_eq!(
        (host.as_str(), port, user.as_str()),
        ("192.168.1.50", 2222, "ol")
    );
    // 没写密码文件：回退到 None。
    assert_eq!(password, None);
}

#[test]
fn password_falls_back_to_the_pass_file() {
    let root = temp_root("pass-fallback");
    write(&root, BOARD_FILE_NAME, PEER_BOARD);
    write(&root, "peer", "secret123\n"); // 密码目录就是 root，文件名 = 板名
    let sub = root.join("a").join("b");
    let connection = resolve(Some("peer"), Some("eth0"), LinkKind::Ssh, &sub, &root).unwrap();
    let dbg_core::board_info::Connection::Ssh { password, .. } = connection else {
        panic!("应当是 SSH 连接");
    };
    // 附录 B.5：回退密码文件生效，读到的是去掉了行尾换行的第一行。
    assert_eq!(password.as_deref(), Some("secret123"));
}

#[test]
fn configured_password_beats_the_pass_file() {
    let root = temp_root("pass-config");
    let board = r#"{"boards": [{"name": "peer",
        "ssh": [{"name": "eth0", "host": "h", "password": "in-config"}]}]}"#;
    write(&root, BOARD_FILE_NAME, board);
    write(&root, "peer", "from-file\n");
    let connection = resolve(Some("peer"), Some("eth0"), LinkKind::Ssh, &root, &root).unwrap();
    let dbg_core::board_info::Connection::Ssh { password, .. } = connection else {
        panic!("应当是 SSH 连接");
    };
    assert_eq!(password.as_deref(), Some("in-config"));
}

#[test]
fn serial_entry_resolves_device_and_baud() {
    let root = temp_root("serial");
    write(&root, BOARD_FILE_NAME, PEER_BOARD);
    let sub = root.join("a").join("b");
    let connection = resolve(Some("peer"), None, LinkKind::Serial, &sub, &root).unwrap();
    let dbg_core::board_info::Connection::Serial {
        device,
        baud,
        password,
    } = connection
    else {
        panic!("应当是串口连接");
    };
    assert_eq!((device.as_str(), baud), ("/dev/ttyUSB9", 9600));
    assert_eq!(password, None);
}

#[test]
fn serial_password_falls_back_to_the_device_name() {
    // 旧版串口回退链：板名 → 设备名（不是条目名；条目名只用于 iface 匹配）。
    // 设备名用不带斜杠的：旧版 join 对带 / 的设备名会变成绝对路径直接读设备文件，
    // 那个怪癖一并保留，测试不碰它。
    let root = temp_root("pass-tag");
    let board = r#"{"boards": [{"name": "peer",
        "serial": [{"name": "mainline", "device": "ttyUSB9"}]}]}"#;
    write(&root, BOARD_FILE_NAME, board);
    write(&root, "ttyUSB9", "by-device\n");
    let connection = resolve(Some("peer"), None, LinkKind::Serial, &root, &root).unwrap();
    let dbg_core::board_info::Connection::Serial { password, .. } = connection else {
        panic!("应当是串口连接");
    };
    assert_eq!(password.as_deref(), Some("by-device"));
}

#[test]
fn ssh_password_falls_back_to_the_entry_tag() {
    // ssh 的回退链第二级是条目名（tag）；条目没名字且没给 iface 时，tag 兜底成 "ssh"。
    let root = temp_root("pass-tag-ssh");
    let board = r#"{"boards": [{"name": "peer",
        "ssh": [{"name": "eth0", "host": "h"}]}]}"#;
    write(&root, BOARD_FILE_NAME, board);
    write(&root, "eth0", "by-tag\n");
    let connection = resolve(Some("peer"), Some("eth0"), LinkKind::Ssh, &root, &root).unwrap();
    let dbg_core::board_info::Connection::Ssh { password, .. } = connection else {
        panic!("应当是 SSH 连接");
    };
    assert_eq!(password.as_deref(), Some("by-tag"));
    // 条目没名字、iface 也没给：取第一项，tag 兜底 "ssh"。
    let board = r#"{"boards": [{"name": "peer", "ssh": [{"host": "h"}]}]}"#;
    write(&root, BOARD_FILE_NAME, board);
    write(&root, "ssh", "by-ssh\n");
    let connection = resolve(Some("peer"), None, LinkKind::Ssh, &root, &root).unwrap();
    let dbg_core::board_info::Connection::Ssh { password, .. } = connection else {
        panic!("应当是 SSH 连接");
    };
    assert_eq!(password.as_deref(), Some("by-ssh"));
}

#[test]
fn empty_password_in_config_falls_through() {
    // 旧版 `picked.get("password") or fallback`：空串按没配算。
    let root = temp_root("pass-empty");
    let board = r#"{"boards": [{"name": "peer",
        "ssh": [{"name": "eth0", "host": "h", "password": ""}]}]}"#;
    write(&root, BOARD_FILE_NAME, board);
    write(&root, "peer", "from-file\n");
    let connection = resolve(Some("peer"), Some("eth0"), LinkKind::Ssh, &root, &root).unwrap();
    let dbg_core::board_info::Connection::Ssh { password, .. } = connection else {
        panic!("应当是 SSH 连接");
    };
    assert_eq!(password.as_deref(), Some("from-file"));
}

#[test]
fn unknown_board_name_is_an_error_listing_the_boards() {
    let root = temp_root("unknown-board");
    write(&root, BOARD_FILE_NAME, PEER_BOARD);
    let error = resolve(Some("nope"), None, LinkKind::Ssh, &root, &root).unwrap_err();
    let BoardInfoError(message) = &error;
    assert!(
        message.contains("board_info.json 里没有板子 'nope'"),
        "{message}"
    );
    assert!(message.contains("现有: peer"), "{message}");
}

#[test]
fn multiple_boards_without_a_choice_is_an_error() {
    let root = temp_root("two-boards");
    let board = r#"{"boards": [{"name": "a"}, {"name": "b"}]}"#;
    write(&root, BOARD_FILE_NAME, board);
    let error = resolve(None, None, LinkKind::Ssh, &root, &root).unwrap_err();
    let BoardInfoError(message) = &error;
    assert!(
        message.contains("存在多块板子,请用 board 参数指定: a, b"),
        "{message}"
    );
}

#[test]
fn a_single_board_object_is_accepted_without_the_boards_key() {
    let root = temp_root("single");
    let board = r#"{"name": "solo", "ssh": [{"host": "1.2.3.4"}]}"#;
    write(&root, BOARD_FILE_NAME, board);
    let boards = load_boards(&root.join(BOARD_FILE_NAME)).unwrap();
    assert_eq!(boards.len(), 1);
    assert_eq!(boards[0].name.as_deref(), Some("solo"));
    // 没有 boards 键也没有 name/serial/ssh 的顶层：格式错误。
    write(&root, BOARD_FILE_NAME, r#"{"other": 1}"#);
    assert!(load_boards(&root.join(BOARD_FILE_NAME)).is_err());
}

#[test]
fn missing_required_fields_are_errors() {
    let root = temp_root("missing-fields");
    write(&root, BOARD_FILE_NAME, r#"{"boards": [{"name": "peer"}]}"#);
    let error = resolve(Some("peer"), None, LinkKind::Ssh, &root, &root).unwrap_err();
    assert!(error.to_string().contains("没有配置 ssh 条目"));
    let error = resolve(Some("peer"), None, LinkKind::Serial, &root, &root).unwrap_err();
    assert!(error.to_string().contains("没有配置 serial 条目"));

    let hostless = r#"{"boards": [{"name": "peer", "ssh": [{"user": "ol"}]}]}"#;
    write(&root, BOARD_FILE_NAME, hostless);
    let error = resolve(Some("peer"), None, LinkKind::Ssh, &root, &root).unwrap_err();
    assert!(error.to_string().contains("SSH 条目缺少 host"));

    let deviceless = r#"{"boards": [{"name": "peer", "serial": [{"baud": 9600}]}]}"#;
    write(&root, BOARD_FILE_NAME, deviceless);
    let error = resolve(Some("peer"), None, LinkKind::Serial, &root, &root).unwrap_err();
    assert!(error.to_string().contains("串口条目缺少 device"));
}

#[test]
fn an_unknown_iface_name_is_an_error() {
    let root = temp_root("unknown-iface");
    write(&root, BOARD_FILE_NAME, PEER_BOARD);
    let error = resolve(Some("peer"), Some("wlan0"), LinkKind::Ssh, &root, &root).unwrap_err();
    assert!(error.to_string().contains("板子没有名为 'wlan0' 的SSH条目"));
}

#[test]
fn broken_json_and_broken_shapes_are_distinguished() {
    let root = temp_root("broken");
    write(&root, BOARD_FILE_NAME, "{not json");
    let error = load_boards(&root.join(BOARD_FILE_NAME)).unwrap_err();
    assert!(error.to_string().contains("解析失败"));
    write(&root, BOARD_FILE_NAME, "[1, 2, 3]");
    let error = load_boards(&root.join(BOARD_FILE_NAME)).unwrap_err();
    assert!(error.to_string().contains("格式错误"));
    // 文件不是合法 UTF-8：旧版 UnicodeDecodeError ⊂ ValueError，归「解析失败」。
    fs::write(root.join(BOARD_FILE_NAME), [0xff, 0xfe, b'{']).unwrap();
    let error = load_boards(&root.join(BOARD_FILE_NAME)).unwrap_err();
    assert!(error.to_string().contains("解析失败"), "{error}");
}

// ---- 旧版真值口径的对拍（空串按没配算、null 按没有算） ----

#[test]
fn empty_string_host_or_device_counts_as_missing() {
    let root = temp_root("empty-string");
    write(
        &root,
        BOARD_FILE_NAME,
        r#"{"boards": [{"name": "peer", "ssh": [{"host": ""}]}]}"#,
    );
    let error = resolve(Some("peer"), None, LinkKind::Ssh, &root, &root).unwrap_err();
    assert!(error.to_string().contains("SSH 条目缺少 host"), "{error}");
    write(
        &root,
        BOARD_FILE_NAME,
        r#"{"boards": [{"name": "peer", "serial": [{"device": ""}]}]}"#,
    );
    let error = resolve(Some("peer"), None, LinkKind::Serial, &root, &root).unwrap_err();
    assert!(error.to_string().contains("串口条目缺少 device"), "{error}");
}

#[test]
fn a_null_boards_key_takes_the_single_board_path() {
    // 旧版 data.get("boards") 对 null 返回 None：带 name 键就走单板。
    let root = temp_root("null-boards");
    write(
        &root,
        BOARD_FILE_NAME,
        r#"{"boards": null, "name": "solo"}"#,
    );
    let boards = load_boards(&root.join(BOARD_FILE_NAME)).unwrap();
    assert_eq!(boards.len(), 1);
    assert_eq!(boards[0].name.as_deref(), Some("solo"));
}

#[test]
fn summary_renders_a_missing_host_as_the_old_none_literal() {
    // 旧版 f-string 对缺 host 渲染出字面量 "None"（畸形配置的边角，照搬）。
    let root = temp_root("summary-none");
    write(
        &root,
        BOARD_FILE_NAME,
        r#"{"boards": [{"name": "peer", "ssh": [{"user": "ol"}]}]}"#,
    );
    let boards = load_boards(&root.join(BOARD_FILE_NAME)).unwrap();
    let json = serde_json::to_value(summarize(&boards[0])).unwrap();
    assert_eq!(json["ssh"], serde_json::json!(["ol@None:22"]));
}

// ---- 附录 B.5：列表摘要 ----

#[test]
fn the_board_summary_matches_the_old_shape() {
    let root = temp_root("summary");
    write(&root, BOARD_FILE_NAME, PEER_BOARD);
    let boards = load_boards(&root.join(BOARD_FILE_NAME)).unwrap();
    let summary = summarize(&boards[0]);
    let json = serde_json::to_value(&summary).unwrap();
    assert_eq!(json["name"], "peer");
    assert_eq!(json["serial"], serde_json::json!(["/dev/ttyUSB9"]));
    // SSH 摘要是 user@host:port 字符串。
    assert_eq!(json["ssh"], serde_json::json!(["ol@192.168.1.50:2222"]));
}

#[test]
fn fallback_password_reads_the_first_line_and_handles_emptiness() {
    let root = temp_root("fallback-password");
    write(&root, "named", "first line\nsecond\n");
    assert_eq!(
        fallback_password("named", &root).as_deref(),
        Some("first line")
    );
    write(&root, "blank", "\n");
    assert_eq!(fallback_password("blank", &root), None);
    assert_eq!(fallback_password("absent", &root), None);
}
