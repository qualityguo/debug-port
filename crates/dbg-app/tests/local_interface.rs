//! 本地接口（接缝 1）：进程内起一个实例，用 WebSocket 客户端去打。
//!
//! 实例里有两条终端页：一条串口页对着伪终端对，一条 SSH 页对着进程内的 SSH 测试服务器。

use std::time::Duration;

use bytes::Bytes;
use dbg_app::{
    Instance, Options, serve,
    testutil::{instance_dir, settings_file},
};
use dbg_core::wire::{Frame, PageId};
use dbg_transport::testutil::{PtyPair, SshTestServer};
use dbg_transport::{SerialSpec, Spec};
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Error;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// 另一头动作最多等这么久。
const WAIT: Duration = Duration::from_secs(5);

/// 页号按给的顺序从 1 分：先是串口页，再是 SSH 页。
const SERIAL: PageId = PageId(1);
const SSH: PageId = PageId(2);

struct Fixture {
    instance: Instance,
    serial_board: PtyPair,
    ssh_board: SshTestServer,
}

async fn start() -> Fixture {
    let serial_board = PtyPair::open().unwrap();
    let ssh_board = SshTestServer::start().await.unwrap();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("interface")),
        instance_name: None,
        settings_path: Some(settings_file("interface")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![
            Spec::Serial(SerialSpec {
                port: serial_board.slave_path().to_string_lossy().into_owned(),
                baud: 115_200,
                // 旧版界面的默认值：8 数据位、无校验、1 停止位、无流控。
                data_bits: dbg_transport::DataBits::Eight,
                parity: dbg_transport::Parity::None,
                stop_bits: dbg_transport::StopBits::One,
                flow_control: dbg_transport::FlowControl::None,
            }),
            ssh_board.spec(),
        ],
    })
    .await
    .unwrap();

    // 连接是异步打开的。两条都通了，夹具才算就绪。
    serial_board.wait_until_raw(WAIT).await.unwrap();
    ssh_board.wait_for_shell().await;

    Fixture {
        instance,
        serial_board,
        ssh_board,
    }
}

impl Fixture {
    /// 照界面的方式连一个外壳。回来时核心已经知道它连上了。
    async fn connect(&self) -> Ws {
        let mut shell = connect_as_ui(
            &self.instance,
            Some(self.instance.token()),
            Some(&own_origin(&self.instance)),
        )
        .await
        .unwrap();
        // 核心按顺序处理消息：它回答了 ping，说明前面那条“外壳连上了”已经处理过。
        ping(&mut shell, 0).await;
        shell
    }
}

/// 外壳自己的来源：界面就是从实例的地址上打开的。
fn own_origin(instance: &Instance) -> String {
    format!("http://{}", instance.addr())
}

/// 一次握手的结果。
type Handshake = Result<Ws, Error>;

/// 握手被拒时的 HTTP 状态码。没被拒就说明测试写错了。
fn rejection_status(error: &Error) -> u16 {
    match error {
        Error::Http(response) => response.status().as_u16(),
        other => panic!("本该被拒，结果出了别的事：{other}"),
    }
}

/// 照界面的方式握手：令牌放在地址的查询串里，带上来源。
async fn connect_as_ui(
    instance: &Instance,
    token: Option<&str>,
    origin: Option<&str>,
) -> Handshake {
    let mut url = format!("ws://{}/ws", instance.addr());
    if let Some(token) = token {
        url.push_str(&format!("?token={token}"));
    }
    let mut request = url.into_client_request().unwrap();
    if let Some(origin) = origin {
        request
            .headers_mut()
            .insert("Origin", origin.parse().unwrap());
    }
    connect_async(request)
        .await
        .map(|(stream, _response)| stream)
}

/// 照 MCP 服务的方式握手：带令牌，不带来源。
async fn connect_as_shell(instance: &Instance, token: &str) -> Handshake {
    connect_as_ui(instance, Some(token), None).await
}

/// 手写一条握手请求发过去，把状态行读回来。用来放一个客户端库不肯发的 `Host`。
async fn raw_handshake_status(instance: &Instance, host: &str, origin: &str) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let request = format!(
        "GET /ws?token={} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\
         Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nOrigin: {origin}\r\n\r\n",
        instance.token()
    );
    let mut stream = tokio::net::TcpStream::connect(instance.addr())
        .await
        .unwrap();
    stream.write_all(request.as_bytes()).await.unwrap();
    let mut response = vec![0u8; 1024];
    let read = tokio::time::timeout(WAIT, stream.read(&mut response))
        .await
        .expect("服务器没回话")
        .unwrap();
    String::from_utf8_lossy(&response[..read])
        .lines()
        .next()
        .unwrap()
        .to_owned()
}

async fn ping(ws: &mut Ws, id: u64) -> serde_json::Value {
    let request = dbg_core::wire::Request {
        id: Some(id),
        method: "ping".into(),
        params: serde_json::json!({}),
    };
    ws.send(tokio_tungstenite::tungstenite::Message::text(
        serde_json::to_string(&request).unwrap(),
    ))
    .await
    .unwrap();

    let answer = tokio::time::timeout(WAIT, ws.next())
        .await
        .expect("核心没有回答 ping")
        .expect("外壳断了")
        .unwrap()
        .into_text()
        .expect("回答是文本");
    serde_json::from_str(&answer).expect("回答是合法的 JSON")
}

/// 旧断言：pong 之外还带 gui（这个接口是界面自己的）。
fn ok_ping() -> serde_json::Value {
    serde_json::json!({
        "id": 1,
        "ok": true,
        "result": { "pong": true, "gui": true }
    })
}

#[tokio::test]
async fn a_shell_with_the_right_token_and_origin_can_ping_the_core() {
    let fixture = start().await;
    let mut shell = connect_as_ui(
        &fixture.instance,
        Some(fixture.instance.token()),
        Some(&own_origin(&fixture.instance)),
    )
    .await
    .unwrap();

    assert_eq!(ping(&mut shell, 1).await, ok_ping());

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn a_shell_without_an_origin_can_ping_the_core() {
    let fixture = start().await;
    let token = fixture.instance.token().to_owned();
    let mut shell = connect_as_shell(&fixture.instance, &token).await.unwrap();

    assert_eq!(ping(&mut shell, 1).await, ok_ping());

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn a_connection_without_a_token_is_rejected() {
    let fixture = start().await;
    let origin = own_origin(&fixture.instance);

    let error = connect_as_ui(&fixture.instance, None, Some(&origin))
        .await
        .unwrap_err();

    assert_eq!(rejection_status(&error), 401);
    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn a_connection_with_a_wrong_token_is_rejected() {
    let fixture = start().await;
    let origin = own_origin(&fixture.instance);
    let wrong = "0".repeat(64);

    let error = connect_as_ui(&fixture.instance, Some(&wrong), Some(&origin))
        .await
        .unwrap_err();

    assert_eq!(rejection_status(&error), 401);
    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn a_connection_from_another_site_is_rejected() {
    let fixture = start().await;
    let token = fixture.instance.token().to_owned();

    let error = connect_as_ui(
        &fixture.instance,
        Some(&token),
        Some("https://evil.example"),
    )
    .await
    .unwrap_err();

    assert_eq!(rejection_status(&error), 403);
    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn a_connection_whose_host_is_not_loopback_is_rejected() {
    let fixture = start().await;
    // DNS 重绑定：别人的域名解析到了 127.0.0.1，来源也做成和它一致。
    let status = raw_handshake_status(
        &fixture.instance,
        "evil.example:1234",
        "http://evil.example:1234",
    )
    .await;

    assert!(status.starts_with("HTTP/1.1 403"), "状态行是 {status}");
    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn a_handwritten_handshake_with_the_right_host_is_accepted() {
    let fixture = start().await;
    let host = fixture.instance.addr().to_string();
    let origin = own_origin(&fixture.instance);

    let status = raw_handshake_status(&fixture.instance, &host, &origin).await;

    assert!(status.starts_with("HTTP/1.1 101"), "状态行是 {status}");
    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn each_instance_gets_its_own_random_token() {
    let first = start().await;
    let second = start().await;
    let origin = own_origin(&first.instance);

    let tokens = (first.instance.token(), second.instance.token());
    assert_ne!(tokens.0, tokens.1);
    assert_eq!(tokens.0.len(), 64);
    assert!(tokens.0.bytes().all(|byte| byte.is_ascii_hexdigit()));

    // 第二个实例的令牌拿到第一个实例上不管用。
    let error = connect_as_ui(&first.instance, Some(tokens.1), Some(&origin))
        .await
        .unwrap_err();
    assert_eq!(rejection_status(&error), 401);

    first.instance.shutdown().await;
    second.instance.shutdown().await;
}

#[tokio::test]
async fn the_interface_refuses_to_listen_on_anything_but_ipv4_loopback() {
    let fixture = start().await;
    assert!(fixture.instance.addr().ip().is_loopback());
    fixture.instance.shutdown().await;

    for listen in ["0.0.0.0:0", "[::1]:0", "192.168.1.2:0"] {
        let refused = serve(Options {
            listen: listen.parse().unwrap(),
            pages: Vec::new(),
            instance_dir: Some(instance_dir("interface")),
            instance_name: None,
            settings_path: Some(settings_file("interface")),
            theme: dbg_core::wire::Theme::System,
            ui: Default::default(),
        })
        .await;
        // 得是因为地址不是回环才拒的，不是碰巧出了别的错。
        assert!(
            matches!(&refused, Err(error) if error.to_string().contains("回环地址")),
            "监听 {listen}，结果是 {:?}",
            refused.err()
        );
    }
}

/// 外壳收到的流：拼起来的字节，和每一帧的偏移与负载。
struct Stream {
    data: Vec<u8>,
    frames: Vec<(u64, Bytes)>,
}

/// 读某个页面的流帧，攒够 `len` 字节为止。别的页面的帧跳过。
async fn collect_stream(ws: &mut Ws, page: PageId, len: usize) -> Stream {
    let mut stream = Stream {
        data: Vec::new(),
        frames: Vec::new(),
    };
    while stream.data.len() < len {
        let message = tokio::time::timeout(WAIT, ws.next())
            .await
            .expect("等不到足够的字节")
            .expect("外壳断了")
            .unwrap();
        let WsMessage::Binary(bytes) = message else {
            continue;
        };
        let frame = Frame::decode(bytes).expect("流帧解得开");
        let Frame::Stream {
            page: frame_page,
            offset,
            data,
            ..
        } = frame
        else {
            panic!("核心只会发流帧，收到的是 {frame:?}");
        };
        if frame_page == page {
            stream.data.extend_from_slice(&data);
            stream.frames.push((offset, data));
        }
    }
    stream
}

async fn send_write(ws: &mut Ws, page: PageId, data: &[u8]) {
    let frame = Frame::Write {
        page,
        data: Bytes::copy_from_slice(data),
    };
    ws.send(WsMessage::binary(frame.encode())).await.unwrap();
}

/// 板子吐的一段已知内容：256 个字节值各来一遍，再加中文和颜色控制序列。什么都原样过。
fn board_output() -> Vec<u8> {
    let mut output: Vec<u8> = (0..=255u8).collect();
    output.extend_from_slice("板子就绪\r\n".as_bytes());
    output.extend_from_slice(b"\x1b[31mRED\x1b[0m plain\r\n");
    output
}

/// 帧首尾相接：第一帧从 `start` 起，之后每帧的偏移等于上一帧的偏移加长度。
fn assert_contiguous(frames: &[(u64, Bytes)], start: u64) {
    let mut expected = start;
    for (offset, data) in frames {
        assert_eq!(*offset, expected, "帧的偏移接不上");
        expected += data.len() as u64;
    }
}

#[tokio::test]
async fn ssh_output_reaches_the_shell_byte_for_byte_and_in_order() {
    let fixture = start().await;
    let mut shell = fixture.connect().await;
    let output = board_output();

    fixture.ssh_board.write(&output);

    let stream = collect_stream(&mut shell, SSH, output.len()).await;
    assert_eq!(stream.data, output);
    assert_contiguous(&stream.frames, 0);

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn serial_output_reaches_the_shell_byte_for_byte_and_in_order() {
    let fixture = start().await;
    let mut shell = fixture.connect().await;
    let output = board_output();

    fixture.serial_board.write(&output).unwrap();

    let stream = collect_stream(&mut shell, SERIAL, output.len()).await;
    assert_eq!(stream.data, output);
    assert_contiguous(&stream.frames, 0);

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn bytes_from_the_shell_reach_the_ssh_board() {
    let fixture = start().await;
    let mut shell = fixture.connect().await;
    let typed = b"ls -l\r";

    send_write(&mut shell, SSH, typed).await;

    assert_eq!(fixture.ssh_board.received(typed.len()).await, typed);

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn bytes_from_the_shell_reach_the_serial_board() {
    let fixture = start().await;
    let mut shell = fixture.connect().await;
    let typed = b"AT+VER?\r\n";

    send_write(&mut shell, SERIAL, typed).await;

    assert_eq!(
        fixture.serial_board.read(typed.len(), WAIT).await.unwrap(),
        typed
    );

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn stream_frames_are_numbered_so_that_a_gap_shows() {
    let fixture = start().await;
    let mut shell = fixture.connect().await;

    for chunk in [b"first".as_slice(), b"second", b"third"] {
        fixture.ssh_board.write(chunk);
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let stream = collect_stream(&mut shell, SSH, 16).await;

    // 分三段写的，板子和外壳之间就是两三帧（负载高时相邻两段可能并成一帧），首尾相接。
    assert!(stream.frames.len() >= 2, "帧数是 {}", stream.frames.len());
    assert_contiguous(&stream.frames, 0);

    // 外壳要是丢了中间的帧，剩下的帧偏移就接不上，缺口看得见。
    let first = &stream.frames[0];
    let last = &stream.frames[stream.frames.len() - 1];
    assert_ne!(last.0, first.0 + first.1.len() as u64);

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn a_shell_that_arrives_later_starts_from_the_current_end() {
    let fixture = start().await;
    let mut early = fixture.connect().await;
    fixture.ssh_board.write(b"before");
    // 等早来的外壳收全了，后来的这时才连。
    assert_eq!(collect_stream(&mut early, SSH, 6).await.data, b"before");

    let mut late = fixture.connect().await;
    fixture.ssh_board.write(b"after");

    let stream = collect_stream(&mut late, SSH, 5).await;
    assert_eq!(stream.data, b"after");
    assert_eq!(stream.frames[0].0, 6, "偏移是字节流里的绝对位置");

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn shutting_the_instance_down_closes_the_connection_to_the_board() {
    let fixture = start().await;

    fixture.instance.shutdown().await;

    fixture.ssh_board.wait_for_disconnect().await;
}

#[tokio::test]
async fn shutting_the_instance_down_also_closes_the_serial_connection() {
    let mut fixture = start().await;

    // 夹具自己开着的那个从端放掉，这样串口连接是不是还握着从端，主端读一下就知道。
    fixture.serial_board.release_slave();
    assert!(
        !fixture.serial_board.is_hung_up().unwrap(),
        "连接还开着，板子那一头不该看到挂断"
    );

    fixture.instance.shutdown().await;

    let deadline = tokio::time::Instant::now() + WAIT;
    while !fixture.serial_board.is_hung_up().unwrap() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "实例关掉了，板子那一头还没看到挂断"
        );
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

// ---- `pages`、`send`、`recv`：名字和语义沿用旧版 `ipc.py` ----

use dbg_app::client::LocalClient;
use dbg_core::wire::{PageInfo, RecvParams, SendParams};

impl Fixture {
    /// 照 MCP 服务的方式连上去：带令牌，不带来源。
    async fn client(&self) -> LocalClient {
        // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这份夹具
        // 不测审批，挂一个自动批准人替界面点框。
        dbg_app::testutil::auto_approve(&self.instance).await;
        let client = LocalClient::connect(self.instance.addr(), self.instance.token())
            .await
            .unwrap();
        // 核心按顺序处理消息：它回答了 ping，说明前面那条“外壳连上了”已经处理过，
        // 之后板子吐的字节才会进这个读者的游标。
        let ping = dbg_core::wire::Request {
            id: Some(0),
            method: "ping".into(),
            params: serde_json::json!({}),
        };
        assert!(client.call("ping", ping.params).await.ok);
        client
    }
}

async fn call(client: &LocalClient, method: &str, params: serde_json::Value) -> serde_json::Value {
    let response = client.call(method, params).await;
    assert!(response.ok, "{method} 没成功：{:?}", response.error);
    response.result.unwrap()
}

/// 板子刚吐的字节要过一会儿才到核心，第一次读用它等。
fn waiting_recv(page: &str) -> RecvParams {
    RecvParams {
        timeout: 5.0,
        ..recv_params(page)
    }
}

fn recv_params(page: &str) -> RecvParams {
    RecvParams {
        page: page.to_owned(),
        max_bytes: 8192,
        timeout: 0.0,
        peek: false,
        clean: false,
    }
}

#[tokio::test]
async fn pages_lists_the_pages_with_the_ids_the_other_methods_take() {
    let fixture = start().await;
    let client = fixture.client().await;

    let listed: Vec<PageInfo> =
        serde_json::from_value(call(&client, "pages", serde_json::json!({})).await["pages"].take())
            .unwrap();

    assert_eq!(
        listed
            .iter()
            .map(|page| page.id.as_str())
            .collect::<Vec<_>>(),
        ["gui:0", "gui:1"],
        "按启动配置的顺序编号"
    );
    assert_eq!(listed[0].conn_type, "serial");
    assert!(
        listed[0].target.starts_with("/dev/pts/"),
        "{}",
        listed[0].target
    );
    assert_eq!(listed[1].conn_type, "ssh");
    // SSH 页的 target 是旧版 current_device 的形状：ssh://用户@主机:端口。
    assert_eq!(
        listed[1].target,
        format!("ssh://root@127.0.0.1:{}", fixture.ssh_board.addr().port())
    );
    for page in &listed {
        assert!(page.connected, "{} 没连上", page.id);
        assert_eq!(page.charset, "utf-8");
        // screen 随票 12 落地：终端页报全量（旧版两页都报 send/recv/screen）。
        assert_eq!(page.supported, ["send", "recv", "screen"]);
    }

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn send_writes_text_to_the_ssh_board_and_reports_how_many_bytes() {
    let fixture = start().await;
    let client = fixture.client().await;
    let params = SendParams {
        page: "gui:1".into(),
        text: Some("ls -l".into()),
        hex: None,
        append_newline: false,
        intent: None,
        timeout: None,
        resume: None,
    };

    let result = call(&client, "send", serde_json::to_value(&params).unwrap()).await;

    assert_eq!(result["sent"], 5);
    assert_eq!(result["note"], "字节已按键盘输入写入连接");
    assert_eq!(fixture.ssh_board.received(5).await, b"ls -l");

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn send_can_append_a_carriage_return_like_pressing_enter() {
    let fixture = start().await;
    let client = fixture.client().await;

    call(
        &client,
        "send",
        serde_json::json!({ "page": "gui:1", "text": "ls", "append_newline": true }),
    )
    .await;

    // 只补一个 \r：SSH 的伪终端会把它变成换行，补 \r\n 就多出一个空行。
    assert_eq!(fixture.ssh_board.received(3).await, b"ls\r");

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn send_accepts_hex_and_writes_it_to_the_serial_board() {
    let fixture = start().await;
    let client = fixture.client().await;

    let result = call(
        &client,
        "send",
        serde_json::json!({ "page": "gui:0", "hex": "0x1B 5B", "append_newline": true }),
    )
    .await;

    // 补的也是单个 \r：M0 的页面都是终端页，等同按一次 Enter。
    assert_eq!(result["sent"], 3);
    assert_eq!(
        fixture.serial_board.read(3, WAIT).await.unwrap(),
        b"\x1b[\r"
    );

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn send_with_both_text_and_hex_is_an_error() {
    let fixture = start().await;
    let client = fixture.client().await;

    let response = client
        .call(
            "send",
            serde_json::json!({ "page": "gui:1", "text": "a", "hex": "61" }),
        )
        .await;

    assert_eq!(response.error.as_deref(), Some("text 和 hex 必须二选一"));
    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn send_to_a_page_that_does_not_exist_is_an_error() {
    let fixture = start().await;
    let client = fixture.client().await;

    let response = client
        .call("send", serde_json::json!({ "page": "gui:9", "text": "a" }))
        .await;

    // 页号找不到的说法沿用旧版 ipc.py 的 _find_page。
    assert_eq!(
        response.error.as_deref(),
        Some("页面不存在: gui:9(共 2 个页面)")
    );
    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn recv_returns_what_arrived_since_the_last_read_and_then_nothing() {
    let fixture = start().await;
    let client = fixture.client().await;
    let output = board_output();
    fixture.ssh_board.write(&output);

    let first = client.recv(waiting_recv("gui:1")).await.unwrap();

    assert_eq!(first.bytes, output.len());
    assert_eq!(first.hex, dbg_core::hex::to_hex_display(&output));
    assert!(first.text.contains("板子就绪\r\n"));
    assert!(first.text.contains('\u{fffd}'), "解不开的字节换成替换字符");
    assert_eq!(first.pending, 0);
    assert_eq!(first.conn_id, "gui:1");

    // 再读一次不重复。
    let second = client.recv(recv_params("gui:1")).await.unwrap();
    assert_eq!(second.bytes, 0);
    assert_eq!(second.text, "");

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn recv_with_peek_leaves_the_data_for_the_next_read() {
    let fixture = start().await;
    let client = fixture.client().await;
    fixture.ssh_board.write(b"abc");

    let peek = RecvParams {
        peek: true,
        ..waiting_recv("gui:1")
    };
    assert_eq!(client.recv(peek.clone()).await.unwrap().text, "abc");
    assert_eq!(
        client.recv(peek.clone()).await.unwrap().text,
        "abc",
        "看多少遍都还在"
    );
    assert_eq!(client.recv(recv_params("gui:1")).await.unwrap().text, "abc");

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn recv_waits_for_new_data_up_to_its_timeout() {
    let fixture = start().await;
    let client = fixture.client().await;

    let waiting = RecvParams {
        timeout: 5.0,
        ..recv_params("gui:1")
    };
    // 数据还没到，先等一会儿再由板子吐出来。
    let late = tokio::spawn({
        let board = fixture.ssh_board.writer();
        async move {
            tokio::time::sleep(Duration::from_millis(200)).await;
            board.write(b"late");
        }
    });
    let started = tokio::time::Instant::now();
    let got = client.recv(waiting).await.unwrap();

    assert_eq!(got.text, "late");
    assert!(started.elapsed() >= Duration::from_millis(200));

    // 等不到就到时返回空的，不报错。
    let nothing = RecvParams {
        timeout: 0.2,
        ..recv_params("gui:1")
    };
    let started = tokio::time::Instant::now();
    let got = client.recv(nothing).await.unwrap();
    assert_eq!(got.bytes, 0);
    assert!(started.elapsed() >= Duration::from_millis(200));
    late.await.unwrap();

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn a_reader_that_arrives_later_does_not_get_older_output() {
    let fixture = start().await;
    let early = fixture.client().await;
    fixture.ssh_board.write(b"old stuff");

    // 早来的读者先读完，后来的这时才连。
    assert_eq!(
        early.recv(waiting_recv("gui:1")).await.unwrap().text,
        "old stuff"
    );
    let late = fixture.client().await;

    fixture.ssh_board.write(b"fresh");
    assert_eq!(
        late.recv(waiting_recv("gui:1")).await.unwrap().text,
        "fresh"
    );
    // 早来的读者也只剩新的。
    assert_eq!(
        early.recv(recv_params("gui:1")).await.unwrap().text,
        "fresh"
    );

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn recv_with_clean_washes_ansi_and_keeps_the_raw_bytes() {
    let fixture = start().await;
    let client = fixture.client().await;

    // clean 是 13 号票落的行为：洗掉控制序列，hex 字段始终是原始字节。
    // recv 自己等新数据，不用先轮询。
    fixture.ssh_board.write(b"\x1b[31mRED \x1b[0mplain");
    let response = client
        .call(
            "recv",
            serde_json::json!({ "page": "gui:1", "clean": true, "timeout": 5.0 }),
        )
        .await;
    assert!(response.ok, "{:?}", response.error);
    let result = response.result.unwrap();
    assert!(result["text"].as_str().unwrap().contains("RED plain"));
    assert_eq!(
        result["hex"],
        "1B 5B 33 31 6D 52 45 44 20 1B 5B 30 6D 70 6C 61 69 6E"
    );

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn recv_caps_the_answer_at_max_bytes() {
    let fixture = start().await;
    let client = fixture.client().await;
    fixture.ssh_board.write(b"0123456789");

    let small = RecvParams {
        max_bytes: 4,
        ..recv_params("gui:1")
    };
    let first = client
        .recv(RecvParams {
            timeout: 5.0,
            ..small
        })
        .await
        .unwrap();

    assert_eq!(first.text, "0123");
    assert_eq!(first.pending, 6);
    assert_eq!(
        client.recv(recv_params("gui:1")).await.unwrap().text,
        "456789"
    );

    fixture.instance.shutdown().await;
}

// ---- TCP Client 页面：唯一异步建立的连接，「连接中…」就挂在打开和已建立之间 ----

use dbg_transport::NetSpec;
use tokio::io::AsyncReadExt;

/// 起一个只有一条 TCP Client 页的实例，页面对着给的地址。
async fn start_tcp_client_page(host: &str, port: u16) -> (Instance, LocalClient) {
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("interface-tcp-client")),
        instance_name: None,
        settings_path: Some(settings_file("interface-tcp-client")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![Spec::TcpClient(NetSpec {
            host: host.to_owned(),
            port,
        })],
    })
    .await
    .unwrap();
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    (instance, client)
}

async fn page_state(client: &LocalClient) -> PageInfo {
    let result = call(client, "pages", serde_json::json!({})).await;
    let listed: Vec<PageInfo> = serde_json::from_value(result["pages"].clone()).unwrap();
    listed.into_iter().next().unwrap()
}

#[tokio::test]
async fn a_tcp_client_page_is_connected_only_after_the_handshake_and_bytes_reach_the_board() {
    // 板子那一头：一个真的监听套接字，握手由内核 backlog 兜着。
    let board = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = board.local_addr().unwrap();
    let (instance, client) = start_tcp_client_page(&addr.ip().to_string(), addr.port()).await;

    // 握手完成的那一刻页面才算连接上（旧版「连接中…」结束）。轮到它翻面为止。
    let deadline = tokio::time::Instant::now() + WAIT;
    let page = loop {
        let page = page_state(&client).await;
        if page.connected {
            break page;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "板子那头挂着监听，页面却一直没连上"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    };
    assert_eq!(page.conn_type, "tcp-client");
    assert_eq!(page.target, format!("{addr}"));

    // 连上之后写的字节经连接到得了板子那头（accept 之后读得到）。收发页走
    // 写入帧（键盘/连接的写路径），`send` 方法在收发页实体落地前是拒绝的。
    let mut shell = connect_as_shell(&instance, instance.token()).await.unwrap();
    send_write(&mut shell, PageId(1), b"hi").await;
    let (mut board_side, _) = board.accept().await.unwrap();
    let mut buf = [0u8; 2];
    tokio::time::timeout(WAIT, board_side.read_exact(&mut buf))
        .await
        .expect("等字节超时")
        .unwrap();
    assert_eq!(&buf, b"hi");

    instance.shutdown().await;
}

#[tokio::test]
async fn a_tcp_client_page_that_cannot_connect_stays_disconnected() {
    // 旧测试连 127.0.0.1:1 制造失败的做法；这里用黑洞地址让握手挂着或失败，
    // 两种都到不了「已建立」。无论哪条路，页面都不该算连接上。
    let (instance, client) = start_tcp_client_page("10.255.255.1", 1).await;

    for _ in 0..5 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(
            !page_state(&client).await.connected,
            "握手还没完成，页面不该算连接上"
        );
    }

    instance.shutdown().await;
}

// ---- 枚举：串口与本机地址（M3 加的、界面需要的方法） ----

use dbg_core::wire::{AddressesResult, SerialPortInfo};

#[tokio::test]
async fn serial_ports_come_with_names_and_descriptions() {
    let fixture = start().await;
    let client = fixture.client().await;

    let result = call(&client, "list_serial_ports", serde_json::json!({})).await;
    let listed: Vec<SerialPortInfo> = serde_json::from_value(result["ports"].clone()).unwrap();

    // 这台机器有什么串口就列什么（CI 上常是空的，旧版枚举也不报错）；
    // 列表里的每条都有设备名，描述可无可有（板上串口就没有）。
    for port in &listed {
        assert!(!port.port.is_empty(), "设备名不该是空的：{port:?}");
    }

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn local_addresses_list_deduped_ipv4_strings_with_loopback_last() {
    let fixture = start().await;
    let client = fixture.client().await;

    let result = call(&client, "list_addresses", serde_json::json!({})).await;
    let listed: AddressesResult = serde_json::from_value(result).unwrap();

    // TCP Server 选监听地址用（旧版 net.local_addresses）：IPv4 字符串、去过重。
    assert!(!listed.addresses.is_empty());
    let mut unique = listed.addresses.clone();
    unique.sort();
    unique.dedup();
    assert_eq!(
        unique.len(),
        listed.addresses.len(),
        "地址不该重复：{:?}",
        listed.addresses
    );
    for address in &listed.addresses {
        let parsed: std::net::IpAddr = address.parse().expect("每一项都是 IP 地址");
        assert!(parsed.is_ipv4(), "只要 IPv4：{address}");
    }
    // 回环地址总在列表里，且排在真实网卡后面（旧版 127. 排最后）。
    assert!(
        listed.addresses.iter().any(|a| a.starts_with("127.")),
        "回环地址总在列表里：{:?}",
        listed.addresses
    );
    if let (Some(first_loopback), Some(last_real)) = (
        listed.addresses.iter().position(|a| a.starts_with("127.")),
        listed
            .addresses
            .iter()
            .rposition(|a| !a.starts_with("127.")),
    ) {
        assert!(
            last_real < first_loopback,
            "回环的排最后，真实网卡优先：{:?}",
            listed.addresses
        );
    }

    fixture.instance.shutdown().await;
}
