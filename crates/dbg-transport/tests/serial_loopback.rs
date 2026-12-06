//! 串口连接的回环（接缝 4）。伪终端对的从端当串口设备，主端当板子那一头。

use dbg_transport::testutil::{PtyPair, WAIT};
use dbg_transport::{ConnectError, Event, SerialSpec, Spec, open};

fn spec(board: &PtyPair) -> Spec {
    Spec::Serial(SerialSpec {
        port: board.slave_path().to_string_lossy().into_owned(),
        baud: 115_200,
    })
}

/// 从事件流里收满 `len` 字节：数据分片按到达顺序拼起来。数据和对端走同一条事件，
/// 顺手验证串口的分片不带对端。
async fn collect(connection: &mut dbg_transport::Connection, len: usize) -> Vec<u8> {
    let mut out = Vec::new();
    while out.len() < len {
        match tokio::time::timeout(WAIT, connection.event())
            .await
            .expect("等事件超时")
        {
            Some(Event::Data { data, peer }) => {
                assert!(peer.is_none(), "串口的分片不该带对端，却带着 {peer:?}");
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
async fn bytes_written_through_the_connection_arrive_at_the_board() {
    let board = PtyPair::open().unwrap();
    let mut connection = open(spec(&board)).await.unwrap();
    let sent = b"AT+VER?\r\n";

    connection.send(sent).await.unwrap();

    assert_eq!(board.read(sent.len(), WAIT).await.unwrap(), sent);
}

#[tokio::test]
async fn bytes_from_the_board_arrive_through_the_connection() {
    let board = PtyPair::open().unwrap();
    let mut connection = open(spec(&board)).await.unwrap();

    board.write(b"OK\r\n").unwrap();

    assert_eq!(collect(&mut connection, 4).await, b"OK\r\n");
}

#[tokio::test]
async fn a_serial_port_that_is_not_there_is_reported_as_an_error() {
    let missing = Spec::Serial(SerialSpec {
        port: "/dev/ttyDOES-NOT-EXIST".into(),
        baud: 115_200,
    });

    assert!(matches!(open(missing).await, Err(ConnectError::Serial(_))));
}
