//! UDP / TCP Server / TCP Client 的回环（接缝 4）。板子那一头由本机回环套接字充当：
//! tokio 的 TcpListener / TcpStream / UdpSocket 直接当对端，不依赖外面的板子。

use dbg_transport::testutil::{WAIT, read_exact};
use dbg_transport::{Event, NetSpec, Peer, Spec, open};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

/// 探一个空闲端口再让给业务。旧测试的 probe 做法：先 listen 再关掉，绑定和打开
/// 之间有个小窗口，测试机上只有我们自己在抢端口。
fn free_udp_port() -> u16 {
    std::net::UdpSocket::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

fn free_tcp_port() -> u16 {
    std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
}

/// 从事件流里收满 `len` 字节，分片按到达顺序拼起来。每个分片的对端都得等于
/// `want_peer`：TCP Server 和 UDP 的分片带对端，其余的不带。
async fn collect(
    connection: &mut dbg_transport::Connection,
    len: usize,
    want_peer: Option<&Peer>,
) -> Vec<u8> {
    let mut out = Vec::new();
    while out.len() < len {
        match tokio::time::timeout(WAIT, connection.event())
            .await
            .expect("等事件超时")
        {
            Some(Event::Data { data, peer }) => {
                assert_eq!(
                    peer.as_ref(),
                    want_peer,
                    "分片的对端不对：要 {want_peer:?}，来了 {peer:?}"
                );
                out.extend_from_slice(&data);
            }
            Some(Event::Error { reason }) => panic!("不该出错：{reason}"),
            Some(_) => {}
            None => panic!("连接关死了，还差 {} 字节", len - out.len()),
        }
    }
    out
}

#[tokio::test]
async fn a_udp_datagram_arrives_with_its_sender_and_a_reply_reaches_the_target() {
    let board = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let board_addr = board.local_addr().unwrap();
    let port = free_udp_port();
    let mut connection = open(Spec::Udp(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();

    // 板子发来的每条数据报带 sender 对端原样到达。UDP 打开返回即已建立，
    // 没有「已建立」事件：这里收到的第一件事就是数据。
    board
        .send_to(b"ping".as_slice(), ("127.0.0.1", port))
        .await
        .unwrap();

    assert_eq!(
        collect(&mut connection, 4, Some(&Peer::from(board_addr))).await,
        b"ping"
    );

    // 回一条：往 "ip:port" 发的数据报原样到达板子。
    connection
        .send(b"pong", Some(&Peer::from(board_addr)))
        .await
        .unwrap();
    let mut reply = vec![0u8; 4];
    let (n, from) = tokio::time::timeout(WAIT, board.recv_from(&mut reply))
        .await
        .expect("等回音超时")
        .unwrap();
    assert_eq!(&reply[..n], b"pong");
    // 连接绑在自由端口上，回音从那儿来。
    assert_eq!(from.port(), port);
}

#[tokio::test]
async fn sending_to_an_invalid_target_is_not_a_success() {
    let board = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let board_addr = board.local_addr().unwrap();
    let mut connection = open(Spec::Udp(NetSpec {
        host: "127.0.0.1".into(),
        port: free_udp_port(),
    }))
    .await
    .unwrap();

    // 目标非法 = 没发出去，不算发送成功（旧版返回 0 的语义）；不带目标也发不出去。
    // 连接还活着：这儿不该有错误事件收尾。
    for target in ["没有冒号", "127.0.0.1:not-a-port", ":53", "300.1.2.3:53"] {
        assert!(
            connection
                .send(b"lost", Some(&Peer::new(target)))
                .await
                .is_err(),
            "往 {target} 发居然算发送成功"
        );
    }
    assert!(connection.send(b"lost", None).await.is_err());

    // 数据也没被吃掉悄悄排着：之后往合法目标发的照常到达，前面那些不会冒出来。
    connection
        .send(b"fresh", Some(&Peer::from(board_addr)))
        .await
        .unwrap();
    let mut got = vec![0u8; 5];
    tokio::time::timeout(WAIT, board.recv_from(&mut got))
        .await
        .expect("等数据超时")
        .unwrap();
    assert_eq!(got, b"fresh");
}

#[tokio::test]
async fn a_bind_failure_is_reported_synchronously_at_open() {
    let held = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let port = held.local_addr().unwrap().port();

    // 端口被占着：绑定失败在打开时就同步报错，错误信息可读（旧版 errorString，
    // 兜底「绑定失败」的语义）。
    let error = match open(Spec::Udp(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    {
        Err(error) => error,
        Ok(_) => panic!("端口被占着，绑定居然成功了"),
    };
    let message = error.to_string();
    assert!(
        message.starts_with("绑定失败：") && message.len() > "绑定失败：".len(),
        "错误信息不可读：{message}"
    );
}

// ---------- TCP Server ----------
//
// 板子那一头是直接连上来的原始套接字：server 等的就是别人 connect 进来。

/// 板子那一头：连上 server 的一个原始套接字。
async fn board(port: u16) -> TcpStream {
    TcpStream::connect(("127.0.0.1", port)).await.unwrap()
}

/// 收下一个客户端列表变化。列表是全量的存活客户端 "ip:port"
/// （照旧版 clients_changed(list)）。
async fn next_clients(connection: &mut dbg_transport::Connection) -> Vec<Peer> {
    match tokio::time::timeout(WAIT, connection.event())
        .await
        .expect("等列表变化超时")
    {
        Some(Event::ClientsChanged { clients }) => clients,
        other => panic!("该是客户端列表变化，却来了 {other:?}"),
    }
}

/// 从套接字那头读到文件尾：`n == 0` 是干净的关闭。
async fn read_to_eof(stream: &mut TcpStream) {
    let mut buf = [0u8; 1];
    let n = tokio::time::timeout(WAIT, stream.read(&mut buf))
        .await
        .expect("等关闭超时")
        .unwrap();
    assert_eq!(n, 0, "该是干净的文件尾，却读到了 {} 字节", n);
}

#[tokio::test]
async fn a_client_connecting_to_the_server_exchanges_bytes_and_peers_are_labeled_right() {
    let port = free_tcp_port();
    // host 填空串：监听全部地址（旧版 AnyIPv4），客户端照样从 127.0.0.1 连进来。
    let mut server = open(Spec::TcpServer(NetSpec {
        host: "".into(),
        port,
    }))
    .await
    .unwrap();
    let mut board_side = board(port).await;

    // 连上：列表变化一次，带客户端的 "ip:port"。server 打开返回即已建立，
    // 不会有「已建立」事件，第一件事就是这个列表。
    let clients = next_clients(&mut server).await;
    assert_eq!(clients.len(), 1);
    let peer = clients[0].clone();
    assert!(
        peer.as_str().starts_with("127.0.0.1:"),
        "对端得是 ip:port，现在这个是 {peer}"
    );

    // 板子 → server：server 侧每个分片带客户端的 "ip:port"。
    board_side.write_all(b"PING").await.unwrap();
    assert_eq!(collect(&mut server, 4, Some(&peer)).await, b"PING");

    // server → 板子（发全部）：字节原样到达。
    server.send(b"PONG", None).await.unwrap();
    assert_eq!(read_exact(&mut board_side, 4).await, b"PONG");
}

#[tokio::test]
async fn the_client_list_tracks_living_clients_and_disconnects_update_it() {
    let port = free_tcp_port();
    let mut server = open(Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();

    let mut board_a = board(port).await;
    let clients = next_clients(&mut server).await;
    assert_eq!(clients.len(), 1);
    let peer_a = clients[0].clone();

    let board_b = board(port).await;
    let clients = next_clients(&mut server).await;
    // 列表按连接的先后排（旧版 dict 的插入序），第二个是另一个 "ip:port"。
    assert_eq!(clients.len(), 2);
    assert_eq!(clients[0], peer_a);
    assert_ne!(clients[1], peer_a);
    assert!(clients[1].as_str().starts_with("127.0.0.1:"));

    // 板子那头走了：server 只更新列表，不算连接的错误（不出现错误事件）。
    drop(board_b);
    let clients = next_clients(&mut server).await;
    assert_eq!(clients, vec![peer_a.clone()]);

    // 踢掉指定的客户端：列表清空，被踢的那头读到干净的文件尾。
    server.disconnect_client(Some(&peer_a));
    assert_eq!(next_clients(&mut server).await, Vec::<Peer>::new());
    read_to_eof(&mut board_a).await;

    // 断不存在的对端：不出错也不出事件，事件流就这么闲着。
    server.disconnect_client(Some(&Peer::new("127.0.0.1:1")));
    let idle = tokio::time::timeout(std::time::Duration::from_millis(300), server.event()).await;
    assert!(idle.is_err(), "断不存在的对端不该有事件，却来了 {idle:?}");
}

#[tokio::test]
async fn disconnecting_everyone_reports_one_change_and_kicks_all_boards() {
    let port = free_tcp_port();
    let mut server = open(Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();
    let mut board_a = board(port).await;
    let mut board_b = board(port).await;
    let _ = next_clients(&mut server).await;
    let _ = next_clients(&mut server).await;

    // 空串 = 全部（旧版 disconnect_client("")）：一次变化，两头都断。
    server.disconnect_client(None);
    assert_eq!(next_clients(&mut server).await, Vec::<Peer>::new());
    read_to_eof(&mut board_a).await;
    read_to_eof(&mut board_b).await;
}

#[tokio::test]
async fn writes_go_to_the_named_client_only_or_to_everyone_and_nowhere_is_not_a_success() {
    let port = free_tcp_port();
    let mut server = open(Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();
    let mut board_a = board(port).await;
    let mut board_b = board(port).await;
    let clients = next_clients(&mut server).await;
    let peer_a = clients[0].clone();
    let _ = next_clients(&mut server).await;

    // 发指定客户端：只有它收到。
    server.send(b"to-a", Some(&peer_a)).await.unwrap();
    assert_eq!(read_exact(&mut board_a, 4).await, b"to-a");

    // 发全部：都收到。board_b 收到的第一段就是它——「to-a」没漏给它。
    server.send(b"all", None).await.unwrap();
    assert_eq!(read_exact(&mut board_a, 3).await, b"all");
    assert_eq!(read_exact(&mut board_b, 3).await, b"all");

    // 没有客户端：不吃掉数据也不算发送成功（旧版返回 0 的语义）。
    server.disconnect_client(None);
    let _ = next_clients(&mut server).await;
    assert!(server.send(b"lost", None).await.is_err());

    // 数据没被吃掉悄悄排着：新客户端连上来只收得到新发的。
    let mut board_c = board(port).await;
    let _ = next_clients(&mut server).await;
    server.send(b"new", None).await.unwrap();
    assert_eq!(read_exact(&mut board_c, 3).await, b"new");
}

#[tokio::test]
async fn a_listen_failure_is_reported_synchronously_at_open() {
    let held = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let port = held.local_addr().unwrap().port();

    // 端口被占着：监听失败在打开时就同步报错，错误信息可读（旧版 errorString，
    // 兜底「监听失败」的语义）。
    let error = match open(Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    {
        Err(error) => error,
        Ok(_) => panic!("端口被占着，监听居然成功了"),
    };
    let message = error.to_string();
    assert!(
        message.starts_with("监听失败：") && message.len() > "监听失败：".len(),
        "错误信息不可读：{message}"
    );
}

#[tokio::test]
async fn closing_the_server_disconnects_every_client_and_reports_nothing_more() {
    let port = free_tcp_port();
    let mut server = open(Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();
    let mut board_a = board(port).await;
    let mut board_b = board(port).await;
    let _ = next_clients(&mut server).await;
    let _ = next_clients(&mut server).await;

    server.close().await;

    // 主动关闭之后的错误不算错（旧版 _stopping）：事件流就此收尾，写不出去。
    assert_eq!(server.event().await, None);
    assert!(server.send(b"late", None).await.is_err());
    read_to_eof(&mut board_a).await;
    read_to_eof(&mut board_b).await;
}

// ---------- TCP Client ----------
//
// 板子那一头是一个真的监听套接字。不去 accept 也握得上手（内核 backlog 兜着），
// 所以「握手成功」和「板子收发」可以分开验。

/// 「已建立」是 TCP Client 握手成功的唯一信号。
async fn expect_established(connection: &mut dbg_transport::Connection) {
    match tokio::time::timeout(WAIT, connection.event())
        .await
        .expect("等已建立超时")
    {
        Some(Event::Established) => {}
        other => panic!("该是已建立，却来了 {other:?}"),
    }
}

#[tokio::test]
async fn a_tcp_client_returns_at_once_and_establishes_when_the_handshake_completes() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();

    // 打开立即返回：握手还在后头跑，open 照样成功（唯一的异步建立）。
    let mut client = open(Spec::TcpClient(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();

    // 握手没完成之前写不出去（旧版此时 write 返回 0）。
    assert!(client.send(b"early", None).await.is_err());

    // 握手成功出「已建立」，这是第一件事。
    expect_established(&mut client).await;

    // 之后写的到得了板子那头。
    client.send(b"late", None).await.unwrap();
    let (mut board_side, _) = tokio::time::timeout(WAIT, listener.accept())
        .await
        .expect("等板子接客超时")
        .unwrap();
    assert_eq!(read_exact(&mut board_side, 4).await, b"late");
}

#[tokio::test]
async fn connecting_to_a_dead_port_ends_in_an_error_without_hanging() {
    // 旧测试连 127.0.0.1:1 制造失败的做法。
    let mut client = open(Spec::TcpClient(NetSpec {
        host: "127.0.0.1".into(),
        port: 1,
    }))
    .await
    .unwrap();

    // 打开照样成功，失败从事件流里出去：带原因的错误事件，事件流以它收尾。
    match tokio::time::timeout(WAIT, client.event())
        .await
        .expect("等错误事件超时")
    {
        Some(Event::Error { reason }) => assert!(!reason.is_empty(), "错误信息不可读"),
        other => panic!("该是错误事件，却来了 {other:?}"),
    }

    // 连不上就收场，不挂死：主动关掉之后不再有事件，也写不出去。
    client.close().await;
    assert_eq!(client.event().await, None);
    assert!(client.send(b"late", None).await.is_err());
}

#[tokio::test]
async fn the_remote_closing_the_connection_is_a_fatal_error_with_the_old_message() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let mut client = open(Spec::TcpClient(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();
    expect_established(&mut client).await;
    let (board_side, _) = listener.accept().await.unwrap();

    // 板子那头整个没了：远端关闭是 client 模式的致命错误
    // （旧版 _on_client_disconnected 的原话）。
    drop(board_side);

    match tokio::time::timeout(WAIT, client.event())
        .await
        .expect("等错误事件超时")
    {
        Some(Event::Error { reason }) => assert_eq!(reason, "远程主机关闭了连接"),
        other => panic!("该是错误事件，却来了 {other:?}"),
    }
}

/// 旧测试的 TCP 回环照搬：两条独立的连接，一条 TCP Server 一条 TCP Client 互发，
/// 验证两条互不串话。
#[tokio::test]
async fn a_tcp_client_and_a_tcp_server_exchange_bytes_both_ways_without_cross_talk() {
    let port = free_tcp_port();
    let mut server = open(Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();
    let mut client = open(Spec::TcpClient(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();

    expect_established(&mut client).await;
    let peer = next_clients(&mut server).await.remove(0);

    // Client → Server：server 侧分片带客户端的 "ip:port"，client 侧发出去就算了。
    client.send(b"PING", None).await.unwrap();
    assert_eq!(collect(&mut server, 4, Some(&peer)).await, b"PING");

    // Server → Client（发全部）：client 侧分片不带对端。字节原样，没有回音。
    server.send(b"PONG", None).await.unwrap();
    assert_eq!(collect(&mut client, 4, None).await, b"PONG");
}

/// 旧测试的「关闭并断开」：UDP 关掉之后句柄不可再写、事件流收尾，端口放掉了。
#[tokio::test]
async fn closing_a_udp_connection_closes_the_socket_and_shuts_the_handle_up() {
    let board = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let board_addr = board.local_addr().unwrap();
    let port = free_udp_port();
    let mut connection = open(Spec::Udp(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();

    connection.close().await;

    // 主动关闭之后的错误不算错：句柄写不出去，事件流就此收尾。
    assert!(
        connection
            .send(b"late", Some(&Peer::from(board_addr)))
            .await
            .is_err()
    );
    assert_eq!(connection.event().await, None);

    // 端口真的放掉了：同一个端口随手就能再绑上。
    let rebound = tokio::net::UdpSocket::bind(("127.0.0.1", port))
        .await
        .unwrap();
    assert_eq!(rebound.local_addr().unwrap().port(), port);
}

/// 连接被重置（板子那头设 SO_LINGER 0 再摔）和干净的文件尾一样是「远端关闭」：
/// 旧版把这类错误归 RemoteHostClosedError，同一句旧文案。
#[tokio::test]
async fn a_reset_connection_still_surfaces_the_old_message() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let mut client = open(Spec::TcpClient(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();
    expect_established(&mut client).await;
    let (board_side, _) = listener.accept().await.unwrap();
    // tokio 的 set_linger 废弃了，说它会在 drop 时卡线程——这里要的就是这个
    // 效果：摔出 RST。测试里故意用。
    #[allow(deprecated)]
    board_side
        .set_linger(Some(std::time::Duration::ZERO))
        .unwrap();
    drop(board_side);

    match tokio::time::timeout(WAIT, client.event())
        .await
        .expect("等错误事件超时")
    {
        Some(Event::Error { reason }) => assert_eq!(reason, "远程主机关闭了连接"),
        other => panic!("该是错误事件，却来了 {other:?}"),
    }
}

/// 旧版 `_read_udp` 的 `if dg.data():`：空数据报不是数据，跳过不算数。
#[tokio::test]
async fn an_empty_udp_datagram_is_not_data() {
    let board = tokio::net::UdpSocket::bind("127.0.0.1:0").await.unwrap();
    let board_addr = board.local_addr().unwrap();
    let port = free_udp_port();
    let mut connection = open(Spec::Udp(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();

    // 先到一条空的，再到一条真的：收数据只收着真的那条。
    board.send_to(b"", ("127.0.0.1", port)).await.unwrap();
    board
        .send_to(b"real".as_slice(), ("127.0.0.1", port))
        .await
        .unwrap();

    assert_eq!(
        collect(&mut connection, 4, Some(&Peer::from(board_addr))).await,
        b"real"
    );
}

/// 旧版把 server 客户端的套接字错误全归 RemoteHostClosedError（Qt 实测，
/// `_on_socket_error` 对它静默）：客户端突断（RST）也只更新列表，
/// server 这条连接不算废。
#[tokio::test]
async fn a_reset_from_a_server_client_only_updates_the_list() {
    let port = free_tcp_port();
    let mut server = open(Spec::TcpServer(NetSpec {
        host: "127.0.0.1".into(),
        port,
    }))
    .await
    .unwrap();
    let board = board(port).await;
    let clients = next_clients(&mut server).await;
    assert_eq!(clients.len(), 1);

    // 客户端那头设 SO_LINGER 0 再摔，摔出 RST。
    #[allow(deprecated)]
    board.set_linger(Some(std::time::Duration::ZERO)).unwrap();
    drop(board);

    // 只来列表变化，没有错误事件：server 连接还活着。
    assert_eq!(next_clients(&mut server).await, Vec::<Peer>::new());
    let idle = tokio::time::timeout(std::time::Duration::from_millis(300), server.event()).await;
    assert!(idle.is_err(), "客户端突断不该废掉 server，却来了 {idle:?}");
}
