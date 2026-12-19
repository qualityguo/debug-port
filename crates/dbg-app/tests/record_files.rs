//! 本地文件与记录（票 15）：列目录、选路径、两种记录文件、`log` 与关页收尾。
//!
//! 接缝 1：进程内起一个实例，用本地接口客户端去打；文件一律落在临时目录。
//! 板子那一头用接缝 4 的假板子（回环 TCP、伪终端对）充当。

use std::path::{Path, PathBuf};
use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{Options, serve, testutil::instance_dir};
use dbg_transport::testutil::PtyPair;
use dbg_transport::{NetSpec, SerialSpec, Spec};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

const WAIT: Duration = Duration::from_secs(5);

/// 一条测试自己的临时目录：不碰真实的用户文件，测试之间也不抢路径
/// （唯一性由共享帮手的原子计数器保证）。
fn temp_dir(prefix: &str) -> PathBuf {
    dbg_app::testutil::instance_dir(&format!("t15-{prefix}"))
}

async fn start_with(pages: Vec<Spec>) -> dbg_app::Instance {
    let settings_path = temp_dir("settings").join("settings.json");
    serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("record-files")),
        instance_name: None,
        settings_path: Some(settings_path),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages,
    })
    .await
    .unwrap()
}

async fn client(instance: &dbg_app::Instance) -> LocalClient {
    // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这份夹具不测审批，
    // 挂一个自动批准人替界面点框。
    dbg_app::testutil::auto_approve(instance).await;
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
    std::fs::write(dir.join(".hidden"), [0x00]).unwrap();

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
    // 隐藏文件（`.` 开头）不列——对话框是挑保存位置的（2026-12-19 用户反馈）；
    // 手敲隐藏名不受限，这只管清单。
    assert_eq!(
        names,
        ["child", "payload.bin"],
        "目录在前，同类按名字排，隐藏文件不列"
    );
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

// ---- 收发页记录：数据文件只存原始数据，日志文件每行带前缀 ----

/// 起一个 TCP Client 收发页，板子那一头由测试拿着已接受的连接。
async fn start_sr() -> (dbg_app::Instance, TcpStream, LocalClient) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    let instance = start_with(vec![Spec::TcpClient(NetSpec {
        host: addr.ip().to_string(),
        port: addr.port(),
    })])
    .await;
    let client = client(&instance).await;
    wait_for_page_state(&client, "open").await;
    let (board, _) = listener.accept().await.unwrap();
    board.set_nodelay(true).unwrap();
    (instance, board, client)
}

async fn wait_for_page_state(client: &LocalClient, state: &str) {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let listed = pages(client).await;
        if listed[0]["state"] == state {
            return;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "页面一直没到 {state}：{:?}",
            listed[0]
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

async fn record(client: &LocalClient, page: &str, on: bool, kind: &str) -> Value {
    call(
        client,
        "record",
        json!({ "page": page, "on": on, "kind": kind }),
    )
    .await
}

#[tokio::test]
async fn data_files_store_raw_frames_and_log_files_prefix_every_line() {
    let (instance, mut board, client) = start_sr().await;
    let dir = temp_dir("two-kinds");
    let log_path = dir.join("recv.log");
    let data_path = dir.join("recv_data.log");

    // 日志文件：每行带时间戳、方向、字符集。日志模式默认开，帧占一整行。
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": log_path.to_string_lossy() }),
    )
    .await;
    record(&client, "gui:0", true, "log").await;
    board.write_all(b"LOG1").await.unwrap();
    let text = wait_for_file(&log_path, "LOG1 落盘", |text| text.contains("LOG1")).await;
    record(&client, "gui:0", false, "log").await;
    let lines: Vec<&str> = text.lines().collect();
    assert_eq!(lines.len(), 1, "一帧一行：{text:?}");
    let line = lines[0];
    assert!(line.starts_with('['), "带时间戳：{line}");
    assert!(line.contains("] [RX][GBK]LOG1"), "带方向与字符集：{line}");

    // 数据文件：只存原始数据，没有前缀。
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": data_path.to_string_lossy() }),
    )
    .await;
    record(&client, "gui:0", true, "data").await;
    board.write_all(b"LOG2").await.unwrap();
    wait_for_file(&data_path, "LOG2 落盘", |text| text.contains("LOG2")).await;
    record(&client, "gui:0", false, "data").await;
    assert_eq!(
        std::fs::read_to_string(&data_path).unwrap(),
        "LOG2\n",
        "数据文件只有原始数据和行尾换行"
    );

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn paused_display_also_stops_recording_like_the_old_flush_branch() {
    let (instance, mut board, client) = start_sr().await;
    let dir = temp_dir("paused");
    let path = dir.join("recv_data.log");
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": path.to_string_lossy() }),
    )
    .await;
    record(&client, "gui:0", true, "data").await;

    call(
        &client,
        "update_options",
        json!({ "page": "gui:0", "paused": true }),
    )
    .await;
    board.write_all(b"PAUSED").await.unwrap();
    // 暂停只冻显示/记录，游标照常喂：用 recv 确认字节真的到了核心。
    let probe = client
        .recv(dbg_core::wire::RecvParams {
            page: "gui:0".into(),
            max_bytes: 64,
            timeout: 5.0,
            peek: false,
            clean: false,
        })
        .await
        .unwrap();
    assert_eq!(probe.text, "PAUSED");
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert_eq!(
        std::fs::read_to_string(&path).unwrap_or_default(),
        "",
        "暂停期间到点的帧不落盘（旧 _flush_rx_burst 的分支）"
    );

    call(
        &client,
        "update_options",
        json!({ "page": "gui:0", "paused": false }),
    )
    .await;
    board.write_all(b"AFTER").await.unwrap();
    let text = wait_for_file(&path, "恢复后落盘", |text| text.contains("AFTER")).await;
    assert_eq!(text, "AFTER\n", "暂停期间的字节不会被补录");

    record(&client, "gui:0", false, "data").await;
    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn log_files_keep_the_prefix_even_when_display_log_mode_is_off() {
    let (instance, mut board, client) = start_sr().await;
    let dir = temp_dir("prefix-off");
    let path = dir.join("recv.log");

    // 显示日志模式关：屏幕路径不再有前缀。
    call(
        &client,
        "update_options",
        json!({ "page": "gui:0", "log_mode": false }),
    )
    .await;
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": path.to_string_lossy() }),
    )
    .await;
    record(&client, "gui:0", true, "log").await;
    board.write_all(b"NOPREFIX").await.unwrap();
    let text = wait_for_file(&path, "落盘", |text| text.contains("NOPREFIX")).await;
    let line = text.lines().next().unwrap_or_default();
    assert!(
        line.starts_with('['),
        "显示模式关着，日志文件仍带前缀：{line}"
    );
    assert!(
        line.contains("] [RX][GBK]NOPREFIX"),
        "方向与字符集照旧：{line}"
    );

    // 同一刻的显示路径确实没有前缀：记录与显示解耦，这才是要锁的现状。
    let shown = call(&client, "log", json!({ "page": "gui:0" })).await;
    let shown = shown["text"].as_str().unwrap();
    assert!(shown.contains("NOPREFIX"), "{shown:?}");
    assert!(
        !shown.contains('['),
        "显示模式关：屏幕文本无前缀：{shown:?}"
    );

    // 行为已按方案第 10 节第 17 条追认（2026-12-07 维护者确认维持新版：记录与显示解耦；
    // 旧版 _write_log 是显示模式关时落盘裸数据）；
    // 若裁回旧版行为，改此测试与 write_record 一处。
    record(&client, "gui:0", false, "log").await;
    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn starting_a_record_without_a_path_or_with_an_unopenable_file_is_rejected() {
    let (instance, _board, client) = start_sr().await;

    let error = call_err(&client, "record", json!({ "page": "gui:0", "on": true })).await;
    assert!(error.contains("选择记录文件"), "{error}");
    assert_eq!(
        record(&client, "gui:0", false, "log").await["recording"],
        false
    );

    let dir = temp_dir("unopenable");
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": dir.to_string_lossy() }),
    )
    .await;
    let error = call_err(&client, "record", json!({ "page": "gui:0", "on": true })).await;
    assert!(error.contains("打开记录文件失败"), "{error}");

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn closing_the_page_finishes_the_record_file_and_closes_its_handle() {
    let (instance, mut board, client) = start_sr().await;
    let dir = temp_dir("close-page");
    let path = dir.join("recv_data.log");
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": path.to_string_lossy() }),
    )
    .await;
    record(&client, "gui:0", true, "data").await;
    board.write_all(b"BYE").await.unwrap();
    wait_for_file(&path, "关页前落盘", |text| text.contains("BYE")).await;

    call(&client, "close_page", json!({ "page": "gui:0" })).await;

    assert_eq!(std::fs::read_to_string(&path).unwrap(), "BYE\n");
    assert!(
        !open_fds_pointing_to(&path),
        "关页后记录文件的句柄要关掉：{}",
        path.display()
    );

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

/// 本进程还有没有打开的文件描述符指向这个路径（Linux 的 /proc/self/fd）。
fn open_fds_pointing_to(path: &Path) -> bool {
    let Ok(entries) = std::fs::read_dir("/proc/self/fd") else {
        return false; // 没有 /proc 的平台不查这条。
    };
    entries.flatten().any(|entry| {
        std::fs::read_link(entry.path())
            .map(|target| target == path)
            .unwrap_or(false)
    })
}

#[tokio::test]
async fn shutting_down_the_instance_finishes_the_record_file() {
    let (instance, mut board, client) = start_sr().await;
    let dir = temp_dir("shutdown");
    let path = dir.join("recv_data.log");
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": path.to_string_lossy() }),
    )
    .await;
    record(&client, "gui:0", true, "data").await;
    board.write_all(b"SHUT").await.unwrap();
    wait_for_file(&path, "退出前落盘", |text| text.contains("SHUT")).await;

    instance.shutdown().await;

    assert_eq!(std::fs::read_to_string(&path).unwrap(), "SHUT\n");
    std::fs::remove_dir_all(&dir).ok();
}

// ---- 终端页记录：洗掉控制序列的可读文本 ----

#[tokio::test]
async fn terminal_recording_writes_readable_text_and_keeps_osc_split_across_writes_out() {
    let board = PtyPair::open().unwrap();
    let instance = start_with(vec![Spec::Serial(SerialSpec {
        port: board.slave_path().to_string_lossy().into_owned(),
        baud: 115_200,
        data_bits: dbg_transport::DataBits::Eight,
        parity: dbg_transport::Parity::None,
        stop_bits: dbg_transport::StopBits::One,
        flow_control: dbg_transport::FlowControl::None,
    })])
    .await;
    board.wait_until_raw(WAIT).await.unwrap();
    let client = client(&instance).await;
    let dir = temp_dir("terminal");
    let path = dir.join("terminal.log");

    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": path.to_string_lossy() }),
    )
    .await;
    record(&client, "gui:0", true, "log").await;

    // 颜色码 + CRLF，再一条 OSC 跨两包到达（旧 test_debug_assistant 的终端记录向量）。
    board.write(b"\x1b[7mRAW<LOG>\x1b[0m\r\n").unwrap();
    board.write(b"\x1b]3008;start=abc").unwrap();
    board.write(b";cwd=/home\x1b\\CLEAN\n").unwrap();

    let text = wait_for_file(&path, "终端记录落盘", |text| text.contains("CLEAN")).await;
    assert!(text.contains("RAW<LOG>"), "可见文字保留：{text:?}");
    assert!(text.contains("CLEAN"), "OSC 之后的文字保留：{text:?}");
    assert!(!text.contains('\x1b'), "控制序列洗掉：{text:?}");
    assert!(!text.contains('\r'), "回车洗掉：{text:?}");
    assert!(!text.contains("3008"), "OSC 长串不落盘：{text:?}");
    assert!(!text.contains("cwd="), "OSC 长串不落盘：{text:?}");

    record(&client, "gui:0", false, "log").await;
    board.write(b"after stop\n").unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(
        !std::fs::read_to_string(&path)
            .unwrap()
            .contains("after stop"),
        "取消记录后不再追加"
    );

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

// ---- `log`：收发页完整显示日志，终端页当前屏幕加旧版 note ----

#[tokio::test]
async fn log_returns_the_full_send_receive_log_not_just_the_screen_tail() {
    let (instance, mut board, client) = start_sr().await;
    let lines: Vec<String> = (0..50).map(|i| format!("line{i}")).collect();
    board
        .write_all(format!("{}\n", lines.join("\n")).as_bytes())
        .await
        .unwrap();

    let deadline = tokio::time::Instant::now() + WAIT;
    let text = loop {
        let result = call(&client, "log", json!({ "page": "gui:0" })).await;
        let text = result["text"].as_str().unwrap_or_default().to_owned();
        if text.contains("line49") {
            break text;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "完整日志一直没等到：{text:?}"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    };

    assert!(text.contains("line0\n"), "完整日志含最早的帧：{text:?}");
    assert!(text.contains("line49\n"), "完整日志含最新的帧：{text:?}");
    assert!(text.contains("[RX]"), "日志模式的前缀照旧：{text:?}");
    let result = call(&client, "log", json!({ "page": "gui:0" })).await;
    assert!(
        result.get("note").is_none() || result["note"].is_null(),
        "收发页没有 note"
    );

    // `screen` 只有尾部 40 行：`log` 不是它的别名。
    let screen = call(&client, "screen", json!({ "page": "gui:0" })).await;
    let screen_text = screen["text"].as_str().unwrap_or_default();
    assert!(
        !screen_text.contains("line0\n"),
        "screen 只给尾部：{screen_text:?}"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn log_returns_the_terminal_screen_with_the_old_note() {
    let board = PtyPair::open().unwrap();
    let instance = start_with(vec![Spec::Serial(SerialSpec {
        port: board.slave_path().to_string_lossy().into_owned(),
        baud: 115_200,
        data_bits: dbg_transport::DataBits::Eight,
        parity: dbg_transport::Parity::None,
        stop_bits: dbg_transport::StopBits::One,
        flow_control: dbg_transport::FlowControl::None,
    })])
    .await;
    board.wait_until_raw(WAIT).await.unwrap();
    let client = client(&instance).await;

    board.write(b"\x1b[32mroot@board:~# \x1b[0m").unwrap();
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let screen = call(&client, "screen", json!({ "page": "gui:0" })).await;
        if screen["text"]
            .as_str()
            .unwrap_or_default()
            .contains("root@board:~#")
        {
            break;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "终端屏幕一直没等到提示符"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    let result = call(&client, "log", json!({ "page": "gui:0" })).await;
    let text = result["text"].as_str().unwrap();
    assert!(text.contains("root@board:~#"), "{text:?}");
    assert!(!text.contains('\x1b'), "屏幕文本没有控制序列：{text:?}");
    assert_eq!(
        result["note"].as_str(),
        Some("终端页没有滚动历史日志,以上为当前屏幕;持续留档请在界面勾选「记录」")
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn sent_frames_are_recorded_too_with_the_tx_direction_in_log_files() {
    let (instance, _board, client) = start_sr().await;
    let dir = temp_dir("tx");
    let log_path = dir.join("tx.log");
    let data_path = dir.join("tx_data.log");

    // 日志文件：发送的帧也占一行，方向是 TX。
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": log_path.to_string_lossy() }),
    )
    .await;
    record(&client, "gui:0", true, "log").await;
    call(&client, "send", json!({ "page": "gui:0", "text": "HELLO" })).await;
    let text = wait_for_file(&log_path, "TX 落盘", |text| text.contains("HELLO")).await;
    record(&client, "gui:0", false, "log").await;
    let line = text.lines().next().unwrap_or_default();
    assert!(line.contains("] [TX][GBK]HELLO"), "带 TX 方向：{line}");

    // 数据文件：发送文本原文，没有前缀。
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": data_path.to_string_lossy() }),
    )
    .await;
    record(&client, "gui:0", true, "data").await;
    call(&client, "send", json!({ "page": "gui:0", "text": "BYE" })).await;
    let text = wait_for_file(&data_path, "TX 原始数据落盘", |text| {
        text.contains("BYE")
    })
    .await;
    record(&client, "gui:0", false, "data").await;
    assert_eq!(text, "BYE\n");

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn the_selected_path_is_the_same_state_as_the_file_data_source_path() {
    let (instance, mut board, client) = start_sr().await;
    let dir = temp_dir("shared-path");
    let path = dir.join("payload.bin");
    std::fs::write(&path, b"\x01\x02FILE").unwrap();

    // select_path 选中的文件，正是文件数据源要读的那份。
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": path.to_string_lossy() }),
    )
    .await;
    call(
        &client,
        "update_options",
        json!({ "page": "gui:0", "send_file_source": true }),
    )
    .await;
    call(
        &client,
        "send",
        json!({ "page": "gui:0", "text": "ignored" }),
    )
    .await;
    let mut received = [0u8; 6];
    board.read_exact(&mut received).await.unwrap();
    assert_eq!(&received, b"\x01\x02FILE", "选中的路径就是数据源文件");

    // 反过来：update_options 给的数据源路径也回写页面的选中路径。
    call(
        &client,
        "update_options",
        json!({ "page": "gui:0", "send_file_source": false }),
    )
    .await;
    let other = dir.join("other.bin");
    let info = call(
        &client,
        "update_options",
        json!({ "page": "gui:0", "send_file_path": other.to_string_lossy() }),
    )
    .await;
    assert_eq!(info["selected_path"], other.to_string_lossy().as_ref());

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

// ---- 保存当前数据与按大小拆分（2026-12-19 用户口径，终端页先落机制）----

#[tokio::test]
async fn save_snapshot_writes_the_text_verbatim_and_reports_bad_paths_with_reasons() {
    let instance = start_with(Vec::new()).await;
    let client = client(&instance).await;
    call(&client, "new_page", json!({})).await;
    let dir = temp_dir("snapshot");
    let path = dir.join("终端日志_20261219_101010.txt");

    let result = call(
        &client,
        "save_snapshot",
        json!({
            "page": "gui:0",
            "path": path.to_string_lossy(),
            "text": "第一行\n第二行\n",
        }),
    )
    .await;
    assert_eq!(result["path"], path.to_string_lossy().as_ref());
    assert_eq!(
        result["bytes"].as_u64().unwrap(),
        "第一行\n第二行\n".len() as u64,
        "回答带落盘字节数"
    );
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        "第一行\n第二行\n",
        "原文落盘"
    );

    // 再存一次 = 覆盖，不追加（快照语义：文件名里带了时间戳，不该长尾）。
    call(
        &client,
        "save_snapshot",
        json!({ "page": "gui:0", "path": path.to_string_lossy(), "text": "X" }),
    )
    .await;
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "X");

    // 空路径、打不开的路径都报错带原因（界面照错误提示，不静默）。
    let error = call_err(
        &client,
        "save_snapshot",
        json!({ "page": "gui:0", "path": "", "text": "x" }),
    )
    .await;
    assert!(error.contains("请先选择保存位置"), "{error}");
    let error = call_err(
        &client,
        "save_snapshot",
        json!({
            "page": "gui:0",
            "path": dir.join("nope/x.txt").to_string_lossy(),
            "text": "x",
        }),
    )
    .await;
    assert!(error.contains("保存当前数据失败"), "{error}");

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn record_with_split_rotates_to_a_numbered_file_when_the_limit_is_hit() {
    let (instance, mut board, client) = start_sr().await;
    let dir = temp_dir("split");
    let path = dir.join("big.log");
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": path.to_string_lossy() }),
    )
    .await;
    // 拆分档走 record 的 split 参数（wire 的 RecordSplit）；机制在 RecordFile，
    // 收发页的界面不提供这一档（保留现状），但通路照通——这里顺手把机制在
    // 真实记录流里验一遍。
    call(
        &client,
        "record",
        json!({ "page": "gui:0", "on": true, "kind": "data", "split": "Mb10" }),
    )
    .await;

    // 灌过 10 MiB 一点：64 KiB 一块灌 168 块（≈10.5 MiB）。数据文件每帧一行，
    // 行尾换行也记账。回环上 TCP 会把整股流聚成一帧，所以「写满就换」的粒度
    // 是一帧（可能远大于发送块）——这里只断言「原文件过了限额就不再收新的」
    // 与「换出来的文件收后续」，不上界。
    let chunk = [b'A'; 64 * 1024];
    let total: u64 = 168 * chunk.len() as u64;
    let limit = 10u64 * 1024 * 1024;
    for _ in 0..168 {
        board.write_all(&chunk).await.unwrap();
    }

    // 轮询拆分文件出现（换文件在跨限那一拍完成，新文件立即建出来）。
    let rotated = dir.join("big-001.log");
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        if rotated.exists() {
            break;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "拆分一直没发生：-001 一直不在"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    // 换出来之后的新字节都落新文件：追一小段做标记，等它出现在 -001 里。
    board.write_all(b"ZZZZ").await.unwrap();
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let text = std::fs::read_to_string(&rotated).unwrap_or_default();
        if text.contains("ZZZZ") {
            break;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "标记一直没落进换出来的文件：{text:?}"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    record(&client, "gui:0", false, "data").await;

    // 字节不丢：两份文件里的 A 总数 = 灌进去的总量（标记 ZZZZ 不含 A）。
    let count_a = |p: &Path| -> u64 {
        std::fs::read(p)
            .unwrap_or_default()
            .into_iter()
            .filter(|&byte| byte == b'A')
            .count() as u64
    };
    assert_eq!(count_a(&path) + count_a(&rotated), total, "拆分不丢字节");
    let main_size = std::fs::metadata(&path).unwrap().len();
    assert!(main_size >= limit, "原文件写满过限额才换：{main_size}");

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}
