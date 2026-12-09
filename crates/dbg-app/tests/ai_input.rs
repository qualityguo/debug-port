//! AI 输入的来源标与 ai_input 事件（票 `.scratch/ai-input-visibility/issues/02`）。
//!
//! 接缝 1：进程内起一个实例，MCP 外壳用本地接口客户端去打，界面外壳用带
//! Origin 的裸 WebSocket 去打（浏览器必带 Origin，`access.rs` 校验过同源）。
//! 板子那一头是接缝 4 的伪终端对：核心真把字节写出去，事件才算落页。

use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{
    Options, serve,
    testutil::{instance_dir, settings_file},
};
use dbg_core::wire::{CoreEvent, Frame, PageId};
use dbg_transport::testutil::PtyPair;
use dbg_transport::{NetSpec, SerialSpec, Spec};
use futures_util::{SinkExt, StreamExt};
use serde_json::{Value, json};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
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

/// 起一个带一条串口终端页的实例，对着伪终端对。
async fn start() -> Fixture {
    let serial_board = PtyPair::open().unwrap();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("ai-input")),
        settings_path: Some(settings_file("ai-input")),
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

    /// 板子那一头读 `len` 个字节：核心真写出去的凭证。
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
async fn mcp_send_announces_ai_input_with_the_original_text() {
    let fixture = start().await;
    // 观察者先连上：send 的回答出来之前，事件就已经在路上了。
    let observer = fixture.client().await;
    let actor = fixture.client().await;

    call(
        &actor,
        "send",
        json!({ "page": "gui:0", "text": "ls", "append_newline": true }),
    )
    .await;
    // 板子收到了（含补的回车）：send 真落到页面上了。
    assert_eq!(fixture.board_received(3).await, b"ls\r");

    match next_ai_input(&observer).await {
        CoreEvent::AiInput { page, text } => {
            assert_eq!(page, PageId(1));
            // 事件带的是发送的原文；补的回车不在里面。
            assert_eq!(text, "ls");
        }
        other => panic!("该是 ai_input 事件，来的是 {other:?}"),
    }

    fixture.instance.shutdown().await;
}

/// 窗口内没有 ai_input 事件。只用在「正面凭证」之后：广播走在回答/落页的同一拍，
/// 凭证到了事件也早该排队了，窗口是把已排队的事件读干净，不是碰运气。
async fn assert_no_ai_input(client: &LocalClient, what: &str) {
    let _ = tokio::time::timeout(Duration::from_millis(300), async {
        loop {
            match client.next_event().await {
                Ok(CoreEvent::AiInput { .. }) => panic!("{what}：不该有 ai_input 事件"),
                Ok(_) => continue,
                Err(error) => panic!("{what}：等事件时接口断了：{error}"),
            }
        }
    })
    .await;
}

/// 等 UI 裸套接字上自己那个方法的回答（id 对上的那条）。这路上不该有事件帧：
/// 广播走在回答前面，先到的文本帧只会是事件——真有就是坏了。
async fn ui_response(ui: &mut UiSocket, id: u64) -> Value {
    loop {
        let message = tokio::time::timeout(WAIT, ui.next())
            .await
            .expect("等不到 UI 外壳的回答");
        match message {
            Some(Ok(WsMessage::Text(text))) => {
                let parsed: Value = serde_json::from_str(&text).expect("文本帧是合法 JSON");
                assert!(
                    parsed.get("event").is_none(),
                    "界面外壳路上冒出事件帧：{parsed}"
                );
                if parsed["id"] == json!(id) {
                    return parsed;
                }
            }
            Some(Ok(_)) => continue,
            Some(Err(error)) => panic!("UI 外壳的连接出错：{error}"),
            None => panic!("UI 外壳的连接断了"),
        }
    }
}

/// 界面外壳的写都是人：send 方法（收发页发送按钮的路）和键入（写入帧）
/// 都不发 ai_input 事件，字节照常到板子。
#[tokio::test]
async fn ui_shell_typing_and_sending_stay_human() {
    let fixture = start().await;
    let observer = fixture.client().await;
    let mut ui = fixture.ui_client().await;

    // send 方法（界面收发页的发送按钮走的就是它）。
    let request = json!({
        "id": 1,
        "method": "send",
        "params": { "page": "gui:0", "text": "from ui" }
    });
    ui.send(WsMessage::text(request.to_string())).await.unwrap();
    let answer = ui_response(&mut ui, 1).await;
    assert_eq!(answer["ok"], json!(true), "{answer}");

    // 键入：写入帧（界面终端的打字路）。
    ui.send(WsMessage::binary(
        Frame::Write {
            page: PageId(1),
            data: b"typed".to_vec().into(),
        }
        .encode(),
    ))
    .await
    .unwrap();

    // 两个写按序都到了板子：链路是通的，事件也早该广播过了（有的话）。
    assert_eq!(fixture.board_received(7).await, b"from ui");
    assert_eq!(fixture.board_received(5).await, b"typed");
    assert_no_ai_input(&observer, "界面外壳").await;

    fixture.instance.shutdown().await;
}

/// hex 发送没有「原文」，失败的 send 没落页：都不广播 ai_input。
#[tokio::test]
async fn hex_and_failed_sends_stay_quiet() {
    let fixture = start().await;
    let observer = fixture.client().await;
    let actor = fixture.client().await;

    // hex 发送：板子收到了（真落页），但没有原文可广播。
    call(&actor, "send", json!({ "page": "gui:0", "hex": "03" })).await;
    assert_eq!(fixture.board_received(1).await, b"\x03");
    assert_no_ai_input(&observer, "hex 发送").await;

    // 失败的 send（页面没连）：连回答都没给成功，事件更不该有。
    call(&actor, "new_page", json!({})).await;
    let error = call_err(&actor, "send", json!({ "page": "gui:1", "text": "x" })).await;
    assert!(error.contains("未连接"), "{error}");
    assert_no_ai_input(&observer, "失败的 send").await;

    fixture.instance.shutdown().await;
}

/// 收发页的 AI send 落页也广播：事件通道对两种页面统一，消费方自己过滤。
#[tokio::test]
async fn send_receive_page_send_announces_too() {
    // 回环 echo 服务当板子。
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        while let Ok((mut socket, _)) = listener.accept().await {
            tokio::spawn(async move {
                let mut buf = [0u8; 256];
                loop {
                    match socket.read(&mut buf).await {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            if socket.write_all(&buf[..n]).await.is_err() {
                                break;
                            }
                        }
                    }
                }
            });
        }
    });

    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("ai-input")),
        settings_path: Some(settings_file("ai-input")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![Spec::TcpClient(NetSpec {
            host: addr.ip().to_string(),
            port: addr.port(),
        })],
    })
    .await
    .unwrap();
    // TCP Client 是异步建立的：页面「已打开」了再动。
    let probe = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(probe.call("ping", json!({})).await.ok);
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        assert!(tokio::time::Instant::now() < deadline, "页面没连上");
        let result = call(&probe, "pages", json!({})).await;
        if result["pages"][0]["state"] == json!("open") {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    let observer = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(observer.call("ping", json!({})).await.ok);
    let actor = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(actor.call("ping", json!({})).await.ok);

    call(&actor, "send", json!({ "page": "gui:0", "text": "hello" })).await;
    // 落页凭证：echo 原样回来了。广播走在回答前面，此刻事件已在路上。
    let params = dbg_core::wire::RecvParams {
        page: "gui:0".to_owned(),
        max_bytes: 4096,
        timeout: 5.0,
        peek: false,
        clean: false,
    };
    let received = actor.recv(params).await.expect("读回 echo");
    assert_eq!(received.text, "hello");

    match next_ai_input(&observer).await {
        CoreEvent::AiInput { page, text } => {
            assert_eq!(page, PageId(1));
            assert_eq!(text, "hello");
        }
        other => panic!("该是 ai_input 事件，来的是 {other:?}"),
    }

    instance.shutdown().await;
}
