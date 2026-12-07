//! 页面会话（票 11）：页面种类、三态、连接开关、新建与关闭页面、补字节、断开客户端。
//!
//! 接缝 1：进程内起一个实例，用本地接口客户端去打。板子那一头用接缝 4 的假板子
//! 充当：伪终端对、进程内 SSH 测试服务器、本机回环端口。

use std::time::Duration;

use dbg_app::client::LocalClient;
use dbg_app::{Options, serve, testutil::instance_dir};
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
    serve(Options {
        listen: "127.0.0.1:0".parse().unwrap(),
        instance_dir: Some(instance_dir("page-session")),
        ui: Default::default(),
        pages,
    })
    .await
    .unwrap()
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
    // 串口终端页：id 按位置编，标题按种类依次命名（旧版 add_page）。
    assert_eq!(serial.id, "gui:0");
    assert_eq!(serial.title, "终端");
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
    assert_eq!(page.title, "收发");
    assert_eq!(page.plugin, "send_receive");
    assert_eq!(page.conn_type, "tcp-server");
    assert!(page.target.starts_with("127.0.0.1:"), "{}", page.target);
    // 收发页的实体在票 13/14 落：现在只会回答 recv，send 给它就是错的。
    assert_eq!(page.supported, ["recv"]);
    assert_eq!(page.state, PageState::Open);
    assert_eq!(page.clients, Vec::<String>::new());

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
        "connect",
        "new_page",
        "close_page",
        "read_at",
        "disconnect_client",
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

// ---- `new_page`：默认种类、按种类依次命名、未知种类报错、指令页拒绝 ----

/// 起一个没有页面的实例，new_page 的命名从零数起。
async fn start_empty() -> dbg_app::Instance {
    start_with(Vec::new()).await
}

#[tokio::test]
async fn new_page_defaults_to_send_receive_and_names_by_kind() {
    let instance = start_empty().await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    // 不给种类：旧版取第一个插件（收发页）。
    let first = call(&client, "new_page", serde_json::json!({})).await;
    assert_eq!(first["id"], "gui:0");
    assert_eq!(first["title"], "收发");
    assert_eq!(first["plugin"], "send_receive");
    assert_eq!(first["connected"], false, "新页面不自动连（旧版 add_page）");
    assert_eq!(
        first["hint"],
        "send/recv/wait_for/screen/log_export 都用这个 gui: id"
    );

    // 按种类依次命名：收发 2、终端、终端 2（旧版 add_page 的计数器）。
    let second = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "send_receive" }),
    )
    .await;
    assert_eq!(second["title"], "收发 2");
    let terminal = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "terminal" }),
    )
    .await;
    assert_eq!(terminal["title"], "终端");
    let terminal2 = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "terminal" }),
    )
    .await;
    assert_eq!(terminal2["title"], "终端 2");

    // pages 里的编号跟着位置走。
    let listed = pages(&client).await;
    assert_eq!(
        listed
            .iter()
            .map(|page| page.id.as_str())
            .collect::<Vec<_>>(),
        ["gui:0", "gui:1", "gui:2", "gui:3"]
    );

    instance.shutdown().await;
}

#[tokio::test]
async fn new_page_continues_the_kind_counters_from_startup_pages() {
    let fixture = start().await;
    let client = fixture.client().await;

    // 启动已开了两条终端页：再来一条终端页叫终端 3，收发页从「收发」起。
    let terminal = call(
        &client,
        "new_page",
        serde_json::json!({ "plugin": "terminal" }),
    )
    .await;
    assert_eq!(terminal["title"], "终端 3");
    let send_receive = call(&client, "new_page", serde_json::json!({})).await;
    assert_eq!(send_receive["title"], "收发");

    fixture.instance.shutdown().await;
}

#[tokio::test]
async fn new_page_rejects_unknown_kinds_and_lists_the_choices() {
    let instance = start_empty().await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    let error = call_err(&client, "new_page", serde_json::json!({ "plugin": "foo" })).await;
    assert_eq!(error, "未知插件: 'foo'(可选: ['send_receive', 'terminal'])");

    instance.shutdown().await;
}

#[tokio::test]
async fn new_page_rejects_the_instruction_page_explicitly() {
    let instance = start_empty().await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    // 迁移范围不含指令页：明确拒绝，而不是当普通未知插件。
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
use futures_util::StreamExt;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream, connect_async};

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// 照界面的方式连一个 WebSocket 外壳（带令牌；界面的来源是实例自己的地址）。
async fn connect_ws(instance: &dbg_app::Instance) -> Ws {
    let url = format!("ws://{}/ws?token={}", instance.addr(), instance.token());
    let (ws, _response) = connect_async(url).await.unwrap();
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

/// 行列必须是正整数；收发页没有终端屏幕，屏幕命令给错报错。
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

    for method in ["screen", "clear_screen", "set_term_size"] {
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

#[tokio::test]
async fn send_on_a_send_receive_page_is_an_error_not_silently_ignored() {
    // 网络连接归收发页（旧版只有收发页有网络模式）。
    let instance = start_with(vec![Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port: 0,
    })])
    .await;
    let client = LocalClient::connect(instance.addr(), instance.token())
        .await
        .unwrap();

    // 命令路由按种类分发：收发页的发送路径在票 14 落，给错命令报错而不是静默忽略。
    let error = call_err(
        &client,
        "send",
        serde_json::json!({ "page": "gui:0", "text": "hi" }),
    )
    .await;
    assert!(error.contains("收发页"), "{error}");

    instance.shutdown().await;
}
