//! 意图申报（票 `.scratch/ai-operation-modes/issues/02`）：`send` 加可选 `intent`
//! 字段，AI 真落到页面上时随 [`CoreEvent::AiInput`] 一并广播。核心只透传——
//! 自由文本不解析、不改写；无 intent 的事件不带这个字段，广播路与时序都不变。
//!
//! 接缝与夹具照 `ai_input.rs` 的先例：进程内起实例，MCP 那路用本地接口客户端，
//! 调试机那头是伪终端对——核心真把字节写出去，事件才算落页。

use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{
    Options, serve,
    testutil::{instance_dir, settings_file},
};
use dbg_core::wire::{CoreEvent, PageId};
use dbg_transport::testutil::PtyPair;
use dbg_transport::{SerialSpec, Spec};
use serde_json::{Value, json};

/// 另一头动作最多等这么久。
const WAIT: Duration = Duration::from_secs(5);

/// 调试机那一头读字节的窗口（ai_input.rs 同款放宽：只对这条读放宽，不是全局）。
const BOARD_WAIT: Duration = Duration::from_secs(30);

struct Fixture {
    instance: dbg_app::Instance,
    serial_board: PtyPair,
}

/// 起一个带一条串口终端页的实例，对着伪终端对。
async fn start() -> Fixture {
    let serial_board = PtyPair::open().unwrap();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("ai-intent")),
        instance_name: None,
        settings_path: Some(settings_file("ai-intent")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![Spec::Serial(SerialSpec {
            port: serial_board.slave_path().to_string_lossy().into_owned(),
            baud: 115_200,
            data_bits: dbg_transport::DataBits::Eight,
            parity: dbg_transport::Parity::None,
            stop_bits: dbg_transport::StopBits::One,
            flow_control: dbg_transport::FlowControl::None,
        })],
    })
    .await
    .unwrap();

    // 连接是异步打开的。通了夹具才算就绪。
    serial_board.wait_until_raw(WAIT).await.unwrap();

    // 本票不测审批门（票 01）：后台替界面点放行，send 照常落页。
    dbg_app::testutil::auto_approve(&instance).await;

    Fixture {
        instance,
        serial_board,
    }
}

impl Fixture {
    /// 照 MCP 服务的方式连上去。回来时核心已经知道这个外壳连上了。
    async fn client(&self) -> LocalClient {
        let client = LocalClient::connect(self.instance.addr(), self.instance.token())
            .await
            .unwrap();
        // 核心按顺序处理消息：它回答了 ping，说明前面那条「外壳连上了」已经处理过。
        assert!(client.call("ping", serde_json::json!({})).await.ok);
        client
    }

    /// 调试机那一头读 `len` 个字节：核心真写出去的凭证。
    async fn board_received(&self, len: usize) -> Vec<u8> {
        self.serial_board.read(len, BOARD_WAIT).await.unwrap()
    }
}

async fn call(client: &LocalClient, method: &str, params: Value) -> Value {
    let response = client.call(method, params).await;
    assert!(response.ok, "{method} 没成功：{:?}", response.error);
    response.result.unwrap()
}

/// 等观察者的下一个 `ai_input` 事件（pages_changed 这类清单事件跳过）。
async fn next_ai_input(observer: &LocalClient) -> CoreEvent {
    tokio::time::timeout(WAIT, async {
        loop {
            match observer.next_event().await.unwrap() {
                event @ CoreEvent::AiInput { .. } => return event,
                _ => continue,
            }
        }
    })
    .await
    .expect("等不到 ai_input 事件")
}

#[tokio::test]
async fn send_with_intent_broadcasts_the_intent_on_ai_input() {
    let fixture = start().await;
    // 观察者先连上：send 的回答出来之前，事件就已经在路上了。
    let observer = fixture.client().await;
    let actor = fixture.client().await;

    call(
        &actor,
        "send",
        json!({
            "page": "gui:0",
            "text": "ls",
            "append_newline": true,
            "intent": "确认目录结构",
        }),
    )
    .await;
    // 调试机收到了：send 真落到页面上了，事件才算数。
    assert_eq!(fixture.board_received(3).await, b"ls\r");

    match next_ai_input(&observer).await {
        CoreEvent::AiInput { page, text, intent } => {
            assert_eq!(page, PageId(1));
            assert_eq!(text, "ls");
            // 意图原样透传：核心不解析、不改写。
            assert_eq!(intent.as_deref(), Some("确认目录结构"));
        }
        other => panic!("该是 ai_input 事件，来的是 {other:?}"),
    }

    fixture.instance.shutdown().await;
}

/// 缺 intent 的 send：事件不带意图（反序列化后是 `None`），命令照常落页——
/// 提示归 MCP 层管（非致命 hint），核心不拦不改。
#[tokio::test]
async fn send_without_intent_keeps_the_command_and_broadcasts_no_intent() {
    let fixture = start().await;
    let observer = fixture.client().await;
    let actor = fixture.client().await;

    call(
        &actor,
        "send",
        json!({ "page": "gui:0", "text": "pwd", "append_newline": true }),
    )
    .await;
    assert_eq!(fixture.board_received(4).await, b"pwd\r");

    match next_ai_input(&observer).await {
        CoreEvent::AiInput { text, intent, .. } => {
            assert_eq!(text, "pwd");
            assert_eq!(intent, None);
        }
        other => panic!("该是 ai_input 事件，来的是 {other:?}"),
    }

    fixture.instance.shutdown().await;
}
