//! 标签壳的核心半边（票 19）：拖动排序的新方法。接缝 1：进程内起实例，
//! 用本地接口客户端去打；板子那一头用接缝 4 的伪终端对充当。
//! 恢复归核心不归外壳（ADR 0002），票 19 的核心改动都从这份测试走。

use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{
    Options, serve,
    testutil::{instance_dir, settings_file},
};
use dbg_core::wire::{CoreEvent, PageInfo, PageState};
use dbg_transport::testutil::PtyPair;
use dbg_transport::{SerialSpec, Spec};
use serde_json::{Value, json};

/// 另一头动作最多等这么久。
const WAIT: Duration = Duration::from_secs(5);

struct Fixture {
    instance: dbg_app::Instance,
    /// 两块板子，对应两条串口页（CLI 启动页）。
    boards: Vec<PtyPair>,
}

/// 起一个带两条串口页的实例：gui:0 对 boards[0]，gui:1 对 boards[1]。
async fn start_two_serial() -> Fixture {
    let boards = vec![PtyPair::open().unwrap(), PtyPair::open().unwrap()];
    let pages = boards.iter().map(serial_spec).collect();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("tab-shell")),
        settings_path: Some(settings_file("tab-shell")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages,
    })
    .await
    .unwrap();
    // 两条启动页一上来就连，都通了夹具才算就绪。
    for board in &boards {
        board.wait_until_raw(WAIT).await.unwrap();
    }
    Fixture { instance, boards }
}

fn serial_spec(board: &PtyPair) -> Spec {
    Spec::Serial(SerialSpec {
        port: board.slave_path().to_string_lossy().into_owned(),
        baud: 115_200,
        data_bits: dbg_transport::DataBits::Eight,
        parity: dbg_transport::Parity::None,
        stop_bits: dbg_transport::StopBits::One,
        flow_control: dbg_transport::FlowControl::None,
    })
}

impl Fixture {
    /// 照 MCP 服务的方式连上去。回来时核心已经知道这个外壳连上了。
    async fn client(&self) -> LocalClient {
        let client = LocalClient::connect(self.instance.addr(), self.instance.token())
            .await
            .unwrap();
        // 核心按顺序处理消息：它回答了 ping，说明「外壳连上了」已经处理过。
        assert!(client.call("ping", json!({})).await.ok);
        client
    }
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

async fn pages(client: &LocalClient) -> Vec<PageInfo> {
    let result = call(client, "pages", json!({})).await;
    serde_json::from_value(result["pages"].clone()).unwrap()
}

/// 页面清单的一眼写法：`标题(种类@连接没有)`，断言失败时读得出来谁在哪。
fn sketch(list: &[PageInfo]) -> Vec<String> {
    list.iter()
        .map(|page| {
            format!(
                "{}({}@{})",
                page.title,
                page.plugin,
                if page.connected { "open" } else { "closed" }
            )
        })
        .collect()
}

// ---- 拖动排序：reorder_pages（命名贴 wire 风格，票 19） ----

#[tokio::test]
async fn reorder_pages_moves_the_page_and_the_refs_follow() {
    let fixture = start_two_serial().await;
    let client = fixture.client().await;

    // 起手是两条串口页：gui:0 对 boards[0]，gui:1 对 boards[1]。
    // 把 gui:1 挪到最前：引用按位置编，往后 gui:0 是原来的第二条。
    let result = call(
        &client,
        "reorder_pages",
        json!({ "page": "gui:1", "to": 0 }),
    )
    .await;
    let listed: Vec<PageInfo> = serde_json::from_value(result["pages"].clone()).unwrap();
    assert_eq!(listed.len(), 2);
    let after = pages(&client).await;
    assert_eq!(sketch(&after), sketch(&listed), "回答和 pages 如实");

    // 页号语义跟着位置走：往 gui:0 写的字节要落在被挪上来的那块板子（boards[1]）。
    call(
        &client,
        "send",
        json!({ "page": "gui:0", "text": "who gets this" }),
    )
    .await;
    let got = fixture.boards[1]
        .read("who gets this".len(), WAIT)
        .await
        .unwrap();
    assert_eq!(
        String::from_utf8_lossy(&got),
        "who gets this",
        "挪上来的页面（现在的 gui:0）收到字节"
    );
    // 留在原位的页面收不到：等一小会儿，一个字节都不该来。
    assert!(
        fixture.boards[0]
            .read(1, Duration::from_millis(300))
            .await
            .is_err(),
        "留在原位的页面不该收到字节"
    );

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn reorder_pages_rejects_a_bad_target_and_a_missing_page() {
    let fixture = start_two_serial().await;
    let client = fixture.client().await;

    let error = call_err(
        &client,
        "reorder_pages",
        json!({ "page": "gui:0", "to": 2 }),
    )
    .await;
    assert!(error.contains("目标位置"), "{error}");

    let error = call_err(
        &client,
        "reorder_pages",
        json!({ "page": "gui:9", "to": 0 }),
    )
    .await;
    assert!(error.contains("页面不存在"), "{error}");

    // 报错之后页面一张不少、次序不动。
    let listed = pages(&client).await;
    assert_eq!(listed.len(), 2);

    fixture.instance.shutdown().await;
}

// ---- 页面清单事件：新建、关闭、排序、连接三态的变化整表推给外壳 ----

/// 等核心推来的下一个事件。
async fn next_event(client: &LocalClient) -> CoreEvent {
    tokio::time::timeout(WAIT, client.next_event())
        .await
        .expect("等不到事件")
        .expect("事件通道断了")
}

#[tokio::test]
async fn page_list_changes_reach_the_shells_as_events() {
    let fixture = start_two_serial().await;
    let client = fixture.client().await;
    // 事件从另一个不调方法的外壳看：改动方自己的回答和事件谁先谁后都不漏。
    let watcher = fixture.client().await;

    // 新建：清单多一张，事件带全量（外壳照单全收，不自己拼增量）。
    call(&client, "new_page", json!({ "plugin": "send_receive" })).await;
    match next_event(&watcher).await {
        CoreEvent::PagesChanged { pages } => {
            assert_eq!(pages.len(), 3, "新建之后整表三张：{pages:?}");
            assert_eq!(pages[2].title, "收发");
        }
        other => panic!("等的是 pages_changed，来的是 {other:?}"),
    }

    // 排序：事件的清单次序跟着变。
    call(
        &client,
        "reorder_pages",
        json!({ "page": "gui:2", "to": 0 }),
    )
    .await;
    match next_event(&watcher).await {
        CoreEvent::PagesChanged { pages } => {
            assert_eq!(pages[0].title, "收发", "挪到最前的事件清单：{pages:?}");
            assert_eq!(pages[0].id, "gui:0", "引用按新位置重算");
        }
        other => panic!("等的是 pages_changed，来的是 {other:?}"),
    }

    // 连接的三态也算清单的模样：关掉 gui:1（串口页，此刻开着）的连接，事件里的状态如实。
    call(
        &client,
        "connect",
        json!({ "page": "gui:1", "open": false }),
    )
    .await;
    match next_event(&watcher).await {
        CoreEvent::PagesChanged { pages } => {
            assert_eq!(pages[1].state, PageState::Closed, "关掉之后事件里是已关闭");
        }
        other => panic!("等的是 pages_changed，来的是 {other:?}"),
    }

    // 关页：清单少一张。
    call(&client, "close_page", json!({ "page": "gui:1" })).await;
    match next_event(&watcher).await {
        CoreEvent::PagesChanged { pages } => {
            assert_eq!(pages.len(), 2, "关掉之后整表两张：{pages:?}");
        }
        other => panic!("等的是 pages_changed，来的是 {other:?}"),
    }

    fixture.instance.shutdown().await;
}

// ---- 恢复归核心：重启按 settings.tabs 重建页面（ADR 0002，票 19） ----

/// 起一个不带 CLI 启动页、设置指向给定文件的实例。
async fn start_with_settings(settings_path: std::path::PathBuf) -> dbg_app::Instance {
    serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("tab-shell")),
        settings_path: Some(settings_path),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: Vec::new(),
    })
    .await
    .unwrap()
}

/// 写一份设置文件：标签壳的键加空闲退出（测试别让空闲退出把实例收走）。
fn write_tabs_settings(tabs: Value) -> std::path::PathBuf {
    let path = instance_dir("tab-shell").join("settings.json");
    std::fs::write(
        &path,
        serde_json::to_string(&json!({ "idle_exit_seconds": 0, "tabs": tabs })).unwrap(),
    )
    .unwrap();
    path
}

#[tokio::test]
async fn a_restart_rebuilds_the_pages_from_settings_tabs() {
    // 上次开着：收发、终端、再一条收发（titles 是自动命名的结果，原样存档）。
    let path = write_tabs_settings(json!({
        "keys": ["send_receive", "terminal", "send_receive"],
        "titles": ["收发", "终端", "收发 2"],
        "current": 1,
    }));
    let instance = start_with_settings(path).await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(client.call("ping", json!({})).await.ok);

    // 重启后 pages 如实：种类按 keys 重建，标题原样应用（旧版没有改名入口，
    // tabs.titles 存的就是自动命名的结果）。
    let listed = pages(&client).await;
    assert_eq!(
        sketch(&listed),
        [
            "收发(send_receive@closed)",
            "终端(terminal@closed)",
            "收发 2(send_receive@closed)"
        ],
        "恢复出的页面如实"
    );

    // 恢复只重建页面，不自动连：存下的只有种类和标题，连接目标归各页面的记忆。
    assert!(
        listed.iter().all(|page| page.state == PageState::Closed),
        "恢复出来的页面不该自己连"
    );

    // 命名计数接着存下的标题走：再开一条终端页叫终端 2，不是终端。
    let created = call(&client, "new_page", json!({ "plugin": "terminal" })).await;
    assert_eq!(created["title"], "终端 2", "命名接着恢复的页面往下数");

    instance.shutdown().await;
}

#[tokio::test]
async fn the_first_run_defaults_to_a_send_receive_and_a_terminal_page() {
    // tabs.keys 为空（首次启动），也没有 CLI 启动页：默认开收发页和终端页两页。
    let path = write_tabs_settings(json!({ "keys": [], "titles": [], "current": 0 }));
    let instance = start_with_settings(path).await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(client.call("ping", json!({})).await.ok);

    let listed = pages(&client).await;
    assert_eq!(
        sketch(&listed),
        ["收发(send_receive@closed)", "终端(terminal@closed)"],
        "user story 10：装好就能用，默认两页"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn cli_startup_pages_beat_the_saved_tabs() {
    // --ssh/--serial 给了就不恢复（M0 语义）：开指定的页，存下的 tabs 不参与。
    let board = PtyPair::open().unwrap();
    let path = write_tabs_settings(json!({
        "keys": ["send_receive", "send_receive"],
        "titles": ["收发", "收发 2"],
        "current": 0,
    }));
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("tab-shell")),
        settings_path: Some(path),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![serial_spec(&board)],
    })
    .await
    .unwrap();
    board.wait_until_raw(WAIT).await.unwrap();

    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(client.call("ping", json!({})).await.ok);

    let listed = pages(&client).await;
    assert_eq!(
        sketch(&listed),
        ["终端(terminal@open)"],
        "CLI 启动页优先：一条串口页（种类按连接的样子定），存下的两条不出现"
    );

    instance.shutdown().await;
}
