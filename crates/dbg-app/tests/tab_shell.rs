//! 标签壳的核心半边（票 19）：拖动排序的新方法。接缝 1：进程内起实例，
//! 用本地接口客户端去打；板子那一头用接缝 4 的伪终端对充当。
//! 恢复归核心不归外壳（ADR 0002），票 19 的核心改动都从这份测试走。

use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{
    Options, serve,
    testutil::{instance_dir, settings_file},
};
use dbg_core::wire::PageInfo;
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
