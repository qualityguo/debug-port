//! UDP / TCP Server / TCP Client 的回环（接缝 4）。板子那一头由本机回环套接字充当：
//! tokio 的 TcpListener / TcpStream / UdpSocket 直接当对端，不依赖外面的板子。

use dbg_transport::testutil::WAIT;
use dbg_transport::{Event, NetSpec, Peer, Spec, open};

/// 探一个空闲端口再让给业务。旧测试的 probe 做法：先 listen 再关掉，绑定和打开
/// 之间有个小窗口，测试机上只有我们自己在抢端口。
fn free_udp_port() -> u16 {
    std::net::UdpSocket::bind("127.0.0.1:0")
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
