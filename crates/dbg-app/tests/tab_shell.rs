//! 标签壳的核心半边（票 19）：拖动排序的新方法。接缝 1：进程内起实例，
//! 用本地接口客户端去打；板子那一头用接缝 4 的伪终端对充当。
//! 恢复归核心不归外壳（ADR 0002），票 19 的核心改动都从这份测试走。

use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{
    Options, serve,
    testutil::{instance_dir, settings_file},
};
use dbg_core::wire::{CoreEvent, Frame, PageId, PageInfo, PageState};
use dbg_transport::testutil::PtyPair;
use dbg_transport::{SerialSpec, Spec};
use futures_util::StreamExt;
use serde_json::{Value, json};
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

/// 界面外壳的裸 WebSocket（测试里手搓的浏览器连接，ai_input.rs 同款）。
type UiSocket = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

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

// ---- 页面的稳定 key（票 reorder-stable-identity/01）：创建时分、会话存活期间不变 ----

#[tokio::test]
async fn reorder_keeps_the_stable_keys_with_their_sessions() {
    let fixture = start_two_serial().await;
    let client = fixture.client().await;

    // 起手两页各有各的稳定 key（从 1 依次分，都是正数）。
    let before = pages(&client).await;
    let keys_before = key_of_title(&before);
    assert_eq!(keys_before.len(), 2);
    assert!(
        before.iter().all(|page| page.key > 0),
        "稳定 key 从 1 起，不该有 0"
    );

    // 换位：key 跟着会话走，不跟位置走；位置引用照旧按新位置重算（gui:N 不动）。
    call(
        &client,
        "reorder_pages",
        json!({ "page": "gui:1", "to": 0 }),
    )
    .await;
    let after = pages(&client).await;
    assert_eq!(
        key_of_title(&after),
        keys_before,
        "换位前后每页的稳定 key 原样（标题↔key 对应不变）"
    );
    assert_eq!(after[0].id, "gui:0", "位置引用语义一字不动");
    assert_eq!(after[0].title, "终端 2", "挪上来的是原来第二条");

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn a_new_page_takes_a_key_nobody_has_used() {
    let fixture = start_two_serial().await;
    let client = fixture.client().await;

    // 连开两张：key 只往前分，谁都拿不到已经分出去的号。
    let before = pages(&client).await;
    let mut used: Vec<u32> = before.iter().map(|page| page.key).collect();
    used.sort();

    call(&client, "new_page", json!({ "plugin": "send_receive" })).await;
    call(&client, "new_page", json!({ "plugin": "terminal" })).await;

    let after = pages(&client).await;
    let highest = used.last().copied().unwrap();
    for page in &after[used.len()..] {
        assert!(
            !used.contains(&page.key),
            "新页「{}」的 key {} 没被用过",
            page.title,
            page.key
        );
        assert!(
            page.key > highest,
            "新页的 key 只往前走，不小于 {}",
            highest
        );
    }

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn a_closed_pages_key_is_not_recycled() {
    let fixture = start_two_serial().await;
    let client = fixture.client().await;

    let before = pages(&client).await;
    let highest = before.iter().map(|page| page.key).max().unwrap();
    let closed_key = before[1].key;

    // 关掉第二条（gui:1）：它的 key 跟着会话一起没。
    call(&client, "close_page", json!({ "page": "gui:1" })).await;
    let mid = pages(&client).await;
    assert_eq!(mid.len(), 1);
    assert!(
        !mid.iter().any(|page| page.key == closed_key),
        "关掉的 key {} 不该出现在清单里",
        closed_key
    );

    // 再开一张：拿的是没用过的新号，不是刚关掉的那个。
    call(&client, "new_page", json!({ "plugin": "send_receive" })).await;
    let after = pages(&client).await;
    let fresh = after.last().unwrap();
    assert!(
        fresh.key > highest,
        "新页的 key {} 该比关页前最大的 {} 更靠后（不回收）",
        fresh.key,
        highest
    );

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn pages_changed_carries_the_same_keys_as_the_listing() {
    let fixture = start_two_serial().await;
    let client = fixture.client().await;
    // 事件从另一个不调方法的外壳看（先例：事件走在回答前后都不漏）。
    let watcher = fixture.client().await;

    // 新建一张：事件带的整表和 pages 清单 key 一一对应。
    call(&client, "new_page", json!({ "plugin": "send_receive" })).await;
    let event = match next_event(&watcher).await {
        CoreEvent::PagesChanged { pages } => pages,
        other => panic!("等的是 pages_changed，来的是 {other:?}"),
    };
    let listed = pages(&client).await;
    assert_eq!(event.len(), listed.len(), "整表一张不差");
    for (from_event, from_list) in event.iter().zip(&listed) {
        assert_eq!(
            from_event.id, from_list.id,
            "同一页（{}）",
            from_event.title
        );
        assert_eq!(from_event.key, from_list.key, "事件和清单里的 key 对得上");
    }
    let mut keys: Vec<u32> = event.iter().map(|page| page.key).collect();
    keys.sort();
    keys.dedup();
    assert_eq!(keys.len(), event.len(), "key 互不相同，一一对应");

    // 排序之后：事件里的 key 仍跟着各自的标题走。
    call(
        &client,
        "reorder_pages",
        json!({ "page": "gui:2", "to": 0 }),
    )
    .await;
    let event = match next_event(&watcher).await {
        CoreEvent::PagesChanged { pages } => pages,
        other => panic!("等的是 pages_changed，来的是 {other:?}"),
    };
    let listed = pages(&client).await;
    assert_eq!(
        key_of_title(&event),
        key_of_title(&listed),
        "排序事件里 key 跟标题对得上"
    );

    fixture.instance.shutdown().await;
}

/// 每页的「标题 → 稳定 key」对子，按标题排：对应关系跟人走，不跟位置走。
fn key_of_title(list: &[PageInfo]) -> Vec<(String, u32)> {
    let mut pairs: Vec<(String, u32)> = list
        .iter()
        .map(|page| (page.title.clone(), page.key))
        .collect();
    pairs.sort();
    pairs
}

// ---- 流帧带会话的稳定 key（评审修复：换位窗口的外帧要认得出） ----

/// 照浏览器的方式连一条界面外壳的裸 WebSocket。
async fn ui_socket(fixture: &Fixture) -> UiSocket {
    let addr = fixture.instance.addr();
    let request = format!("ws://{addr}/ws?token={}", fixture.instance.token())
        .into_client_request()
        .expect("地址是合法的 ws 地址");
    let (socket, _response) = tokio_tungstenite::connect_async(request).await.unwrap();
    socket
}

/// 等发给 `page` 页号、负载里含 `needle` 的下一条流帧。事件（文本帧）与别的
/// 页号的帧都跳过；流帧把页号、稳定 key 和负载一并带回来。
async fn wait_stream_frame(ui: &mut UiSocket, page: PageId, needle: &str) -> (u32, Vec<u8>) {
    let deadline = tokio::time::Instant::now() + WAIT;
    let mut gathered: Vec<u8> = Vec::new();
    let mut key: Option<u32> = None;
    loop {
        assert!(
            tokio::time::Instant::now() < deadline,
            "等不到页 {} 上含 {needle:?} 的流帧",
            page.0
        );
        let message = tokio::time::timeout(WAIT, ui.next())
            .await
            .expect("等不到流帧")
            .expect("界面外壳的连接断了");
        let Ok(WsMessage::Binary(bytes)) = message else {
            continue;
        };
        let Frame::Stream {
            page: frame_page,
            key: frame_key,
            data,
            ..
        } = Frame::decode(bytes).expect("流帧解得开")
        else {
            continue;
        };
        if frame_page != page {
            continue;
        }
        if key.is_none() {
            key = Some(frame_key);
        }
        assert_eq!(frame_key, key.unwrap(), "同一会话的帧 key 不变");
        gathered.extend_from_slice(&data);
        if String::from_utf8_lossy(&gathered).contains(needle) {
            return (key.unwrap(), gathered);
        }
    }
}

/// 流帧带上发出会话的稳定 key（评审修复）：换位前后同一页号上可能换了会话，
/// 外壳的连接层靠 key 分认——key 相符的是同一条会话（含换位前在途的帧），
/// key 不符的是换位窗口里新占坑会话的帧，直接丢。
#[tokio::test]
async fn stream_frames_carry_the_stable_key_of_their_session() {
    let fixture = start_two_serial().await;
    let client = fixture.client().await;
    let mut ui = ui_socket(&fixture).await;

    let before = pages(&client).await;
    let (key_a, key_b) = (before[0].key, before[1].key);
    assert_ne!(key_a, key_b, "两页的 key 各是各的");

    // 换位前：gui:0（页号 1）上 A 会话的帧带 A 的 key。
    fixture.boards[0].write(b"from-a").unwrap();
    let (key, _) = wait_stream_frame(&mut ui, PageId(1), "from-a").await;
    assert_eq!(key, key_a, "流帧带的是发出会话的稳定 key");

    // 换位：gui:1 挪到最前。同一个页号 1 上换成了 B 会话，它的帧带 B 的 key
    // ——外壳据此认出「页号没变、会话换了人」。
    call(
        &client,
        "reorder_pages",
        json!({ "page": "gui:1", "to": 0 }),
    )
    .await;
    fixture.boards[1].write(b"from-b").unwrap();
    let (key, _) = wait_stream_frame(&mut ui, PageId(1), "from-b").await;
    assert_eq!(key, key_b, "换位后同页号的帧带新占坑会话的 key");

    // 挪下去的 A 会话在新页号（2）上照发，key 跟着会话走、不改号。
    fixture.boards[0].write(b"from-a2").unwrap();
    let (key, _) = wait_stream_frame(&mut ui, PageId(2), "from-a2").await;
    assert_eq!(key, key_a, "key 跟着会话走，不跟着位置走");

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
async fn a_restart_hands_out_fresh_keys_to_the_rebuilt_pages() {
    // 重启拿全新 key（票 reorder-stable-identity/01）：身份是会话的，不跨重启。
    // 安排：上次关掉了第一页，关页前位置 0、1 上的 key 是 2、3；重建出的三张
    // 页面从 1 重新分，位置 0、1 上的 key 不再是 2、3——不是接着上次的号。
    let path = write_tabs_settings(json!({
        "keys": ["send_receive", "terminal", "send_receive"],
        "titles": ["收发", "终端", "收发 2"],
        "current": 1,
    }));
    let instance = start_with_settings(path.clone()).await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(client.call("ping", json!({})).await.ok);

    // 关掉第一页：剩下的两张在位置 0、1，key 是 2、3。
    let before = pages(&client).await;
    assert_eq!(
        before.iter().map(|page| page.key).collect::<Vec<_>>(),
        [1, 2, 3],
        "三张页面从 1 依次分"
    );
    call(&client, "close_page", json!({ "page": "gui:0" })).await;
    let remaining = pages(&client).await;
    let keys_before_restart: Vec<u32> = remaining.iter().map(|page| page.key).collect();
    assert_eq!(keys_before_restart, vec![2, 3], "位置 0、1 上的 key");

    instance.shutdown().await;

    // 重启：settings 还是三张，重建出来的会话从 1 重新分 key。
    let instance = start_with_settings(path).await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(client.call("ping", json!({})).await.ok);

    let rebuilt = pages(&client).await;
    let keys_after: Vec<u32> = rebuilt.iter().map(|page| page.key).collect();
    assert_eq!(keys_after, vec![1, 2, 3], "重建的页面重新分配 key");
    assert_ne!(
        keys_after[..2],
        keys_before_restart[..],
        "重建的 key 不接着重启前的号走：全新分配"
    );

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
