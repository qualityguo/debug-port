//! 全局「AI 写」开关（票 `.scratch/ai-input-visibility/issues/04`）。
//!
//! 接缝与票 02 的 `ai_input.rs` 同一套：进程内起一个实例，MCP 外壳用本地接口
//! 客户端去打，界面外壳用带 Origin 的裸 WebSocket 去打（浏览器必带 Origin，
//! `access.rs` 校验过同源）。调试机那一头是接缝 4 的伪终端对：核心真把字节写
//! 出去，写才算落页。

use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{
    Options, serve,
    testutil::{instance_dir, settings_file},
};
use dbg_core::wire::{CoreEvent, Frame, PageId};
use dbg_transport::testutil::PtyPair;
use dbg_transport::{SerialSpec, Spec};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

/// 界面外壳的裸 WebSocket（测试里手搓的浏览器连接）。
type UiSocket = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// 另一头动作最多等这么久。
const WAIT: Duration = Duration::from_secs(5);

struct Fixture {
    instance: dbg_app::Instance,
    serial_board: PtyPair,
}

/// 伪终端对上的串口页参数：夹具和重启测试共用一份写法。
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

/// 照 MCP 服务的方式连上一个实例。回来时核心已经知道这个外壳连上了。
async fn client_of(instance: &dbg_app::Instance) -> LocalClient {
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    // 核心按顺序处理消息：它回答了 ping，说明前面那条「外壳连上了」已经处理过。
    assert!(client.call("ping", serde_json::json!({})).await.ok);
    client
}

/// 起一个带一条串口终端页的实例，对着伪终端对。
async fn start() -> Fixture {
    let serial_board = PtyPair::open().unwrap();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("ai-write-switch")),
        instance_name: None,
        settings_path: Some(settings_file("ai-write-switch")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![serial_spec(&serial_board)],
    })
    .await
    .unwrap();

    // 连接是异步打开的。通了夹具才算就绪。
    serial_board.wait_until_raw(WAIT).await.unwrap();

    Fixture {
        instance,
        serial_board,
    }
}

impl Fixture {
    /// 照 MCP 服务的方式连上去。回来时核心已经知道这个外壳连上了。
    /// 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这份夹具不测
    /// 审批（它只测总闸），挂一个自动批准人替界面点框。
    async fn client(&self) -> LocalClient {
        dbg_app::testutil::auto_approve(&self.instance).await;
        client_of(&self.instance).await
    }

    /// 调试机那一头读 `len` 个字节：核心真写出去的凭证。
    async fn board_received(&self, len: usize) -> Vec<u8> {
        self.serial_board.read(len, WAIT).await.unwrap()
    }

    /// 照浏览器的方式连上去：带 Origin 头（界面外壳的记号，票 02）。
    async fn ui_client(&self) -> UiSocket {
        let addr = self.instance.addr();
        let mut request = format!("ws://{addr}/ws?token={}", self.instance.token())
            .into_client_request()
            .expect("地址是合法的 ws 地址");
        request.headers_mut().insert(
            "Origin",
            format!("http://{addr}").parse().expect("Origin 头合法"),
        );
        let (socket, _response) = tokio_tungstenite::connect_async(request).await.unwrap();
        socket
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

/// UI 裸套接字上的下一帧文本（事件帧或回答帧都可能是它）。
async fn ui_next_text(ui: &mut UiSocket) -> Value {
    loop {
        let message = tokio::time::timeout(WAIT, ui.next())
            .await
            .expect("等不到 UI 外壳的文本帧");
        match message {
            Some(Ok(WsMessage::Text(text))) => {
                return serde_json::from_str(&text).expect("文本帧是合法 JSON");
            }
            Some(Ok(_)) => continue,
            Some(Err(error)) => panic!("UI 外壳的连接出错：{error}"),
            None => panic!("UI 外壳的连接断了"),
        }
    }
}

/// UI 套接字上等 id 对上的那条回答（跳过攒着的事件帧：广播走在回答前面，
/// 事件先到是常态）。
async fn ui_answer(ui: &mut UiSocket, id: u64) -> Value {
    loop {
        let frame = ui_next_text(ui).await;
        if frame.get("event").is_none() && frame["id"] == json!(id) {
            return frame;
        }
    }
}

/// 等观察者的下一条 `ai_write_changed` 事件（其余推送跳过）。
async fn next_ai_write_changed(observer: &LocalClient) -> CoreEvent {
    tokio::time::timeout(WAIT, async {
        loop {
            match observer.next_event().await.unwrap() {
                event @ CoreEvent::AiWriteChanged { .. } => return event,
                _ => continue,
            }
        }
    })
    .await
    .expect("等不到 ai_write_changed 事件")
}

/// 窗口内没有 `ai_write_changed` 事件。只用在「事件已该到齐」的时刻之后：
/// 广播走在回答/翻转的同一拍，凭证到了事件也早该排队了。
async fn assert_no_ai_write_changed(client: &LocalClient, what: &str) {
    let _ = tokio::time::timeout(Duration::from_millis(300), async {
        loop {
            match client.next_event().await {
                Ok(CoreEvent::AiWriteChanged { .. }) => {
                    panic!("{what}：不该有 ai_write_changed 事件")
                }
                Ok(_) => continue,
                Err(error) => panic!("{what}：等事件时接口断了：{error}"),
            }
        }
    })
    .await;
}

/// 开关的初值查询、翻转与广播（票 05 的接口口径在这里钉死）：外壳连上时查
/// 一次；界面外壳翻开关，事件走到回答前面、到达所有外壳；值没变的 set 是
/// 空操作，回答照给、事件不重发。
#[tokio::test]
async fn switch_query_flip_and_broadcast_to_every_shell() {
    let fixture = start().await;
    let mut ui = fixture.ui_client().await;
    let observer_a = fixture.client().await;
    let observer_b = fixture.client().await;

    // 初值：外壳连上时查一次，现在还是允许。
    let state = call(&observer_a, "get_ai_write_allowed", json!({})).await;
    assert_eq!(state["allowed"], json!(true));

    // 界面外壳翻开关（状态栏按钮的路）：事件走在回答前面。
    let request = json!({
        "id": 1,
        "method": "set_ai_write_allowed",
        "params": { "allowed": false }
    });
    ui.send(WsMessage::text(request.to_string())).await.unwrap();
    let event = ui_next_text(&mut ui).await;
    assert_eq!(event["event"], json!("ai_write_changed"), "{event}");
    assert_eq!(event["allowed"], json!(false), "{event}");
    let answer = ui_next_text(&mut ui).await;
    assert_eq!(answer["id"], json!(1), "{answer}");
    assert_eq!(answer["result"]["allowed"], json!(false), "{answer}");

    // 两个 AI 外壳收到同一条广播。
    for (name, observer) in [("A", &observer_a), ("B", &observer_b)] {
        match next_ai_write_changed(observer).await {
            CoreEvent::AiWriteChanged { allowed } => assert!(!allowed, "{name}"),
            other => panic!("{name}：该是 ai_write_changed 事件，来的是 {other:?}"),
        }
    }
    let state = call(&observer_a, "get_ai_write_allowed", json!({})).await;
    assert_eq!(state["allowed"], json!(false));

    // 值没变的 set：回答照给，事件不重发。
    call(
        &observer_b,
        "set_ai_write_allowed",
        json!({ "allowed": false }),
    )
    .await;
    assert_no_ai_write_changed(&observer_a, "重复的 set").await;

    fixture.instance.shutdown().await;
}

/// 屏蔽态（票面验收第一条）：AI 的 send 在写入口被拒（文案一字不差，调试机一个
/// 字节都没收到）；screen/recv 只读照常，connect（transport_open 的本地路）照常；
/// 人的键入（写入帧）与界面 send 照常。解除后 AI 的 send 恢复。
#[tokio::test]
async fn blocked_ai_send_is_rejected_but_everything_else_goes_through() {
    let fixture = start().await;
    let ai = fixture.client().await;
    let mut ui = fixture.ui_client().await;

    // AI 外壳翻开关也行（票面：界面外壳和 MCP 都可调）。ui 套接字会跟着收到
    // 事件，攒到后面读回答时跳过。
    call(&ai, "set_ai_write_allowed", json!({ "allowed": false })).await;

    // AI 的 send 被拒：文案一字不差，且一个字节都没到调试机。
    let error = call_err(&ai, "send", json!({ "page": "gui:0", "text": "rm -rf /" })).await;
    assert_eq!(error, "人已在界面屏蔽 AI 输入");

    // 只读照常：screen、recv（手头没数据就 0 字节）。
    call(&ai, "screen", json!({ "page": "gui:0" })).await;
    let recv = ai
        .recv(dbg_core::wire::RecvParams {
            page: "gui:0".to_owned(),
            max_bytes: 4096,
            timeout: 0.0,
            peek: false,
            clean: false,
        })
        .await
        .unwrap();
    assert_eq!(recv.bytes, 0);

    // 人的键入照常（写入帧，界面终端打字/粘贴的路）。
    ui.send(WsMessage::binary(
        Frame::Write {
            page: PageId(1),
            data: b"typed".to_vec().into(),
        }
        .encode(),
    ))
    .await
    .unwrap();
    assert_eq!(fixture.board_received(5).await, b"typed");

    // 人的界面 send 照常（收发页发送按钮走的也是 send 方法，来源标是人）。
    let request = json!({
        "id": 1,
        "method": "send",
        "params": { "page": "gui:0", "text": "human" }
    });
    ui.send(WsMessage::text(request.to_string())).await.unwrap();
    let answer = ui_answer(&mut ui, 1).await;
    assert_eq!(answer["ok"], json!(true), "{answer}");
    assert_eq!(fixture.board_received(5).await, b"human");

    // 解除后恢复：AI 的 send 照常落页。
    call(&ai, "set_ai_write_allowed", json!({ "allowed": true })).await;
    call(&ai, "send", json!({ "page": "gui:0", "text": "ls" })).await;
    assert_eq!(fixture.board_received(2).await, b"ls");

    // 连接管理照常（transport_open 的本地路）——放在最后，免得重开连接搅了
    // 上面的字节断言。
    call(&ai, "connect", json!({ "page": "gui:0" })).await;

    fixture.instance.shutdown().await;
}

/// 开关不落盘（票面验收第二条）：屏蔽后重启核心，复位「允许」，AI 的 send 照常。
/// 两起实例共用同一份设置文件：开关要是写进了设置，第二起就会带着屏蔽态起来。
#[tokio::test]
async fn restart_resets_the_switch_to_allowed() {
    let settings_path = settings_file("ai-write-switch");
    let dir = instance_dir("ai-write-switch");

    // 第一起实例：屏蔽掉。
    let serial_board = PtyPair::open().unwrap();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(dir.clone()),
        instance_name: None,
        settings_path: Some(settings_path.clone()),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![serial_spec(&serial_board)],
    })
    .await
    .unwrap();
    serial_board.wait_until_raw(WAIT).await.unwrap();
    let ai = client_of(&instance).await;
    call(&ai, "set_ai_write_allowed", json!({ "allowed": false })).await;
    instance.shutdown().await;

    // 第二起实例：同一份设置文件，新的伪终端对。开关复位允许。
    let serial_board = PtyPair::open().unwrap();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(dir),
        instance_name: None,
        settings_path: Some(settings_path),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![serial_spec(&serial_board)],
    })
    .await
    .unwrap();
    serial_board.wait_until_raw(WAIT).await.unwrap();
    let ai = client_of(&instance).await;
    // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这条测的是开关
    // 不落盘，挂一个自动批准人替界面点框。
    dbg_app::testutil::auto_approve(&instance).await;
    let state = call(&ai, "get_ai_write_allowed", json!({})).await;
    assert_eq!(state["allowed"], json!(true));
    call(&ai, "send", json!({ "page": "gui:0", "text": "ls" })).await;
    assert_eq!(serial_board.read(2, WAIT).await.unwrap(), b"ls");

    instance.shutdown().await;
}
