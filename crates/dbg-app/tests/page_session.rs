//! 页面会话（票 11）：页面种类、三态、连接开关、新建与关闭页面、补字节、断开客户端。
//!
//! 接缝 1：进程内起一个实例，用本地接口客户端去打。板子那一头用接缝 4 的假板子
//! 充当：伪终端对、进程内 SSH 测试服务器、本机回环端口。

use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{
    Options, serve,
    testutil::{instance_dir, settings_file},
};
use dbg_core::wire::{PageInfo, PageState};
use dbg_transport::testutil::{PtyPair, SshTestServer};
use dbg_transport::{NetSpec, SerialSpec, Spec};
use serde_json::Value;
use tokio::net::TcpStream;

/// 另一头动作最多等这么久。
const WAIT: Duration = Duration::from_secs(5);

struct Fixture {
    instance: dbg_app::Instance,
    serial_board: PtyPair,
    ssh_board: SshTestServer,
}

/// 起一个带两条终端页的实例：一条串口页对着伪终端对，一条 SSH 页对着测试服务器。
async fn start() -> Fixture {
    let serial_board = PtyPair::open().unwrap();
    let ssh_board = SshTestServer::start().await.unwrap();
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("page-session")),
        instance_name: None,
        settings_path: Some(settings_file("page-session")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages: vec![
            Spec::Serial(SerialSpec {
                port: serial_board.slave_path().to_string_lossy().into_owned(),
                baud: 115_200,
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

/// 起一个页面配置自给的实例。
async fn start_with(pages: Vec<Spec>) -> dbg_app::Instance {
    let instance = serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("page-session")),
        instance_name: None,
        settings_path: Some(settings_file("page-session")),
        theme: dbg_core::wire::Theme::System,
        ui: Default::default(),
        pages,
    })
    .await
    .unwrap();
    // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这份夹具不测
    // 审批，挂一个自动批准人替界面点框。
    dbg_app::testutil::auto_approve(&instance).await;
    instance
}

impl Fixture {
    /// 照 MCP 服务的方式连上去。回来时核心已经知道这个外壳连上了。
    async fn client(&self) -> LocalClient {
        // 审批门（票 ai-operation-modes/01）之后 AI 的写默认必问：这份夹具
        // 不测审批，挂一个自动批准人替界面点框。
        dbg_app::testutil::auto_approve(&self.instance).await;
        let client = LocalClient::connect(self.instance.addr(), self.instance.token())
            .await
            .unwrap();
        // 核心按顺序处理消息：它回答了 ping，说明前面那条「外壳连上了」已经处理过。
        assert!(client.call("ping", serde_json::json!({})).await.ok);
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
    let result = call(client, "pages", serde_json::json!({})).await;
    serde_json::from_value(result["pages"].clone()).unwrap()
}

/// 轮询 `pages` 直到 `predicate` 成立。条件一直不成立就是行为坏了，不是慢。
async fn wait_until_page(
    client: &LocalClient,
    what: &str,
    mut predicate: impl FnMut(&PageInfo) -> bool,
) -> PageInfo {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let page = pages(client).await.into_iter().next().expect("有页面");
        if predicate(&page) {
            return page;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "页面状态一直没等到：{what}，现在是 {page:?}"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

// ---- 页面信息按种类如实填写（旧版 `_page_info` 的字段） ----

#[tokio::test]
async fn pages_reports_terminal_pages_truthfully() {
    let fixture = start().await;
    let client = fixture.client().await;

    let listed = pages(&client).await;

    assert_eq!(listed.len(), 2);
    let [serial, ssh] = listed.as_slice() else {
        panic!("两条页面：{listed:?}");
    };
    // 串口终端页：id 按位置编，标题按种类补最小编号（一律带序号）。
    assert_eq!(serial.id, "gui:0");
    assert_eq!(serial.title, "终端 1");
    assert_eq!(serial.plugin, "terminal");
    assert_eq!(serial.conn_type, "serial");
    assert_eq!(
        serial.target,
        fixture.serial_board.slave_path().to_string_lossy()
    );
    assert_eq!(serial.charset, "utf-8");
    // screen 随票 12 落地：终端页报全量 ["send", "recv", "screen"]（旧版两页同款）。
    assert_eq!(serial.supported, ["send", "recv", "screen"]);
    // 三态：开好的页面是已打开，connected 照旧是它的布尔影子。
    assert_eq!(serial.state, PageState::Open);
    assert!(serial.connected);
    assert_eq!(serial.reason, None);

    // SSH 终端页：target 是旧版 current_device 的 ssh:// 形状。
    assert_eq!(ssh.id, "gui:1");
    assert_eq!(ssh.title, "终端 2");
    assert_eq!(ssh.conn_type, "ssh");
    assert_eq!(
        ssh.target,
        format!("ssh://root@127.0.0.1:{}", fixture.ssh_board.addr().port())
    );
    assert_eq!(ssh.state, PageState::Open);

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn pages_reports_a_send_receive_page_truthfully() {
    // 网络连接归收发页（旧版只有收发页有网络模式）。TCP Server 页对回环监听。
    let instance = start_with(vec![Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port: 0,
    })])
    .await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    let listed = pages(&client).await;

    let [page] = listed.as_slice() else {
        panic!("一条页面：{listed:?}");
    };
    assert_eq!(page.id, "gui:0");
    assert_eq!(page.title, "收发 1");
    assert_eq!(page.plugin, "send_receive");
    assert_eq!(page.conn_type, "tcp-server");
    assert!(page.target.starts_with("127.0.0.1:"), "{}", page.target);
    // 接收字符集默认 GBK（旧版 rx_encoding 的初值）；send 的发送路径和 screen 的
    // 接收日志尾部都落地了（票 13/14），supported 报全量（旧版两页同款）。
    assert_eq!(page.charset, "gbk");
    assert_eq!(page.supported, ["send", "recv", "screen"]);
    assert_eq!(page.state, PageState::Open);
    assert_eq!(page.clients, Vec::<String>::new());
    assert_eq!((page.rx_count, page.tx_count), (0, 0), "新页面零计数");

    instance.shutdown().await;
}

// ---- 三态：已关闭 / 连接中 / 已打开 ----

#[tokio::test]
async fn a_tcp_client_page_is_connecting_until_the_handshake_completes() {
    // 板子那一头：一个真的监听套接字，握手由内核 backlog 兜着。
    let board = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = board.local_addr().unwrap();
    let instance = start_with(vec![Spec::TcpClient(NetSpec {
        host: addr.ip().to_string(),
        port: addr.port(),
    })])
    .await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    // 打开立即返回，握手成功才转已打开。轮到它翻面为止。
    let page = wait_until_page(&client, "握手完成", |page| {
        page.state == PageState::Open
    })
    .await;
    assert_eq!(page.conn_type, "tcp-client");

    instance.shutdown().await;
}

#[tokio::test]
async fn a_tcp_client_page_that_cannot_reach_its_board_stays_unopened() {
    // 黑洞地址：握手挂着或失败，两种都到不了「已打开」。
    let instance = start_with(vec![Spec::TcpClient(NetSpec {
        host: "10.255.255.1".into(),
        port: 1,
    })])
    .await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    for _ in 0..5 {
        tokio::time::sleep(Duration::from_millis(100)).await;
        let page = pages(&client).await.into_iter().next().unwrap();
        assert_ne!(
            page.state,
            PageState::Open,
            "握手没完成，页面不该算已打开：{page:?}"
        );
        assert!(!page.connected);
    }

    instance.shutdown().await;
}

#[tokio::test]
async fn a_serial_unplug_returns_the_page_to_closed_with_the_reason() {
    // 自己起夹具：板子（伪终端对整个）要在测试中途整个丢掉，充当「拔出」。
    let board = PtyPair::open().unwrap();
    let instance = start_with(vec![serial_spec(&board)]).await;
    board.wait_until_raw(WAIT).await.unwrap();
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert_eq!(
        pages(&client).await.into_iter().next().unwrap().state,
        PageState::Open
    );

    // 串口拔出 = 板子那一头整个没了：pty 从端读到「文件尾」在串口上不存在，
    // 这是异常，错误事件把页面带回已关闭并留原因。
    drop(board);
    let page = wait_until_page(&client, "串口拔出后回到已关闭", |page| {
        page.state == PageState::Closed && !page.connected
    })
    .await;
    assert_eq!(
        page.reason.as_deref(),
        Some("串口没有 EOF 的概念，却读到了文件尾")
    );

    instance.shutdown().await;
}

// ---- ping 与未知方法（旧断言） ----

#[tokio::test]
async fn ping_answers_pong_and_gui() {
    let fixture = start().await;
    let client = fixture.client().await;

    let result = call(&client, "ping", serde_json::json!({})).await;

    assert_eq!(result, serde_json::json!({ "pong": true, "gui": true }));

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn an_unknown_method_error_lists_every_method_name() {
    let fixture = start().await;
    let client = fixture.client().await;

    let error = call_err(&client, "nope", serde_json::json!({})).await;

    assert!(error.starts_with("未知方法: 'nope'("), "{error}");
    for method in [
        "pages",
        "send",
        "recv",
        "screen",
        "connect",
        "new_page",
        "close_page",
        "read_at",
        "update_options",
        "clear_counters",
        "disconnect_client",
        "get_settings",
        "set_settings",
        "list_serial_ports",
        "list_addresses",
        "ping",
    ] {
        assert!(error.contains(method), "{error} 里没有 {method}");
    }
    // 报错之后核心照常服务。
    assert!(client.call("ping", serde_json::json!({})).await.ok);

    fixture.instance.shutdown().await;
}

// ---- `connect`：连接开关的全语义（旧版 ipc.py `_connect`） ----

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

/// 板子那一头是不是已经看到挂断（先放掉夹具自己那份从端）。
async fn wait_hung_up(board: &mut PtyPair) {
    board.release_slave();
    let deadline = tokio::time::Instant::now() + WAIT;
    while !board.is_hung_up().unwrap() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "连接断了，板子那一头却一直没看到挂断"
        );
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

#[tokio::test]
async fn connect_toggles_the_connection_open_and_closed() {
    let mut fixture = start().await;
    let client = fixture.client().await;

    // 关：连接断开，板子那一头看到挂断。
    let info = call(
        &client,
        "connect",
        serde_json::json!({ "page": "gui:0", "open": false }),
    )
    .await;
    assert_eq!(info["state"], "closed");
    wait_hung_up(&mut fixture.serial_board).await;

    // 开：页面回到已打开，字节照常两个方向都通。
    let info = call(
        &client,
        "connect",
        serde_json::json!({ "page": "gui:0", "open": true }),
    )
    .await;
    assert_eq!(info["state"], "open");
    fixture.serial_board.write(b"ping").unwrap();
    let recv = dbg_core::wire::RecvParams {
        page: "gui:0".into(),
        max_bytes: 64,
        timeout: 5.0,
        peek: false,
        clean: false,
    };
    assert_eq!(client.recv(recv).await.unwrap().text, "ping");

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn serial_params_read_back_from_the_page_info() {
    let fixture = start().await;
    let client = fixture.client().await;

    // 启动页按 spec 的 115200 8N1 连着：读回如实（票 panel-create-draft/06）。
    // SSH 页不带串口参数。
    let listed = pages(&client).await;
    let [serial, ssh] = listed.as_slice() else {
        panic!("夹具该是串口 + SSH 两页");
    };
    let before = serial.serial_params.as_ref().expect("串口页带参数读回");
    assert_eq!(before.baud, 115_200);
    assert_eq!((before.data_bits, before.stop_bits), (8, 1));
    assert_eq!(
        (before.parity.as_str(), before.flow_control.as_str()),
        ("none", "none")
    );
    assert!(ssh.serial_params.is_none(), "SSH 页不带串口参数");

    // connect 改波特率（同设备）：断旧重连成立（票 04），读回跟着翻新。
    call(
        &client,
        "connect",
        serde_json::json!({
            "page": "gui:0",
            "device": fixture.serial_board.slave_path().to_string_lossy(),
            "baud": 9600,
            "open": true,
        }),
    )
    .await;
    let after = wait_until_page(&client, "波特率读回 9600", |page| {
        page.serial_params
            .as_ref()
            .is_some_and(|params| params.baud == 9600)
    })
    .await;
    assert_eq!(after.state, PageState::Open);

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn connect_switches_devices_disconnecting_the_old_connection_first() {
    let mut fixture = start().await;
    let client = fixture.client().await;
    let second = PtyPair::open().unwrap();

    // 指定新设备：不在枚举列表里就补进去再选，连着先断旧连接。
    let info = call(
        &client,
        "connect",
        serde_json::json!({
            "page": "gui:0",
            "open": true,
            "device": second.slave_path().to_string_lossy(),
        }),
    )
    .await;

    assert_eq!(info["id"], "gui:0", "返回切完之后的页面信息，id 照参数");
    assert_eq!(info["state"], "open");
    assert_eq!(
        info["target"],
        second.slave_path().to_string_lossy().as_ref() as &str
    );
    // 旧设备的连接断了（旧版「换设备先断开旧连接」）。
    wait_hung_up(&mut fixture.serial_board).await;

    // 键入走的是新设备。
    let page_input = dbg_core::wire::SendParams {
        page: "gui:0".into(),
        text: Some("to new board".into()),
        hex: None,
        append_newline: false,
        intent: None,
        timeout: None,
        resume: None,
    };
    call(&client, "send", serde_json::to_value(&page_input).unwrap()).await;
    assert_eq!(second.read(12, WAIT).await.unwrap(), b"to new board");

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn connect_switches_a_terminal_page_between_serial_and_ssh_with_credentials() {
    let fixture = start().await;
    let client = fixture.client().await;

    // 终端页切到 SSH 并填凭据（等同人在界面上选择与输入），打开连上。
    let info = call(
        &client,
        "connect",
        serde_json::json!({
            "page": "gui:0",
            "conn_type": "ssh",
            "host": "127.0.0.1",
            "port": fixture.ssh_board.addr().port(),
            "user": "root",
            "password": "secret",
            "open": true,
        }),
    )
    .await;
    assert_eq!(info["conn_type"], "ssh");
    assert_eq!(info["state"], "open");
    assert_eq!(
        info["target"],
        format!("ssh://root@127.0.0.1:{}", fixture.ssh_board.addr().port())
    );

    // 键入路径在 SSH 那头照样到得了。
    let page_input = dbg_core::wire::SendParams {
        page: "gui:0".into(),
        text: Some("ls".into()),
        hex: None,
        append_newline: false,
        intent: None,
        timeout: None,
        resume: None,
    };
    call(&client, "send", serde_json::to_value(&page_input).unwrap()).await;
    assert_eq!(fixture.ssh_board.received(2).await, b"ls");

    // 切回串口：SSH 那头看到断开，页面连回原来的设备。
    let info = call(
        &client,
        "connect",
        serde_json::json!({ "page": "gui:0", "conn_type": "serial", "open": true }),
    )
    .await;
    assert_eq!(info["conn_type"], "serial");
    assert_eq!(
        info["target"],
        serde_json::json!(fixture.serial_board.slave_path().to_string_lossy().as_ref() as &str)
    );
    fixture.ssh_board.wait_for_disconnect().await;

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn connect_switches_a_send_receive_page_between_the_four_types_breaking_the_old_connection() {
    // 收发页换型（票 25）：`_connect` 的全语义对收发页生效——四种类型都开得出，
    // 换型先断旧连接；页面信息里的标签照 PageInfo 的写法（连字符）。
    let mut board = PtyPair::open().unwrap();
    let instance = start_empty().await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    call(&client, "new_page", serde_json::json!({})).await;

    // TCP Client：对本机监听端口开（异步建立，握手成功才转已打开）。
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let client_port = listener.local_addr().unwrap().port();
    let info = call(
        &client,
        "connect",
        serde_json::json!({
            "page": "gui:0",
            "conn_type": "tcp_client",
            "host": "127.0.0.1",
            "port": client_port,
            "open": true,
        }),
    )
    .await;
    assert_eq!(info["conn_type"], "tcp-client");
    wait_until_page(&client, "TCP Client 连上", |page| {
        page.state == PageState::Open
    })
    .await;
    let (mut accepted, _) = listener.accept().await.unwrap();

    // TCP Server：换型，旧连接先断（accept 到的那头看到 EOF）；监听打开即建立。
    let probe = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let server_port = probe.local_addr().unwrap().port();
    drop(probe);
    let info = call(
        &client,
        "connect",
        serde_json::json!({
            "page": "gui:0",
            "conn_type": "tcp-server",
            "host": "127.0.0.1",
            "port": server_port,
            "open": true,
        }),
    )
    .await;
    assert_eq!(info["conn_type"], "tcp-server");
    assert_eq!(info["state"], "open", "TCP Server 打开即建立");
    use tokio::io::AsyncReadExt;
    let mut eof = Vec::new();
    tokio::time::timeout(WAIT, accepted.read_to_end(&mut eof))
        .await
        .expect("换型后旧的 client 连接该断")
        .unwrap();

    // 本机 client 连入 server 页：客户端列表进页面状态。
    let mut incoming = TcpStream::connect(format!("127.0.0.1:{server_port}"))
        .await
        .unwrap();
    let deadline = tokio::time::Instant::now() + WAIT;
    while pages(&client).await[0].clients.is_empty() {
        assert!(
            tokio::time::Instant::now() < deadline,
            "连入的客户端一直没进页面状态"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    // UDP：换型，server 断掉（连入的 client 看到 EOF），绑定打开即建立。
    let probe = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let udp_port = probe.local_addr().unwrap().port();
    drop(probe);
    let info = call(
        &client,
        "connect",
        serde_json::json!({
            "page": "gui:0",
            "conn_type": "udp",
            "host": "127.0.0.1",
            "port": udp_port,
            "open": true,
        }),
    )
    .await;
    assert_eq!(info["conn_type"], "udp");
    assert_eq!(info["state"], "open");
    let mut eof = Vec::new();
    tokio::time::timeout(WAIT, incoming.read_to_end(&mut eof))
        .await
        .expect("换型后 server 断开，连入的 client 该看到 EOF")
        .unwrap();

    // 串口：换到伪终端板子，字节两个方向都通。
    let info = call(
        &client,
        "connect",
        serde_json::json!({
            "page": "gui:0",
            "conn_type": "serial",
            "device": board.slave_path().to_string_lossy(),
            "open": true,
        }),
    )
    .await;
    assert_eq!(info["conn_type"], "serial");
    assert_eq!(info["state"], "open");
    board.write(b"ping").unwrap();
    let recv = dbg_core::wire::RecvParams {
        page: "gui:0".into(),
        max_bytes: 64,
        timeout: 5.0,
        peek: false,
        clean: false,
    };
    assert_eq!(client.recv(recv).await.unwrap().text, "ping");

    // 关得掉：连接关闭，板子那一头看到挂断。
    let info = call(
        &client,
        "connect",
        serde_json::json!({ "page": "gui:0", "open": false }),
    )
    .await;
    assert_eq!(info["state"], "closed");
    wait_hung_up(&mut board).await;

    instance.shutdown().await;
}

#[tokio::test]
async fn send_on_a_disconnected_terminal_page_reports_it() {
    let fixture = start().await;
    let client = fixture.client().await;

    call(
        &client,
        "connect",
        serde_json::json!({ "page": "gui:0", "open": false }),
    )
    .await;

    let error = call_err(
        &client,
        "send",
        serde_json::json!({ "page": "gui:0", "text": "hi" }),
    )
    .await;
    assert_eq!(error, "终端页未连接");

    fixture.instance.shutdown().await;
}

// ---- UDP 双地址（2026-12 直接指示）：connect 的 host/port 是本机 bind，
// 发送目标走 update_options 的 udp_remote（远程主机栏），send 按它当对端。 ----

#[tokio::test]
async fn udp_binds_local_and_sends_to_remote_peer() {
    // bind 端口先占后腾：拿一个本机可用的口号。
    let probe = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let bind_port = probe.local_addr().unwrap().port();
    drop(probe);
    let instance = start_with(vec![Spec::Udp(NetSpec {
        host: "127.0.0.1".into(),
        port: bind_port,
    })])
    .await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    assert!(client.call("ping", serde_json::json!({})).await.ok);
    // 绑定成功打开即建立。
    assert_eq!(pages(&client).await[0].state, PageState::Open);

    // 远程主机没填：send 报错（旧版「请先填写远程主机」的接口侧等价）。
    let error = call_err(
        &client,
        "send",
        serde_json::json!({ "page": "gui:0", "text": "udp-to-peer" }),
    )
    .await;
    assert_eq!(error, "UDP 发送要先填远程主机（IP:端口）");

    // 格式不对也拦在页面这层（少个端口）。
    set_options(
        &client,
        options("gui:0", serde_json::json!({ "udp_remote": "192.0.2.10" })),
    )
    .await;
    let error = call_err(
        &client,
        "send",
        serde_json::json!({ "page": "gui:0", "text": "udp-to-peer" }),
    )
    .await;
    assert_eq!(error, "远程主机要填成 IP:端口");

    // 填好真发：本机再起一个 UDP 收端，字节到得了，数据报从 bind 口出去。
    let listener = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let remote = format!("127.0.0.1:{}", listener.local_addr().unwrap().port());
    set_options(
        &client,
        options("gui:0", serde_json::json!({ "udp_remote": remote })),
    )
    .await;
    let result = call(
        &client,
        "send",
        serde_json::json!({ "page": "gui:0", "text": "udp-to-peer" }),
    )
    .await;
    assert_eq!(result["sent"], "udp-to-peer".len());
    let mut buf = [0u8; 64];
    let (n, from) = tokio::time::timeout(WAIT, listener.recv_from(&mut buf))
        .await
        .expect("对面的 UDP 该收到数据报")
        .unwrap();
    assert_eq!(&buf[..n], b"udp-to-peer");
    assert_eq!(from.port(), bind_port);

    // TX 行的对端一栏是远程主机（不再像接错时那样显示 bind 地址）。
    let screen = read_screen(&client, "gui:0").await;
    assert!(
        screen.text.contains(&remote),
        "TX 日志该带远程主机对端：{}",
        screen.text
    );

    instance.shutdown().await;
}

// ---- `new_page`：默认种类、按种类依次命名、未知种类报错、指令页拒绝 ----

/// 起一个不带 CLI 启动页的实例：首次启动的默认两页（收发、终端）在，
/// new_page 的命名计数接着它们走。
async fn start_empty() -> dbg_app::Instance {
    start_with(Vec::new()).await
}

#[tokio::test]
async fn new_page_defaults_to_send_receive_and_names_by_kind() {
    let instance = start_empty().await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    // 首次启动的默认两页在（收发、终端），编号被它们占着。
    // 不给种类：旧版按第一个页面种类取默认（收发页）。
    let first = call(&client, "new_page", serde_json::json!({})).await;
    assert_eq!(first["id"], "gui:2");
    assert_eq!(first["title"], "收发 2");
    assert_eq!(first["plugin"], "send_receive");
    assert_eq!(first["connected"], false, "新页面不自动连（旧版 add_page）");
    assert_eq!(
        first["hint"],
        "send/recv/wait_for/screen/log_export 都用这个 gui: id"
    );

    // 按种类补最小编号：收发 3、终端 2、终端 3（旧版 add_page 的命名规则）。
    let second = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "send_receive" }),
    )
    .await;
    assert_eq!(second["title"], "收发 3");
    let terminal = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "terminal" }),
    )
    .await;
    assert_eq!(terminal["title"], "终端 2");
    let terminal2 = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "terminal" }),
    )
    .await;
    assert_eq!(terminal2["title"], "终端 3");

    // pages 里的编号跟着位置走。
    let listed = pages(&client).await;
    assert_eq!(
        listed
            .iter()
            .map(|page| page.id.as_str())
            .collect::<Vec<_>>(),
        ["gui:0", "gui:1", "gui:2", "gui:3", "gui:4", "gui:5"]
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn new_page_takes_the_next_free_number_after_the_startup_pages() {
    let fixture = start().await;
    let client = fixture.client().await;

    // 启动已开了两条终端页（终端 1、终端 2）：再来一条终端页叫终端 3，
    // 收发页还没开过，从「收发 1」起。
    let terminal = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "terminal" }),
    )
    .await;
    assert_eq!(terminal["title"], "终端 3");
    let send_receive = call(&client, "new_page", serde_json::json!({})).await;
    assert_eq!(send_receive["title"], "收发 1");

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn new_page_rejects_unknown_kinds_and_lists_the_choices() {
    let instance = start_empty().await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    let error = call_err(&client, "new_page", serde_json::json!({ "plugin": "foo" })).await;
    assert_eq!(
        error,
        "未知页面种类: 'foo'(可选: ['send_receive', 'terminal'])"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn new_page_rejects_the_instruction_page_explicitly() {
    let instance = start_empty().await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    // 迁移范围不含指令页：明确拒绝，而不是当普通未知页面种类。
    let error = call_err(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "protocol" }),
    )
    .await;
    assert!(error.contains("指令页"), "{error}");

    instance.shutdown().await;
}

// ---- `close_page`：关页断连、余下页面按位置重新编号 ----

#[tokio::test]
async fn close_page_closes_the_connection_and_the_rest_renumber() {
    let fixture = start().await;
    let client = fixture.client().await;
    // 三条页面：gui:0 串口、gui:1 SSH、gui:2 再开一条终端页。
    let extra = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "terminal" }),
    )
    .await;
    assert_eq!(extra["id"], "gui:2");

    // 关掉连接中的 gui:1（SSH 页），不弹确认（旧版 IPC 语义）。
    let result = call(
        &client,
        "close_page",
        serde_json::json!({ "page": "gui:1" }),
    )
    .await;
    assert_eq!(result["closed"], "gui:1");
    assert_eq!(result["title"], "终端 2");
    assert_eq!(result["had_connection"], true);
    assert_eq!(result["remaining"], 2);

    // 板子那一头看到断开：连接随关页收尾。
    fixture.ssh_board.wait_for_disconnect().await;

    // 余下页面按位置重新编号：原 gui:2 的页面现在占 gui:1（旧断言「序号前移」）。
    let listed = pages(&client).await;
    assert_eq!(listed.len(), 2);
    assert_eq!(listed[1].id, "gui:1");
    assert_eq!(listed[1].title, "终端 3");
    // 串口页不受影响。
    assert_eq!(listed[0].id, "gui:0");
    assert_eq!(listed[0].state, PageState::Open);

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn close_page_on_a_missing_page_is_an_error_not_a_crash() {
    let fixture = start().await;
    let client = fixture.client().await;

    // 附录 C 第 13 条的行为修正：旧版这里直接崩，新接口校验页号。
    let error = call_err(
        &client,
        "close_page",
        serde_json::json!({ "page": "gui:9" }),
    )
    .await;
    assert_eq!(error, "页面不存在: gui:9(共 2 个页面)");

    // 报错之后核心照常服务，页面一张不少。
    assert!(client.call("ping", serde_json::json!({})).await.ok);
    assert_eq!(pages(&client).await.len(), 2);

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn new_page_fills_freed_numbers_after_close() {
    let fixture = start().await;
    let client = fixture.client().await;

    // 启动的两条终端页占了 1、2 号。关掉「终端 2」再开终端页：编号补空位，
    // 还是「终端 2」——不是只涨不落的「终端 3」。
    call(
        &client,
        "close_page",
        serde_json::json!({ "page": "gui:1" }),
    )
    .await;
    let refilled = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "terminal" }),
    )
    .await;
    assert_eq!(refilled["id"], "gui:1");
    assert_eq!(refilled["title"], "终端 2", "关掉的编号先补上");

    // 同种类关光再开：编号数回开头，叫回「终端 1」。
    call(
        &client,
        "close_page",
        serde_json::json!({ "page": "gui:0" }),
    )
    .await;
    call(
        &client,
        "close_page",
        serde_json::json!({ "page": "gui:0" }),
    )
    .await;
    let fresh = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "terminal" }),
    )
    .await;
    assert_eq!(fresh["id"], "gui:0");
    assert_eq!(fresh["title"], "终端 1", "编号数回开头，不是接着往下数");

    fixture.instance.shutdown().await;
}

// ---- TCP Server 的客户端列表与断开 ----

/// 起一个只有一条 TCP Server 页的实例，返回实例和它的监听地址。
async fn start_tcp_server_page() -> (dbg_app::Instance, std::net::SocketAddr, LocalClient) {
    // 先找个没人用的端口再还回去（页面的 target 照旧版显示配置的地址）。
    let probe = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = probe.local_addr().unwrap().port();
    drop(probe);
    let instance = start_with(vec![Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port,
    })])
    .await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    let page = wait_until_page(&client, "TCP Server 监听就绪", |page| {
        page.state == PageState::Open
    })
    .await;
    let addr: std::net::SocketAddr = format!("127.0.0.1:{port}").parse().unwrap();
    assert_eq!(page.target, format!("127.0.0.1:{port}"));
    (instance, addr, client)
}

#[tokio::test]
async fn tcp_server_clients_show_up_in_the_page_state_and_can_be_disconnected() {
    use tokio::io::AsyncWriteExt;

    let (instance, addr, client) = start_tcp_server_page().await;

    // 两个客户端连进来：客户端列表变化进页面状态，pages 里看得见。
    let mut first = TcpStream::connect(addr).await.unwrap();
    let second = TcpStream::connect(addr).await.unwrap();
    let deadline = tokio::time::Instant::now() + WAIT;
    let listed = loop {
        let listed = pages(&client).await;
        if listed[0].clients.len() == 2 {
            break listed;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "客户端列表一直没进页面状态：{:?}",
            listed[0].clients
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    };
    let peer = listed[0].clients[0].clone();

    // 断开指定客户端：空串 = 全部（旧版 ipc.py/net.py 的约定）。
    // 断开是异步收尾：回答是断开那一刻的列表，变化从 pages 里看。
    call(
        &client,
        "disconnect_client",
        serde_json::json!({ "page": "gui:0", "peer": peer }),
    )
    .await;
    // 被踢的那头真的断了（写出错），页面上的列表也少了它。
    first.flush().await.unwrap_or(());
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let clients = pages(&client).await[0].clients.clone();
        if clients.len() == 1 {
            break;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "被踢的客户端一直没从页面状态里走：{:?}",
            clients
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        if first.write(b"x").await.is_err() {
            break;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "被踢的客户端一直没看到断开"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    // 空串断全部。
    call(
        &client,
        "disconnect_client",
        serde_json::json!({ "page": "gui:0", "peer": "" }),
    )
    .await;
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        if pages(&client).await[0].clients.is_empty() {
            break;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "客户端列表一直没清空"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    // 断开不存在的对端不出错（回答里是此刻的列表，空的）。
    let result = call(
        &client,
        "disconnect_client",
        serde_json::json!({ "page": "gui:0", "peer": "127.0.0.1:1" }),
    )
    .await;
    assert_eq!(result["clients"].as_array().map(Vec::len), Some(0));

    instance.shutdown().await;
    let _ = second; // second 只是占着一个客户端名额
}

// ---- 字节流订阅定稿：按偏移补字节、界面和 MCP 走同一份订阅 ----

use dbg_core::wire::Frame;
use futures_util::{SinkExt, StreamExt};
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// 照界面的方式连一个 WebSocket 外壳（带令牌；界面的来源是实例自己的地址）。
/// Origin 一并带上：界面外壳的判定就认它（本地接口那类不带 Origin 的外壳，
/// 写按 AI 对待——send 走审批门）。
async fn connect_ws(instance: &dbg_app::Instance) -> Ws {
    let url = format!("ws://{}/ws?token={}", instance.addr(), instance.token());
    // 界面外壳的判定认 Origin（本地接口那类不带 Origin 的外壳，写按 AI
    // 对待——send 走审批门）。标准握手请求造好后再补这个头。
    let mut request = url.into_client_request().expect("WS 握手请求造得出来");
    let origin = format!("http://{}", instance.addr());
    request
        .headers_mut()
        .insert("Origin", origin.parse().expect("Origin 头解析得开"));
    let (ws, _response) = connect_async(request).await.unwrap();
    ws
}

/// 外壳收到的下一帧流帧（文本回答跳过）。
async fn next_stream_frame(ws: &mut Ws) -> Frame {
    loop {
        let message = tokio::time::timeout(WAIT, ws.next())
            .await
            .expect("等流帧超时")
            .expect("外壳断了")
            .unwrap();
        if let WsMessage::Binary(bytes) = message {
            return Frame::decode(bytes).expect("流帧解得开");
        }
    }
}

#[tokio::test]
async fn a_shell_can_refill_missed_bytes_by_offset() {
    let fixture = start().await;
    let early = fixture.client().await;

    // 早来的读者先把旧数据读走，晚来的外壳从这里才开始订阅。
    fixture.ssh_board.write(b"0123456789");
    let recv = dbg_core::wire::RecvParams {
        page: "gui:1".into(),
        max_bytes: 64,
        timeout: 5.0,
        peek: false,
        clean: false,
    };
    assert_eq!(early.recv(recv.clone()).await.unwrap().text, "0123456789");
    let mut late = connect_ws(&fixture.instance).await;
    assert!(
        tokio::time::timeout(Duration::from_millis(300), late.next())
            .await
            .is_err(),
        "晚来的外壳不该收到订阅之前的数据"
    );

    // 新数据照常推（帧里的偏移接在字节流的当前位置上）。
    fixture.ssh_board.write(b"abc");
    let Frame::Stream { offset, data, .. } = next_stream_frame(&mut late).await else {
        panic!("该是流帧");
    };
    assert_eq!((offset, data.as_ref()), (10, &b"abc"[..]));

    // 缺口从这里补：按偏移把订阅之前（或丢了帧）的那段读回来。
    let head = call(
        &late_client(&fixture).await,
        "read_at",
        serde_json::json!({ "page": "gui:1", "offset": 0, "max_bytes": 100 }),
    )
    .await;
    assert_eq!(head["offset"], 0);
    assert_eq!(head["bytes"], 13);
    assert_eq!(head["text"], "0123456789abc");
    assert_eq!(head["hex"], dbg_core::hex::to_hex_display(b"0123456789abc"));

    // 从中间读、越过结尾是空的。
    let mid = call(
        &late_client(&fixture).await,
        "read_at",
        serde_json::json!({ "page": "gui:1", "offset": 11, "max_bytes": 2 }),
    )
    .await;
    assert_eq!(mid["text"], "bc");
    let past = call(
        &late_client(&fixture).await,
        "read_at",
        serde_json::json!({ "page": "gui:1", "offset": 999, "max_bytes": 10 }),
    )
    .await;
    assert_eq!(past["bytes"], 0);

    fixture.instance.shutdown().await;
}

/// 再连一个本地接口客户端（调用方法用）。
async fn late_client(fixture: &Fixture) -> LocalClient {
    LocalClient::connect(fixture.instance.addr(), fixture.instance.token())
        .await
        .unwrap()
}

#[tokio::test]
async fn the_ui_and_the_mcp_service_get_the_same_stream_subscription() {
    let fixture = start().await;
    let mut ui = connect_ws(&fixture.instance).await;
    let mut mcp = connect_ws(&fixture.instance).await;

    fixture.ssh_board.write(b"shared");
    let Frame::Stream {
        offset: uo,
        data: ud,
        ..
    } = next_stream_frame(&mut ui).await
    else {
        panic!("该是流帧");
    };
    let Frame::Stream {
        offset: mo,
        data: md,
        ..
    } = next_stream_frame(&mut mcp).await
    else {
        panic!("该是流帧");
    };
    assert_eq!((uo, ud.as_ref()), (mo, md.as_ref()), "两种外壳吃同一份订阅");

    fixture.instance.shutdown().await;
}

// ---- 终端屏幕在核心里（票 12）：screen 读仿真屏幕，字节流照旧 ----

/// 终端页的屏幕文本和尺寸（`screen` 的回答）。
async fn screen(client: &LocalClient, page: &str) -> (String, String) {
    let result = call(client, "screen", serde_json::json!({ "page": page })).await;
    (
        result["text"].as_str().unwrap_or_default().to_owned(),
        result["size"].as_str().unwrap_or_default().to_owned(),
    )
}

/// 轮询屏幕文本直到条件成立。数据从板子到核心是异步的，条件不成立就是行为坏了。
async fn wait_for_screen(
    client: &LocalClient,
    page: &str,
    what: &str,
    mut predicate: impl FnMut(&str) -> bool,
) -> String {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        let (text, _) = screen(client, page).await;
        if predicate(&text) {
            return text;
        }
        assert!(
            tokio::time::Instant::now() < deadline,
            "屏幕一直没等到：{what}，现在是 {text:?}"
        );
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// 旧 test_gui_ipc 的断言：终端屏幕含提示符（去 ANSI 后）。
#[tokio::test]
async fn the_terminal_screen_shows_the_prompt_with_ansi_stripped_and_reports_its_size() {
    let fixture = start().await;
    let client = fixture.client().await;

    // 板子吐一段带颜色的提示符，仿真屏幕上只剩可读文本。
    let prompt = b"\x1b[32mroot@board:~# \x1b[0m";
    fixture.ssh_board.write(prompt);
    let text = wait_for_screen(&client, "gui:1", "提示符", |text| {
        text.contains("root@board:~#")
    })
    .await;
    assert!(!text.contains('\x1b'), "屏幕文本不该有控制序列：{text:?}");

    // 尺寸照旧版形状：列x行，80x24 起步（pyte 与 SSH 伪终端同款）。
    let (_, size) = screen(&client, "gui:1").await;
    assert_eq!(size, "80x24");

    // 屏幕吃与订阅同一份字节流，但屏幕状态不影响字节流本身：
    // 原始字节（含 ANSI）还在，read_at 补字节照常。
    let head = call(
        &client,
        "read_at",
        serde_json::json!({ "page": "gui:1", "offset": 0, "max_bytes": 100 }),
    )
    .await;
    assert_eq!(head["text"], String::from_utf8_lossy(prompt).into_owned());
    assert_eq!(head["bytes"], prompt.len());

    fixture.instance.shutdown().await;
}

// 终端字符集固定 UTF-8、增量解码：跨片的半个字符不出乱码（旧版
// codecs.getincrementaldecoder 的语义）。
#[tokio::test]
async fn a_utf8_character_split_across_chunks_is_not_mojibake_on_the_screen() {
    let fixture = start().await;
    let client = fixture.client().await;

    // 「你」= E4 BD A0，「好」= E5 A5 BD。半个字符先到，下一片才凑齐。
    fixture.ssh_board.write(b"\xe4\xbd");
    tokio::time::sleep(Duration::from_millis(50)).await;
    fixture.ssh_board.write(b"\xa0\xe5\xa5\xbd");

    let text = wait_for_screen(&client, "gui:1", "跨片的中文", |text| {
        text.contains("你好")
    })
    .await;
    assert!(
        !text.contains('\u{fffd}'),
        "半个字符不该变成替换符：{text:?}"
    );

    // 字节流这边还是原始字节：两个分片按到达顺序原样在流上。
    let head = call(
        &client,
        "read_at",
        serde_json::json!({ "page": "gui:1", "offset": 0, "max_bytes": 100 }),
    )
    .await;
    assert_eq!(head["bytes"], 6);

    fixture.instance.shutdown().await;
}

// ---- 清屏（票 12）：核心屏幕清空，已订阅外壳同步收到 ----

/// 外壳收到的下一帧满足条件的帧（跳过其余的帧）。
async fn next_frame_of(ws: &mut Ws, mut predicate: impl FnMut(&Frame) -> bool) -> Frame {
    loop {
        let message = tokio::time::timeout(WAIT, ws.next())
            .await
            .expect("等帧超时")
            .expect("外壳断了")
            .unwrap();
        if let WsMessage::Binary(bytes) = message {
            let frame = Frame::decode(bytes).expect("帧解得开");
            if predicate(&frame) {
                return frame;
            }
        }
    }
}

/// 清屏：核心屏幕清空，已订阅外壳同步收到清屏帧，人和 AI 看到同一份；
/// 字节流本身不动（原始字节还在，游标照常）。
#[tokio::test]
async fn clear_screen_empties_the_core_screen_and_reaches_the_subscribed_shells() {
    let fixture = start().await;
    let client = fixture.client().await;
    let mut watcher = connect_ws(&fixture.instance).await;

    fixture.ssh_board.write(b"\x1b[32mroot@board:~# \x1b[0m");
    wait_for_screen(&client, "gui:1", "提示符", |text| {
        text.contains("root@board:~#")
    })
    .await;

    let result = call(
        &client,
        "clear_screen",
        serde_json::json!({ "page": "gui:1" }),
    )
    .await;
    assert_eq!(result["cleared"], "gui:1");

    // AI 那半边：核心屏幕真的空了。
    let (text, _) = screen(&client, "gui:1").await;
    assert_eq!(text, "");

    // 人那半边：已订阅外壳同步收到一条清屏帧，页号照流帧的编法（位置 + 1）。
    let frame = next_frame_of(&mut watcher, |frame| matches!(frame, Frame::Clear { .. })).await;
    let Frame::Clear { page } = frame else {
        panic!("该是清屏帧：{frame:?}");
    };
    assert_eq!(page.0, 2);

    // 字节流不受清屏影响：原始字节还在，read_at 补字节照常。
    let head = call(
        &client,
        "read_at",
        serde_json::json!({ "page": "gui:1", "offset": 0, "max_bytes": 100 }),
    )
    .await;
    assert_eq!(head["bytes"], 23);

    fixture.instance.shutdown().await;
}

// ---- 终端行列同步（票 12）：行列写进核心屏幕，SSH 同步远端 pty ----

/// 行列同步：核心屏幕的尺寸真的变了；SSH 连接走 08 的 resize 控制操作，
/// 测试服务器回读 winsize 确认真变了。
#[tokio::test]
async fn set_term_size_resizes_the_core_screen_and_the_remote_pty() {
    use dbg_transport::testutil::WindowChange;

    let fixture = start().await;
    let client = fixture.client().await;
    // 页面翻到已打开：连接建立时的那次行列同步已经发过，之后的同步都是 set_term_size 的。
    wait_until_page(&client, "SSH 页已打开", |page| {
        page.state == PageState::Open
    })
    .await;

    let result = call(
        &client,
        "set_term_size",
        serde_json::json!({ "page": "gui:1", "cols": 120, "rows": 40 }),
    )
    .await;
    assert_eq!(result["cols"], 120);
    assert_eq!(result["rows"], 40);

    // 核心屏幕的尺寸：screen 报新尺寸。
    let (_, size) = screen(&client, "gui:1").await;
    assert_eq!(size, "120x40");

    // 远端伪终端：建立时同步过一次最终行列（80x24，旧版 on_ssh_established 的语义），
    // 这次的 120x40 也真的到了板子那一头。
    let changes = fixture.ssh_board.window_changes(2).await;
    assert_eq!(
        changes,
        vec![
            WindowChange { cols: 80, rows: 24 },
            WindowChange {
                cols: 120,
                rows: 40
            },
        ]
    );

    fixture.instance.shutdown().await;
}

/// 串口没有行列：远端无事可做，核心屏幕的尺寸照变。
#[tokio::test]
async fn set_term_size_on_a_serial_terminal_page_resizes_the_core_screen() {
    let fixture = start().await;
    let client = fixture.client().await;

    call(
        &client,
        "set_term_size",
        serde_json::json!({ "page": "gui:0", "cols": 100, "rows": 30 }),
    )
    .await;
    let (_, size) = screen(&client, "gui:0").await;
    assert_eq!(size, "100x30");

    fixture.instance.shutdown().await;
}

/// 行列必须是正整数；收发页没有终端屏幕，clear_screen/set_term_size 给错报错。
/// 收发页自己的 screen 半边（接收日志尾部）随票 13 落地，另有一条测试。
#[tokio::test]
async fn set_term_size_validates_its_arguments_and_screen_commands_reject_send_receive_pages() {
    let instance = start_with(vec![Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port: 0,
    })])
    .await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    let error = call_err(
        &client,
        "set_term_size",
        serde_json::json!({ "page": "gui:0", "cols": 0, "rows": 24 }),
    )
    .await;
    assert!(error.contains("行列"), "{error}");

    for method in ["clear_screen", "set_term_size"] {
        let error = call_err(
            &client,
            method,
            serde_json::json!({ "page": "gui:0", "cols": 80, "rows": 24 }),
        )
        .await;
        assert!(error.contains("收发页"), "{method}: {error}");
    }

    instance.shutdown().await;
}

// ---- 重连语义（票 12）：同目标重连保留画面，换了目标才清屏重来 ----

/// 旧 test_gui_ipc 的三条历史断言：断开画面保留；重连同串口保留；换串口才清屏重来
/// （旧版 `_reset_terminal` 的触发条件：只在目标变化时清屏）。
#[tokio::test]
async fn reconnecting_keeps_the_screen_until_the_target_changes() {
    let mut fixture = start().await;
    let client = fixture.client().await;
    let mut watcher = connect_ws(&fixture.instance).await;

    // 画点内容：板子吐一段带颜色的提示符。
    let prompt = b"\x1b[32mroot@board:~# \x1b[0m";
    fixture.serial_board.write(prompt).unwrap();
    wait_for_screen(&client, "gui:0", "提示符", |text| {
        text.contains("root@board:~#")
    })
    .await;
    let base = screen(&client, "gui:0").await.0;
    assert!(!base.is_empty());

    // 断开：画面保留（旧断言「终端断开后画面保留」）。
    call(
        &client,
        "connect",
        serde_json::json!({ "page": "gui:0", "open": false }),
    )
    .await;
    wait_hung_up(&mut fixture.serial_board).await;
    assert_eq!(screen(&client, "gui:0").await.0, base);

    // 重连同目标：画面保留（旧断言「终端重连同串口保留历史」）。
    call(
        &client,
        "connect",
        serde_json::json!({ "page": "gui:0", "open": true }),
    )
    .await;
    wait_until_page(&client, "重连回已打开", |page| {
        page.state == PageState::Open
    })
    .await;
    assert_eq!(screen(&client, "gui:0").await.0, base);

    // 换目标：清屏重来（旧断言「换串口重开才清屏重来」）。
    let second = PtyPair::open().unwrap();
    call(
        &client,
        "connect",
        serde_json::json!({
            "page": "gui:0",
            "open": true,
            "device": second.slave_path().to_string_lossy(),
        }),
    )
    .await;
    let (text, _) = screen(&client, "gui:0").await;
    assert_eq!(text, "");

    // 换目标的清屏也通知已订阅外壳（人机共享屏幕：界面照着清）。
    let frame = next_frame_of(&mut watcher, |frame| matches!(frame, Frame::Clear { .. })).await;
    let Frame::Clear { page } = frame else {
        panic!("该是清屏帧：{frame:?}");
    };
    assert_eq!(page.0, 1);

    fixture.instance.shutdown().await;
}

// ---- 收发页的接收路径（票 13）：分片合并、显示日志、自动换行、暂停、计数 ----

use dbg_core::wire::{
    ClearCountersParams, CoreEvent, PageId, RecvParams, ScreenParams, ScreenResult,
    UpdateOptionsParams,
};
use serde_json::json;
use tokio::io::AsyncWriteExt;

/// `recv` 的默认参数：取 4096 字节，最多等 `timeout` 秒。
fn recv_params(page: &str, timeout: f64) -> RecvParams {
    RecvParams {
        page: page.into(),
        max_bytes: 4096,
        timeout,
        peek: false,
        clean: false,
    }
}

/// 收发页的选项更新调用，回答是改完之后的页面信息。
async fn set_options(client: &LocalClient, options: UpdateOptionsParams) -> PageInfo {
    let result = call(
        client,
        "update_options",
        serde_json::to_value(options).unwrap(),
    )
    .await;
    serde_json::from_value(result).unwrap()
}

/// 简写：给 gui:0 发几个选项。
fn options(page: &str, fields: Value) -> UpdateOptionsParams {
    let mut value = serde_json::json!({ "page": page });
    if let (Value::Object(base), Value::Object(extra)) = (&mut value, fields) {
        for (key, field) in extra {
            base.insert(key, field);
        }
    }
    serde_json::from_value(value).unwrap()
}

/// 读一个页面当下的画面（收发页：接收日志尾部）。
async fn read_screen(client: &LocalClient, page: &str) -> ScreenResult {
    let result = call(
        client,
        "screen",
        serde_json::to_value(ScreenParams { page: page.into() }).unwrap(),
    )
    .await;
    serde_json::from_value(result).unwrap()
}

/// 外壳收到的下一条推送事件（页面的显示日志增量）。页面清单事件
/// （[`CoreEvent::PagesChanged`]，票 19 起有）不是日志：跳过，别接错道。
async fn next_event(ws: &mut Ws) -> CoreEvent {
    loop {
        let message = tokio::time::timeout(WAIT, ws.next())
            .await
            .expect("等事件超时")
            .expect("外壳断了")
            .unwrap();
        match message {
            WsMessage::Text(text) => {
                if let Ok(event @ CoreEvent::PageLog { .. }) = serde_json::from_str(&text) {
                    return event;
                }
            }
            WsMessage::Binary(_) => {} // 流帧另有 next_stream_frame 收
            _ => {}
        }
    }
}

/// 一条日志事件的文本。
fn event_text(event: CoreEvent) -> String {
    match event {
        CoreEvent::PageLog { text, .. } => text,
        // 页面清单事件另有人接；这里等的是日志。
        CoreEvent::PagesChanged { .. } => String::new(),
        // AI 输入事件（票 ai-input-visibility/02）也不是日志。
        CoreEvent::AiInput { .. } => String::new(),
        // 「AI 写」开关事件（票 ai-input-visibility/04）也不是日志。
        CoreEvent::AiWriteChanged { .. } => String::new(),
        // 审批门（票 ai-operation-modes/01）的事件不进日志：跳过。
        CoreEvent::ApprovalPending { .. } | CoreEvent::ApprovalResolved { .. } => String::new(),
    }
}

/// 有没有事件在 `within` 这段时间里来。
async fn event_within(ws: &mut Ws, within: Duration) -> Option<CoreEvent> {
    tokio::time::timeout(within, next_event(ws)).await.ok()
}

/// 板子那一头：一条连到收发页的 TCP 连接。
struct Board {
    stream: TcpStream,
}

impl Board {
    async fn connect(addr: std::net::SocketAddr) -> Board {
        let stream = TcpStream::connect(addr).await.unwrap();
        // 关掉 Nagle：1 字节的探路写入不吃 40 毫秒的延迟 ACK（测试要量分片间隔）。
        stream.set_nodelay(true).unwrap();
        Board { stream }
    }

    /// 写给页面，等核心的读游标确认页面读到了再回来（探子是另一个外壳，
    /// 不动测试里那个读者的游标）。
    async fn write(&mut self, probe: &LocalClient, data: &[u8]) {
        self.stream.write_all(data).await.unwrap();
        self.stream.flush().await.unwrap();
        let deadline = tokio::time::Instant::now() + WAIT;
        loop {
            let recv = probe.recv(recv_params("gui:0", 1.0)).await.unwrap();
            if recv.bytes > 0 {
                return;
            }
            assert!(
                tokio::time::Instant::now() < deadline,
                "页面一直没读到板子写的字节：{}",
                String::from_utf8_lossy(data)
            );
        }
    }
}

/// 起一个 TCP Server 收发页，连一个 WebSocket 外壳和一个只当探子用的
/// 本地接口客户端。返回实例、页面的监听地址和两个外壳。
async fn start_sr() -> (
    dbg_app::Instance,
    std::net::SocketAddr,
    LocalClient,
    Ws,
    LocalClient,
) {
    let (instance, addr, client) = start_tcp_server_page().await;
    let ui = connect_ws(&instance).await;
    let probe = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    (instance, addr, client, ui, probe)
}

#[tokio::test]
async fn fragments_within_the_burst_window_merge_into_one_frame() {
    let (instance, addr, _client, mut ui, probe) = start_sr().await;
    set_options(
        &_client,
        options("gui:0", json!({ "log_mode": false, "wrap": false })),
    )
    .await;
    let mut board = Board::connect(addr).await;

    // 两片字节背靠背到达（间隔远小于 50 毫秒窗口）：字节流上各是一帧，
    // 显示日志里并成一帧。
    board.write(&probe, b"hello ").await;
    board.write(&probe, b"world").await;

    let event = next_event(&mut ui).await;
    let (page, seq, text) = match event {
        CoreEvent::PageLog { page, seq, text } => (page, seq, text),
        other => panic!("等的是日志事件，来的是 {other:?}"),
    };
    assert_eq!(page, PageId(1), "页号和流帧同一套（位置 + 1）");
    assert_eq!(seq, 1, "页面的第一条日志从 1 起");
    assert_eq!(text, "hello world\n", "两片并成一帧，一行一个换行");
    assert!(
        event_within(&mut ui, Duration::from_millis(300))
            .await
            .is_none(),
        "合并窗口内的分片不该拆成多条日志"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn bytes_keep_arriving_defer_the_frame_end() {
    let (instance, addr, client, mut ui, probe) = start_sr().await;
    set_options(
        &client,
        options("gui:0", json!({ "log_mode": false, "wrap": false })),
    )
    .await;
    let mut board = Board::connect(addr).await;

    // 每隔 10 毫秒来一片（窗口 50 毫秒，留足余量），一路顺延；停下来之后才落成一条。
    let pieces = ["1", "2", "3", "4", "5", "6", "7", "8"];
    for piece in pieces {
        board.write(&probe, piece.as_bytes()).await;
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    assert_eq!(
        event_text(next_event(&mut ui).await),
        format!("{}\n", pieces.concat()),
        "持续到达的字节并进同一帧，空闲才算帧结束"
    );
    assert!(
        event_within(&mut ui, Duration::from_millis(200))
            .await
            .is_none(),
        "顺延之后只该有一条日志"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn a_new_peer_flushes_the_pending_frame_before_mixing() {
    let (instance, addr, _client, mut ui, _probe) = start_sr().await;

    // 两个对端；日志模式开着（默认），前缀里带对端。
    let mut first = Board::connect(addr).await;
    let mut second = Board::connect(addr).await;
    let first_peer = format!("[{}] ", first.stream.local_addr().unwrap());
    let second_peer = format!("[{}] ", second.stream.local_addr().unwrap());

    // 先确认第一片被页面读到（探子的游标动了），再落第二片：
    // 两片确实撞在同一个合并窗口里，而且顺序是 A 先到。
    first.write(&_probe, b"A1").await;
    second.stream.write_all(b"B1").await.unwrap();

    let line_a = event_text(next_event(&mut ui).await);
    let line_b = event_text(next_event(&mut ui).await);
    assert!(
        line_a.contains("A1") && line_a.contains(&first_peer),
        "{line_a}"
    );
    assert!(
        line_b.contains("B1") && line_b.contains(&second_peer),
        "{line_b}"
    );
    assert!(
        !line_a.contains("B1") && !line_b.contains("A1"),
        "两个对端不许混成一行：{line_a} / {line_b}"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn log_mode_prefixes_every_frame_with_timestamp_direction_and_charset() {
    let (instance, addr, _client, mut ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;
    let peer = board.stream.local_addr().unwrap();

    board.stream.write_all(b"hi").await.unwrap();
    let line = event_text(next_event(&mut ui).await);

    // 形状：[时:分:秒.毫秒] [RX][GBK][对端] 前缀（旧版 _log_prefix 原样，无空格）。
    assert!(line.starts_with('['), "{line}");
    assert!(
        line.contains(&format!("] [RX][GBK][{peer}] hi\n")),
        "日志行长这样：{line}"
    );
    // 时间戳是 HH:MM:SS.mmm：除冒号、点、方括号外全是数字，毫秒三位截断不进位。
    let stamp = &line[1..line.find("] [RX]").unwrap()];
    let digits = stamp.replace([':', '.'], "");
    assert_eq!(stamp.len(), 12, "时:分:秒.毫秒 共 12 个字符：{line}");
    assert!(
        digits.bytes().all(|byte| byte.is_ascii_digit()),
        "时间戳全是数字：{line}"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn log_mode_off_shows_ascii_and_hex_whole_frames() {
    let (instance, addr, client, mut ui, probe) = start_sr().await;
    set_options(
        &client,
        options("gui:0", json!({ "log_mode": false, "wrap": false })),
    )
    .await;
    let mut board = Board::connect(addr).await;

    board.write(&probe, b"hi").await;
    assert_eq!(event_text(next_event(&mut ui).await), "hi\n", "ASCII 原样");

    set_options(&client, options("gui:0", json!({ "hex": true }))).await;
    board.write(&probe, b"hi").await;
    assert_eq!(
        event_text(next_event(&mut ui).await),
        "68 69\n",
        "HEX 整帧一行 DE AD 01 格式"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn silence_past_the_wrap_interval_appends_a_newline_only_outside_log_mode() {
    let (instance, addr, client, mut ui, probe) = start_sr().await;
    set_options(
        &client,
        options(
            "gui:0",
            json!({ "log_mode": false, "wrap": true, "wrap_interval_ms": 10 }),
        ),
    )
    .await;
    let mut board = Board::connect(addr).await;

    // 第一帧：文本先到，静默 10 毫秒后补一个换行。
    board.write(&probe, b"abc").await;
    assert_eq!(event_text(next_event(&mut ui).await), "abc", "不立即换行");
    assert_eq!(
        event_text(next_event(&mut ui).await),
        "\n",
        "静默超间隔补一个换行"
    );

    // 第二帧把换行定时器重新上弦，再来一次。
    board.write(&probe, b"d").await;
    assert_eq!(event_text(next_event(&mut ui).await), "d");
    assert_eq!(event_text(next_event(&mut ui).await), "\n");

    // 日志模式开时换行定时器不作数。
    set_options(&client, options("gui:0", json!({ "log_mode": true }))).await;
    board.write(&probe, b"e").await;
    let line = event_text(next_event(&mut ui).await);
    assert!(line.ends_with("e\n"), "日志模式每帧一整行：{line}");
    assert!(
        event_within(&mut ui, Duration::from_millis(300))
            .await
            .is_none(),
        "日志模式不补超时换行"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn pausing_freezes_display_and_counting_but_not_the_cursor_or_the_stream() {
    let (instance, addr, client, mut ui, probe) = start_sr().await;
    set_options(&client, options("gui:0", json!({ "paused": true }))).await;
    let mut board = Board::connect(addr).await;

    // 暂停期间到点的帧直接丢弃：显示、计数全停；游标和字节流照旧。
    board.stream.write_all(b"X").await.unwrap();
    let stream = next_stream_frame(&mut ui).await;
    let Frame::Stream { data, .. } = stream else {
        panic!("该是流帧");
    };
    assert_eq!(data.as_ref(), b"X", "字节流照常推");
    let recv = client.recv(recv_params("gui:0", 2.0)).await.unwrap();
    assert_eq!(recv.text, "X", "暂停期间 recv 照常读到数据");
    let page = pages(&client).await.into_iter().next().unwrap();
    assert_eq!(page.rx_count, 0, "暂停期间计数停");
    let screen = read_screen(&client, "gui:0").await;
    assert_eq!(
        (screen.size.as_str(), screen.text.as_str()),
        ("rx_tail", ""),
        "显示冻结"
    );
    assert!(
        event_within(&mut ui, Duration::from_millis(300))
            .await
            .is_none(),
        "暂停期间不推日志事件"
    );

    // 取消暂停后恢复。
    set_options(&client, options("gui:0", json!({ "paused": false }))).await;
    board.write(&probe, b"Y").await;
    let line = event_text(next_event(&mut ui).await);
    assert!(line.contains("Y"), "取消暂停后显示恢复：{line}");
    let page = pages(&client).await.into_iter().next().unwrap();
    assert_eq!(page.rx_count, 1, "只有恢复后的字节进了计数");

    instance.shutdown().await;
}

#[tokio::test]
async fn counters_show_up_in_the_page_state_and_clear_counters_zeroes_them() {
    let (instance, addr, client, _ui, probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    board.write(&probe, b"12345").await;
    let page = wait_until_page(&client, "RX 计数", |page| page.rx_count == 5).await;
    assert_eq!((page.rx_count, page.tx_count), (5, 0));

    let page = call(
        &client,
        "clear_counters",
        serde_json::to_value(ClearCountersParams {
            page: "gui:0".into(),
        })
        .unwrap(),
    )
    .await;
    assert_eq!(page["rx_count"], 0);
    assert_eq!(page["tx_count"], 0);
    let page = pages(&client).await.into_iter().next().unwrap();
    assert_eq!((page.rx_count, page.tx_count), (0, 0), "清零进了页面状态");

    // 清零之后接着数。
    board.write(&probe, b"ab").await;
    let page = wait_until_page(&client, "清零后的 RX 计数", |page| page.rx_count == 2).await;
    assert_eq!(page.rx_count, 2);

    instance.shutdown().await;
}

#[tokio::test]
async fn screen_returns_the_last_40_lines_of_the_receive_log() {
    let (instance, addr, client, mut ui, probe) = start_sr().await;

    // 空页面：空文本。
    let screen = read_screen(&client, "gui:0").await;
    assert_eq!(screen.size, "rx_tail");
    assert_eq!(screen.text, "");

    // 一帧 44 行（每行带换行），帧落日志时再补一个：接收日志 45 行，只留尾部 40 行。
    let mut big = String::new();
    for i in 0..44 {
        big.push_str(&format!("line{i}\n"));
    }
    let mut board = Board::connect(addr).await;
    board.write(&probe, big.as_bytes()).await;
    let _ = event_text(next_event(&mut ui).await); // 帧落了日志

    let screen = read_screen(&client, "gui:0").await;
    assert_eq!(screen.size, "rx_tail");
    // 44 行内容加帧尾那个换行（旧版 _append_receive 的补行）：45 行里掐掉最早的
    // 5 行，剩下的 40 行里最后一行是补行带来的空行，行数按内容数是 39。
    assert!(screen.text.starts_with("line5\n"), "{}", screen.text);
    assert!(screen.text.ends_with("line43\n"), "{}", screen.text);
    assert_eq!(screen.text.lines().count(), 39, "{}", screen.text);

    instance.shutdown().await;
}

// ---- recv 的最终语义（票 13）// ---- recv 的最终语义（票 13）：异步等待、每读者增量解码、clean、hex/pending ----

#[tokio::test]
async fn recv_answers_the_moment_data_arrives_within_the_timeout() {
    let (instance, addr, client, _ui, _probe) = start_sr().await;

    // 没数据且 timeout 为 0：马上回答，不扣着（旧版 timeout<=0 不等）。
    let started = tokio::time::Instant::now();
    let recv = client.recv(recv_params("gui:0", 0.0)).await.unwrap();
    assert_eq!(recv.bytes, 0);
    assert!(
        started.elapsed() < Duration::from_millis(500),
        "空等不该挂住"
    );

    // 200 毫秒后才有数据：recv 等到它，数据一到就回来，不等满超时。
    let mut board = Board::connect(addr).await;
    let writer = tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(200)).await;
        board.stream.write_all(b"wake").await.unwrap();
    });
    let started = tokio::time::Instant::now();
    let recv = client.recv(recv_params("gui:0", 5.0)).await.unwrap();
    let waited = started.elapsed();
    writer.await.unwrap();
    assert_eq!(recv.text, "wake", "等到的新数据");
    assert!(
        waited >= Duration::from_millis(180),
        "数据 200 毫秒后才来，不该提前回来：{waited:?}"
    );
    assert!(
        waited <= Duration::from_millis(1200),
        "数据到了就该回答，不该等满超时：{waited:?}"
    );

    // 超时：安静页面等满 300 毫秒，回答是空的。
    let started = tokio::time::Instant::now();
    let recv = client.recv(recv_params("gui:0", 0.3)).await.unwrap();
    assert_eq!(recv.bytes, 0);
    let waited = started.elapsed();
    assert!(
        waited >= Duration::from_millis(280) && waited <= Duration::from_secs(2),
        "该等满超时再答：{waited:?}"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn recv_decodes_incrementally_per_reader_across_calls() {
    let (instance, addr, client, _ui, probe) = start_sr().await;
    set_options(&client, options("gui:0", json!({ "rx_charset": "utf-8" }))).await;
    let mut board = Board::connect(addr).await;

    // 附录 B.6 第一条：写入 board ready 加换行后读，文本正好是它；紧接着再读 0 字节。
    board.write(&probe, b"board ready\n").await;
    let recv = client.recv(recv_params("gui:0", 2.0)).await.unwrap();
    assert_eq!(recv.text, "board ready\n");
    let recv = client.recv(recv_params("gui:0", 0.2)).await.unwrap();
    assert_eq!(recv.bytes, 0, "游标消费完应为空（旧断言）");

    // GBK 半字符跨调用拼起来（附录 C 第 2 条的行为修正）。
    set_options(&client, options("gui:0", json!({ "rx_charset": "gbk" }))).await;
    board.write(&probe, &[0xBA]).await; // 「汉」的前一半
    let recv = client.recv(recv_params("gui:0", 0.5)).await.unwrap();
    assert_eq!((recv.bytes, recv.text.as_str()), (1, ""), "半个字符先不吐");
    board.write(&probe, &[0xBA]).await; // 后一半
    let recv = client.recv(recv_params("gui:0", 0.5)).await.unwrap();
    assert_eq!(recv.text, "汉", "解码状态跨调用连续，两半拼成一字");

    // 每读者一份：我的解码器先攒着半个 0xBA，后连的读者拿同样的 0x41，
    // 解码结果按它自己的状态算。
    board.write(&probe, &[0xBA]).await; // 又半个「汉」，攒在我的解码器里
    let recv = client.recv(recv_params("gui:0", 0.5)).await.unwrap();
    assert_eq!((recv.bytes, recv.text.as_str()), (1, ""));
    let late = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    board.write(&probe, &[0x41]).await; // 0xBA 在 GBK 里是合法首字节
    let mine = client.recv(recv_params("gui:0", 0.5)).await.unwrap();
    let theirs = late.recv(recv_params("gui:0", 0.5)).await.unwrap();
    assert_eq!(mine.text, "篈", "我的解码器记得前半个 0xBA（BA 41 = 篈）");
    assert_eq!(theirs.text, "A", "新读者的解码器是自己的，从干净状态解");

    instance.shutdown().await;
}

#[tokio::test]
async fn recv_clean_uses_a_persistent_scrubber_for_take_and_a_fresh_one_for_peek() {
    let (instance, addr, client, _ui, probe) = start_sr().await;
    set_options(&client, options("gui:0", json!({ "rx_charset": "utf-8" }))).await;
    let mut board = Board::connect(addr).await;

    // 附录 B.6 第二条：只看不取并开清洗，文本含 RED plain、不含 ESC；
    // 之后原样读取仍含 ESC——peek 没动游标，也没动清洗状态。
    board.write(&probe, b"\x1b[31mRED \x1b[0mplain").await;
    let mut clean_peek = recv_params("gui:0", 1.0);
    clean_peek.peek = true;
    clean_peek.clean = true;
    let recv = client.recv(clean_peek.clone()).await.unwrap();
    assert!(recv.text.contains("RED plain"), "{}", recv.text);
    assert!(!recv.text.contains('\x1b'), "{}", recv.text);
    let raw_peek = recv_params("gui:0", 0.2);
    let recv = client.recv(raw_peek).await.unwrap();
    assert!(recv.text.starts_with("\x1b[31m"), "原样读取仍含控制序列");

    // 附录 B.6 第三条：OSC 长串分两次 take+clean，读者级清洗器跨调用连续，
    // 长串不落一个字，CLEAN 完好。
    board.write(&probe, b"\x1b]3008;start=abc").await;
    let mut clean_take = recv_params("gui:0", 1.0);
    clean_take.clean = true;
    let recv = client.recv(clean_take.clone()).await.unwrap();
    assert_eq!(recv.text, "", "长串前半被状态机吞着");
    board.write(&probe, b";cwd=/home\x1b\\CLEAN\n").await;
    let recv = client.recv(clean_take).await.unwrap();
    assert_eq!(recv.text, "CLEAN\n");
    assert!(!recv.text.contains("3008"));
    assert!(!recv.text.contains("cwd="));
    let _ = clean_peek;

    instance.shutdown().await;
}

#[tokio::test]
async fn recv_hex_is_always_the_raw_bytes_and_pending_is_whats_left() {
    let (instance, addr, client, _ui, probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    board.write(&probe, b"abcdef").await;
    let mut small = recv_params("gui:0", 1.0);
    small.max_bytes = 4;
    let recv = client.recv(small).await.unwrap();
    assert_eq!(
        (recv.text.as_str(), recv.hex.as_str(), recv.bytes),
        ("abcd", "61 62 63 64", 4),
        "hex 字段始终是原始字节"
    );
    assert_eq!(recv.pending, 2, "pending 是取完后剩的");
    let recv = client.recv(recv_params("gui:0", 1.0)).await.unwrap();
    assert_eq!((recv.text.as_str(), recv.pending), ("ef", 0));

    instance.shutdown().await;
}

// ---- 字符集、两百万字符裁剪、选项的报错面（票 13） ----

#[tokio::test]
async fn charset_defaults_to_gbk_switches_to_utf8_and_existing_content_stays() {
    let (instance, addr, client, mut ui, probe) = start_sr().await;
    set_options(
        &client,
        options("gui:0", json!({ "log_mode": false, "wrap": false })),
    )
    .await;
    let mut board = Board::connect(addr).await;

    // 默认 GBK：「汉字」的 GBK 编码解出来。
    board.write(&probe, &[0xBA, 0xBA, 0xD7, 0xD6]).await;
    assert_eq!(event_text(next_event(&mut ui).await), "汉字\n");

    // 切到 UTF-8：新字节用新字符集解码；已有内容保持原样。
    let info = set_options(&client, options("gui:0", json!({ "rx_charset": "utf-8" }))).await;
    assert_eq!(info.charset, "utf-8", "回答里的字符集跟着变");
    let page = pages(&client).await.into_iter().next().unwrap();
    assert_eq!(page.charset, "utf-8");
    board.write(&probe, "汉字".as_bytes()).await;
    assert_eq!(event_text(next_event(&mut ui).await), "汉字\n");

    let screen = read_screen(&client, "gui:0").await;
    // 尾部按行取（旧版 splitlines 再 join），行尾的换行不带回来。
    assert_eq!(
        screen.text, "汉字\n汉字",
        "两种字符集的两行都在，谁也没动谁的"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn the_page_decoder_carries_a_half_character_across_frames() {
    let (instance, addr, client, mut ui, probe) = start_sr().await;
    set_options(
        &client,
        options("gui:0", json!({ "log_mode": false, "wrap": false })),
    )
    .await;
    let mut board = Board::connect(addr).await;

    // 「汉」的 GBK 编码是 BA BA：劈成两帧（间隔超过合并窗口），解码器每页面一份，
    // 半字符留在解码器里等下一帧。
    board.write(&probe, &[0xBA]).await;
    tokio::time::sleep(Duration::from_millis(80)).await; // 第一帧落日志
    board.write(&probe, &[0xBA]).await;
    assert_eq!(event_text(next_event(&mut ui).await), "\n", "半字符先不吐");
    assert_eq!(
        event_text(next_event(&mut ui).await),
        "汉\n",
        "后一半到了拼成整字"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn a_serial_send_receive_page_logs_without_a_peer() {
    // 串口没有对端的概念：日志前缀不带 [对端]（旧版 on_rx 的 peer 是空串）。
    let board = PtyPair::open().unwrap();
    let instance = start_with(Vec::new()).await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    call(&client, "new_page", json!({})).await;
    call(
        &client,
        "connect",
        json!({
            "page": "gui:0",
            "device": board.slave_path().to_string_lossy(),
            "open": true,
        }),
    )
    .await;
    let page = wait_until_page(&client, "串口收发页连上", |page| {
        page.state == PageState::Open && page.conn_type == "serial"
    })
    .await;
    assert_eq!(page.plugin, "send_receive");
    let mut ui = connect_ws(&instance).await;

    board.write(b"hi").unwrap();
    let line = event_text(next_event(&mut ui).await);
    assert!(
        line.ends_with("] [RX][GBK]hi\n"),
        "串口日志行长这样：{line}"
    );
    assert!(!line.contains("[127.0.0.1"), "串口不带对端：{line}");

    instance.shutdown().await;
}

#[tokio::test]
async fn options_reject_the_wrong_page_kind_and_unknown_charset_labels() {
    let fixture = start().await;
    let client = fixture.client().await;
    let (sr_instance, sr_addr, sr_client, _ui, _probe) = start_sr().await;

    // 终端页没有这套选项（类型化命令给错就报错）。
    let error = call_err(
        &client,
        "update_options",
        json!({ "page": "gui:0", "paused": true }),
    )
    .await;
    assert!(error.contains("终端页"), "{error}");
    let error = call_err(
        &client,
        "clear_counters",
        serde_json::to_value(ClearCountersParams {
            page: "gui:0".into(),
        })
        .unwrap(),
    )
    .await;
    assert!(error.contains("终端页"), "{error}");

    // 不认识的字符集标签报错，页面状态不动。
    let error = call_err(
        &sr_client,
        "update_options",
        json!({ "page": "gui:0", "rx_charset": "ebcdic" }),
    )
    .await;
    assert!(error.contains("不认识的字符集"), "{error}");
    let page = pages(&sr_client).await.into_iter().next().unwrap();
    assert_eq!(page.charset, "gbk", "切换失败就保持原样");
    let _ = sr_addr;

    sr_instance.shutdown().await;
    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn the_display_log_pushes_two_million_characters_without_repeats_or_gaps() {
    let (instance, addr, client, mut ui, _probe) = start_sr().await;
    // 日志模式关 + 自动换行开（间隔给到上限，测试期间不补换行）：
    // 这样每条事件的文本就是帧内容本身，拼起来逐字节可比。
    set_options(
        &client,
        options(
            "gui:0",
            json!({ "log_mode": false, "wrap": true, "wrap_interval_ms": 3_600_000, "rx_charset": "utf-8" }),
        ),
    )
    .await;
    let mut board = Board::connect(addr).await;

    // 25 万段 × 10 字节 = 250 万字符，超过两百万的上限。整块大写快灌。
    let segments = 250_000;
    let mut expected = String::with_capacity(segments * 10);
    for i in 0..segments {
        expected.push_str(&format!("seg{i:06}\n"));
    }
    let bytes = expected.as_bytes();
    for chunk in bytes.chunks(64 * 1024) {
        board.stream.write_all(chunk).await.unwrap();
    }
    board.stream.flush().await.unwrap();

    // 等页面把字节全收下（按计数看，游标语义不掺和）。
    let page = wait_until_page(&client, "250 万字符收完", |page| {
        page.rx_count == bytes.len() as u64
    })
    .await;
    assert_eq!(page.rx_count, bytes.len() as u64);

    // 收事件直到安静下来：这期间日志一路裁剪，推送不许重复、不许跳字。
    // 安静窗只对「已收满预期量」有效：2.5MB 合并成一条巨型事件时，串行写
    // 各外壳加单线程 runtime 上的交付可能超过 1.5 秒，提前关窗会把在途的
    // 推送误判成「没人推」。
    let mut concat = String::new();
    let mut seqs = Vec::new();
    loop {
        let quiet = if concat.len() >= expected.len() {
            Duration::from_millis(1500)
        } else {
            WAIT
        };
        let Some(CoreEvent::PageLog { seq, text, .. }) = event_within(&mut ui, quiet).await else {
            break;
        };
        seqs.push(seq);
        concat.push_str(&text);
    }
    assert!(
        seqs.iter().enumerate().all(|(i, seq)| i as u64 + 1 == *seq),
        "序号从 1 起连续不缺口：{:?}..{:?}（{} 条）",
        seqs.first(),
        seqs.last(),
        seqs.len()
    );
    assert_eq!(
        concat.len(),
        expected.len(),
        "推送总长不对（多半是收漏了）：推来 {} 字节，写出 {} 字节，共 {} 条事件",
        concat.len(),
        expected.len(),
        seqs.len()
    );
    if concat != expected {
        let mismatch = concat
            .bytes()
            .zip(expected.bytes())
            .position(|(a, b)| a != b);
        panic!("推送不重复不跳字失守：长度相同内容不同，第一个差异在 {mismatch:?}");
    }

    instance.shutdown().await;
}

// ---- 收发页的发送路径（票 14）：填发送框再点发送，人在界面上看得见 ----

impl Board {
    /// 板子那一头收页面发来的字节，收满 `n` 个才回来。
    async fn read(&mut self, n: usize) -> Vec<u8> {
        use tokio::io::AsyncReadExt;
        let mut buf = vec![0u8; n];
        tokio::time::timeout(WAIT, self.stream.read_exact(&mut buf))
            .await
            .expect("等页面发送超时")
            .expect("读页面的发送断了");
        buf
    }
}

#[tokio::test]
async fn send_on_a_send_receive_page_fills_the_box_and_walks_the_interface_send_path() {
    let (instance, addr, client, mut ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    // 旧断言「AI 发送成功」：AT+TEST(7 字节) + \r\n = 9。append_newline 等同勾上
    // 发送框的回车选项，收发页补的是 \r\n（终端页才是 \r）。
    let result = call(
        &client,
        "send",
        json!({ "page": "gui:0", "text": "AT+TEST", "append_newline": true }),
    )
    .await;
    assert_eq!(result["sent"], 9);
    assert_eq!(result["note"], "内容已填入发送框并按界面当前设置发送");
    assert_eq!(board.read(9).await, b"AT+TEST\r\n");

    // 旧断言「TX 日志记录了 AI 的发送」：日志模式（默认开）下发送路径自己回显
    // TX 行，格式与界面一致。
    let line = event_text(next_event(&mut ui).await);
    assert!(
        line.contains("] [TX][GBK]AT+TEST\n"),
        "TX 行格式与界面一致：{line}"
    );

    // sent 是发送前后的计数差：页面状态里看得见。
    let page = pages(&client).await.into_iter().next().unwrap();
    assert_eq!(page.tx_count, 9);

    instance.shutdown().await;
}

#[tokio::test]
async fn text_send_walks_the_interface_escape_parsing() {
    let (instance, addr, client, _ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    // AI 文本走界面同一套转义解析（旧 _send 对文本总把转义勾上）：\n 变成真的换行。
    let result = call(&client, "send", json!({ "page": "gui:0", "text": "A\\nB" })).await;
    assert_eq!(result["sent"], 3);
    assert_eq!(board.read(3).await, b"A\nB");

    // \\xHH 也认（04 的转义向量接进了发送路径）。
    let result = call(
        &client,
        "send",
        json!({ "page": "gui:0", "text": "\\x41BC" }),
    )
    .await;
    assert_eq!(result["sent"], 3);
    assert_eq!(board.read(3).await, b"ABC");

    instance.shutdown().await;
}

#[tokio::test]
async fn hex_send_backfills_the_display_format_into_the_box() {
    let (instance, addr, client, mut ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;
    // 日志模式关：AI 补行的正文就是发送框原文，正好拿来当发送框的观察点。
    set_options(&client, options("gui:0", json!({ "log_mode": false }))).await;

    // `0xaa,0xb 5`、单字符补零都能认（旧版 parse_hex_text 的输入自由度）；
    // 发送框里回填的是显示格式 `AA 0B 05`。
    let result = call(
        &client,
        "send",
        json!({ "page": "gui:0", "hex": "0xaa,0xb 5" }),
    )
    .await;
    assert_eq!(result["sent"], 3);
    assert_eq!(board.read(3).await, [0xAA, 0x0B, 0x05]);
    let line = event_text(next_event(&mut ui).await);
    assert!(
        line.contains("] [TX][GBK]AA 0B 05"),
        "补行正文是回填后的发送框：{line}"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn send_text_is_page_state_readable_back_after_an_ai_send() {
    // 发送框是页面状态（票 25）：AI send 之后 `pages` 和 `update_options` 的回答
    // 都带得回发送框原文，界面绑定它就不再靠 TX 行反推。
    let (instance, _addr, client, _ui, _probe) = start_sr().await;

    // 文本发送：页面状态带着原文。
    call(
        &client,
        "send",
        json!({ "page": "gui:0", "text": "AT+TEST" }),
    )
    .await;
    let page = pages(&client).await.into_iter().next().unwrap();
    assert_eq!(page.send_text, "AT+TEST");

    // hex 发送回填显示格式（M3 的 `hex_send_backfills_the_display_format_into_the_box`
    // 不回归）：读回来的就是回填后的发送框。
    call(
        &client,
        "send",
        json!({ "page": "gui:0", "hex": "0xaa,0xb 5" }),
    )
    .await;
    let page = pages(&client).await.into_iter().next().unwrap();
    assert_eq!(page.send_text, "AA 0B 05");

    // update_options 写发送框也是页面状态；回答本身可取回。
    let info = set_options(&client, options("gui:0", json!({ "send_text": "typed" }))).await;
    assert_eq!(info.send_text, "typed");
    let page = pages(&client).await.into_iter().next().unwrap();
    assert_eq!(page.send_text, "typed");

    instance.shutdown().await;
}

#[tokio::test]
async fn record_and_send_file_state_is_readable_back_through_pages() {
    // 记录与数据源是页面状态（票 26，性质同票 25 的 send_text）：勾上之后
    // `pages` 带回如实——外壳刷新后界面勾选框照它渲染，不再是说谎的「没勾」。
    let (instance, _addr, client, _ui, _probe) = start_sr().await;

    // 没开之前两个开关都是没勾。
    let page = pages(&client).await.into_iter().next().unwrap();
    assert!(!page.recording);
    assert!(!page.send_file);

    // 勾记录（select_path 存路径，record 开）：recording 如实，路径可见。
    let dir = std::env::temp_dir().join(format!("dbg-port-t26-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let record_path = dir.join("record.log");
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": record_path.to_string_lossy() }),
    )
    .await;
    call(
        &client,
        "record",
        json!({ "page": "gui:0", "on": true, "kind": "log" }),
    )
    .await;
    let page = pages(&client).await.into_iter().next().unwrap();
    assert!(page.recording);
    assert_eq!(
        page.selected_path.as_deref(),
        Some(record_path.to_str().unwrap())
    );

    // 挂数据源（路径已在核心）：send_file 如实，记录不受影响。
    set_options(
        &client,
        options("gui:0", json!({ "send_file_source": true })),
    )
    .await;
    let page = pages(&client).await.into_iter().next().unwrap();
    assert!(page.recording);
    assert!(page.send_file);

    // 停记录：recording 回落，数据源不受影响。
    call(&client, "record", json!({ "page": "gui:0", "on": false })).await;
    let page = pages(&client).await.into_iter().next().unwrap();
    assert!(!page.recording);
    assert!(page.send_file);

    // 关数据源：send_file 回落。
    set_options(
        &client,
        options("gui:0", json!({ "send_file_source": false })),
    )
    .await;
    let page = pages(&client).await.into_iter().next().unwrap();
    assert!(!page.send_file);

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn send_with_an_empty_hex_box_still_takes_the_file_data_source() {
    // 空发送框点发送 + 挂着文件数据源：文件字节照发（record 501 的 e2e 暴露
    // 的坑；2026-12-20 默认编码 HEX 后 hex:"" 是发送按钮的常路）。此前空 HEX
    // 在 send 的预填层 parse_hex_text 就报「发送内容为空」，把 do_send 的
    // 文件分支整个短路了；空文本（ASCII 档）没这层报错，所以默认 ASCII
    // 时代没露头。语义口令：文件分支优先，发送框空不空不相干。
    // send 走 Ui 外壳的 WS（照发送按钮的写来源；本地接口客户端的写归 AI、
    // 空内容另有审批门的「内容为空」拒答，不是这条路）。
    let board = PtyPair::open().unwrap();
    let instance = start_empty().await;
    let mut ui = connect_ws(&instance).await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    call(&client, "new_page", serde_json::json!({})).await;
    let info = call(
        &client,
        "connect",
        serde_json::json!({
            "page": "gui:0",
            "conn_type": "serial",
            "device": board.slave_path().to_string_lossy(),
            "open": true,
        }),
    )
    .await;
    assert_eq!(info["state"], "open");
    wait_until_page(&client, "串口连上", |page| {
        page.state == PageState::Open
    })
    .await;

    // 数据源文件（两字节），select_path 存路径、send_file_source 勾上（票 26
    // 的同一条路）。
    let dir = std::env::temp_dir().join(format!("dbg-port-hex-empty-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let payload = dir.join("payload.bin");
    std::fs::write(&payload, [0xDE, 0xAD]).unwrap();
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": payload.to_string_lossy() }),
    )
    .await;
    set_options(
        &client,
        options("gui:0", json!({ "send_file_source": true })),
    )
    .await;
    let page = pages(&client).await.into_iter().next().unwrap();
    assert!(page.send_file);

    // 发送按钮的参数形状：HEX 档空框就是 hex:""（text/hex 二选一）。
    let request = json!({
        "id": 1,
        "method": "send",
        "params": { "page": "gui:0", "text": null, "hex": "", "append_newline": false },
    });
    ui.send(WsMessage::Text(request.to_string().into()))
        .await
        .unwrap();
    let answer: dbg_core::wire::Response = loop {
        let message = tokio::time::timeout(WAIT, ui.next())
            .await
            .expect("等回答超时")
            .expect("外壳断了")
            .unwrap();
        if let WsMessage::Text(text) = message
            && let Ok(answer) = serde_json::from_str(&text)
        {
            break answer;
        }
    };
    assert!(answer.ok, "{:?}", answer.error);
    let result = answer.result.expect("成功的回答带结果");
    assert_eq!(result["sent"], 2);
    assert_eq!(board.read(2, WAIT).await.unwrap(), &[0xDE, 0xAD]);

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn terminal_recording_is_readable_back_through_pages() {
    // 终端页的记录同样带回（票 26）：refresh 后勾选框照 recording 渲染。
    let fixture = start().await;
    let client = fixture.client().await;

    let dir = std::env::temp_dir().join(format!("dbg-port-t26-term-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let record_path = dir.join("term-record.log");
    call(
        &client,
        "select_path",
        json!({ "page": "gui:0", "path": record_path.to_string_lossy() }),
    )
    .await;
    call(
        &client,
        "record",
        json!({ "page": "gui:0", "on": true, "kind": "log" }),
    )
    .await;
    let page = pages(&client).await.into_iter().next().unwrap();
    assert!(page.recording);
    // 终端页没有发送文件数据源。
    assert!(!page.send_file);

    std::fs::remove_dir_all(&dir).ok();
    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn ai_sends_leave_exactly_one_tx_line_whether_log_mode_is_on_or_off() {
    let (instance, addr, client, mut ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    // 日志模式（默认开）：do_send 自己回显 TX 行，不重复补。
    call(&client, "send", json!({ "page": "gui:0", "text": "hi" })).await;
    assert_eq!(board.read(2).await, b"hi");
    assert!(
        event_text(next_event(&mut ui).await).contains("] [TX][GBK]hi\n"),
        "日志模式的回显行"
    );
    assert!(
        event_within(&mut ui, Duration::from_millis(300))
            .await
            .is_none(),
        "日志模式开时不重复补行"
    );

    // 日志模式关：发送路径不回显，send 补一行（旧 _send 的补行规则），
    // AI 的指令必须留在界面日志里供人核对。
    set_options(&client, options("gui:0", json!({ "log_mode": false }))).await;
    call(&client, "send", json!({ "page": "gui:0", "text": "yo" })).await;
    assert_eq!(board.read(2).await, b"yo");
    assert!(
        event_text(next_event(&mut ui).await).contains("] [TX][GBK]yo\n"),
        "日志模式关时补的 TX 行"
    );
    assert!(
        event_within(&mut ui, Duration::from_millis(300))
            .await
            .is_none(),
        "只补一行"
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn checksum_options_append_into_the_send_path() {
    let (instance, addr, client, _ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    // 累加和：`41 42` 出去带 `83`（04 的 SUM8 向量接进发送路径）。
    set_options(
        &client,
        options("gui:0", json!({ "send_checksum": "sum8" })),
    )
    .await;
    let result = call(&client, "send", json!({ "page": "gui:0", "hex": "41 42" })).await;
    assert_eq!(result["sent"], 3, "校验字节也算进实发");
    assert_eq!(board.read(3).await, [0x41, 0x42, 0x83]);

    // CRC16 Modbus，低字节在前（04 的向量）。
    set_options(
        &client,
        options("gui:0", json!({ "send_checksum": "crc16-modbus" })),
    )
    .await;
    call(
        &client,
        "send",
        json!({ "page": "gui:0", "hex": "01 03 00 00 00 02" }),
    )
    .await;
    assert_eq!(
        board.read(8).await,
        [0x01, 0x03, 0x00, 0x00, 0x00, 0x02, 0xC4, 0x0B]
    );

    // 选自定义：勾了校验但不追加。
    set_options(
        &client,
        options("gui:0", json!({ "send_checksum": "custom" })),
    )
    .await;
    call(&client, "send", json!({ "page": "gui:0", "hex": "41 42" })).await;
    assert_eq!(board.read(2).await, [0x41, 0x42]);

    // 关掉校验回到原样。
    set_options(&client, options("gui:0", json!({ "send_checksum": "off" }))).await;
    call(&client, "send", json!({ "page": "gui:0", "hex": "41" })).await;
    assert_eq!(board.read(1).await, [0x41]);

    instance.shutdown().await;
}

// ---- 循环发送（票 14）：按周期真发、没连接被拒、连接断开自停 ----

impl Board {
    /// 窗口时间内一次一次收，直到安静或超时，回来收到几个字节。
    async fn drain(&mut self, window: Duration) -> usize {
        use tokio::io::AsyncReadExt;
        let mut total = 0;
        let deadline = tokio::time::Instant::now() + window;
        loop {
            let left = deadline.saturating_duration_since(tokio::time::Instant::now());
            if left.is_zero() {
                return total;
            }
            let mut buf = [0u8; 2];
            match tokio::time::timeout(left, self.stream.read_exact(&mut buf)).await {
                Ok(Ok(_)) => total += 2,
                _ => return total,
            }
        }
    }
}

#[tokio::test]
async fn loop_send_really_sends_at_the_period_and_stops_cleanly() {
    let (instance, addr, client, _ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    // 填发送框并开循环，周期给最小值 10 毫秒：实测按周期真发。
    set_options(
        &client,
        options(
            "gui:0",
            json!({ "send_text": "hi", "autosend": true, "autosend_interval_ms": 10 }),
        ),
    )
    .await;
    let received = board.drain(Duration::from_millis(200)).await;
    assert!(
        received >= 6,
        "10 毫秒周期 200 毫秒里该有 3 发以上：{received}"
    );

    // 停得干净：关掉之后，顶多在路上还剩一发，随后再无字节。
    set_options(&client, options("gui:0", json!({ "autosend": false }))).await;
    let _leftover = board.drain(Duration::from_millis(200)).await;
    let quiet = board.drain(Duration::from_millis(300)).await;
    assert_eq!(quiet, 0, "停了之后不该再发");

    instance.shutdown().await;
}

#[tokio::test]
async fn the_send_side_options_are_page_state_and_the_loop_sends_by_them() {
    let (instance, addr, client, _ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    // 界面（M4）经命令改选项，不直接改控件：HEX 模式 + 自动回车下，发送框里的
    // "41 42" 按选项解析成字节再补 \r\n（一发 5 字节）。收 25 字节（5 发的量），
    // 起点落在哪一发都行，字节流必须按 5 字节周期重复。
    set_options(
        &client,
        options(
            "gui:0",
            json!({
                "send_text": "41 42", "send_hex": true, "send_newline": true,
                "autosend": true, "autosend_interval_ms": 10,
            }),
        ),
    )
    .await;
    let got = board.read(25).await;
    let want = b"AB\r\n";
    assert!(
        got.iter()
            .enumerate()
            .all(|(i, b)| *b == want[i % want.len()]),
        "HEX 解析 + 回车选项都在路径里：{:02X?}",
        got
    );
    // 停一拍再换选项，别让 10 毫秒的下一发跟断言抢跑。
    set_options(&client, options("gui:0", json!({ "autosend": false }))).await;
    let _leftover = board.drain(Duration::from_millis(200)).await;

    // 换回 ASCII、关掉回车和转义：发送框里的 \n 原样出去，不解析（一发 4 字节）。
    set_options(
        &client,
        options(
            "gui:0",
            json!({
                "send_text": "A\\nB", "send_hex": false,
                "send_newline": false, "send_escape": false,
                "autosend": true, "autosend_interval_ms": 10,
            }),
        ),
    )
    .await;
    let got = board.read(24).await;
    let want = b"A\\nB";
    assert!(
        got.iter()
            .enumerate()
            .all(|(i, b)| *b == want[i % want.len()]),
        "转义关了就原样发：{:02X?}",
        got
    );
    set_options(&client, options("gui:0", json!({ "autosend": false }))).await;

    instance.shutdown().await;
}

#[tokio::test]
async fn an_illegal_loop_interval_falls_back_to_3000_not_the_old_200() {
    let (instance, addr, client, _ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    // 附录 C 第 4 条的行为修正：周期非法回默认 3000（旧版回 200 会狂发）。
    // 回退值是行为：3000 毫秒的第一发在 400 毫秒的观察窗里不该出现。
    set_options(
        &client,
        options(
            "gui:0",
            json!({ "send_text": "hi", "autosend": true, "autosend_interval_ms": 0 }),
        ),
    )
    .await;
    let received = board.drain(Duration::from_millis(400)).await;
    assert_eq!(received, 0, "非法周期回退 3000，观察窗里不该发：{received}");

    set_options(&client, options("gui:0", json!({ "autosend": false }))).await;
    let _ = board.drain(Duration::from_millis(100)).await;

    instance.shutdown().await;
}

#[tokio::test]
async fn loop_send_stops_by_itself_when_the_connection_drops() {
    // 串口收发页对着一块伪终端板子：拔掉板子（连接出错）循环必须自停。
    let board = PtyPair::open().unwrap();
    let instance = start_empty().await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    call(&client, "new_page", json!({})).await;
    call(
        &client,
        "connect",
        json!({
            "page": "gui:0",
            "device": board.slave_path().to_string_lossy(),
            "open": true,
        }),
    )
    .await;
    wait_until_page(&client, "串口收发页连上", |page| {
        page.state == PageState::Open
    })
    .await;

    // 开循环（10 毫秒），确认在发。
    set_options(
        &client,
        options(
            "gui:0",
            json!({ "send_text": "hi", "autosend": true, "autosend_interval_ms": 10 }),
        ),
    )
    .await;
    assert!(board.read(2, WAIT).await.unwrap() == b"hi", "循环在发");

    // 板子整个没了（拔出）：页面回到已关闭，循环自停。
    drop(board);
    wait_until_page(&client, "串口拔出", |page| {
        page.state == PageState::Closed
    })
    .await;

    // 换一块新板子重连：没有重新开循环，就不该再有数据。
    let fresh = PtyPair::open().unwrap();
    call(
        &client,
        "connect",
        json!({
            "page": "gui:0",
            "device": fresh.slave_path().to_string_lossy(),
            "open": true,
        }),
    )
    .await;
    wait_until_page(&client, "重连回已打开", |page| {
        page.state == PageState::Open
    })
    .await;
    let fresh_board = fresh;
    // 300 毫秒里读不到一个字节才对：读到了就是循环没停。
    let quiet = fresh_board.read(1, Duration::from_millis(300)).await;
    assert!(
        quiet.is_err(),
        "连接断开循环自停：重连后不该自己接着发（读到 {:?}）",
        quiet
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn enabling_loop_send_without_a_connection_is_rejected_with_the_reason() {
    let instance = start_empty().await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    call(&client, "new_page", json!({})).await;

    let error = call_err(
        &client,
        "update_options",
        json!({ "page": "gui:0", "autosend": true }),
    )
    .await;
    assert_eq!(error, "请先打开连接再启用循环发送");

    instance.shutdown().await;
}

#[tokio::test]
async fn the_file_source_sends_raw_bytes_and_gates_on_the_path() {
    let (instance, addr, client, mut ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    // 路径未选时开启被拒绝（旧版取消选文件则不勾选，这里接口层返回错误）。
    let error = call_err(
        &client,
        "update_options",
        json!({ "page": "gui:0", "send_file_source": true }),
    )
    .await;
    assert_eq!(error, "请先选择数据源文件");

    // 选一个二进制文件（临时目录），开启文件数据源：send 发文件原始字节，
    // 发送框的 text 参数被盖过（旧 do_send 的文件分支不走发送框）。
    let dir = std::env::temp_dir().join(format!("dbg-port-t14-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("payload.bin");
    std::fs::write(&path, [0xFF, 0x00, b'H']).unwrap();
    set_options(
        &client,
        options("gui:0", json!({ "send_file_path": path.to_string_lossy() })),
    )
    .await;
    set_options(
        &client,
        options("gui:0", json!({ "send_file_source": true })),
    )
    .await;

    let result = call(
        &client,
        "send",
        json!({ "page": "gui:0", "text": "被盖过" }),
    )
    .await;
    assert_eq!(result["sent"], 3);
    assert_eq!(board.read(3).await, [0xFF, 0x00, b'H']);

    // TX 行的正文是文件的 HEX 显示（旧 do_send 对文件源 sent = to_hex_display(data)）。
    let line = event_text(next_event(&mut ui).await);
    assert!(line.contains("] [TX][GBK]FF 00 48\n"), "{line}");

    // 空文件得到提示（旧版状态栏「文件内容为空」，接口这层返回错误）。
    let empty = dir.join("empty.bin");
    std::fs::write(&empty, b"").unwrap();
    set_options(
        &client,
        options(
            "gui:0",
            json!({ "send_file_path": empty.to_string_lossy() }),
        ),
    )
    .await;
    let error = call_err(&client, "send", json!({ "page": "gui:0", "text": "x" })).await;
    assert_eq!(error, "文件内容为空");

    // 取消选择后数据源回到未勾选语义：关掉连路径一起清（旧 on_send_file_toggled(False)），
    // 再开就被拒。
    set_options(
        &client,
        options("gui:0", json!({ "send_file_source": false })),
    )
    .await;
    let error = call_err(
        &client,
        "update_options",
        json!({ "page": "gui:0", "send_file_source": true }),
    )
    .await;
    assert_eq!(error, "请先选择数据源文件");

    // 数据源关了之后 send 回到发送框语义。
    let result = call(&client, "send", json!({ "page": "gui:0", "text": "back" })).await;
    assert_eq!(result["sent"], 4);
    assert_eq!(board.read(4).await, b"back");

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn cancelling_the_file_choice_unchecks_the_file_source() {
    let (instance, addr, client, _ui, _probe) = start_sr().await;
    let mut board = Board::connect(addr).await;

    let dir = std::env::temp_dir().join(format!("dbg-port-t14-cancel-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("payload.bin");
    std::fs::write(&path, [0xAA, 0xBB]).unwrap();
    set_options(
        &client,
        options(
            "gui:0",
            json!({ "send_file_path": path.to_string_lossy(), "send_file_source": true }),
        ),
    )
    .await;
    let result = call(&client, "send", json!({ "page": "gui:0", "text": "x" })).await;
    assert_eq!(result["sent"], 2);
    assert_eq!(board.read(2).await, [0xAA, 0xBB]);

    // 界面上取消选文件（路径给空串）：勾跟着弹回、路径清掉，再开就要求重选。
    set_options(&client, options("gui:0", json!({ "send_file_path": "" }))).await;
    let error = call_err(
        &client,
        "update_options",
        json!({ "page": "gui:0", "send_file_source": true }),
    )
    .await;
    assert_eq!(error, "请先选择数据源文件");

    // 数据源已回到未勾选：send 又走发送框。
    let result = call(&client, "send", json!({ "page": "gui:0", "text": "back" })).await;
    assert_eq!(result["sent"], 4);
    assert_eq!(board.read(4).await, b"back");

    std::fs::remove_dir_all(&dir).ok();
    instance.shutdown().await;
}

#[tokio::test]
async fn send_on_a_disconnected_send_receive_page_reports_it() {
    let instance = start_empty().await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();
    call(&client, "new_page", json!({})).await;

    let error = call_err(&client, "send", json!({ "page": "gui:0", "text": "hi" })).await;
    assert_eq!(error, "收发页未连接");

    instance.shutdown().await;
}

#[tokio::test]
async fn send_counts_nothing_when_a_tcp_server_page_has_no_clients() {
    // 旧版 net.write 没有收件人时返回 0：数据不吃掉、不记账、也不回显 TX 行。
    let (instance, _addr, client, mut ui, _probe) = start_sr().await;

    let result = call(&client, "send", json!({ "page": "gui:0", "text": "hi" })).await;
    assert_eq!(result["sent"], 0);
    let page = pages(&client).await.into_iter().next().unwrap();
    assert_eq!(page.tx_count, 0);
    assert!(
        event_within(&mut ui, Duration::from_millis(300))
            .await
            .is_none(),
        "没发出去就不留 TX 行"
    );

    instance.shutdown().await;
}
