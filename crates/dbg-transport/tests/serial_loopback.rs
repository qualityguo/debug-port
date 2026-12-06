//! 串口连接的回环（接缝 4）。伪终端对的从端当串口设备，主端当板子那一头。

use std::time::Duration;

use dbg_transport::testutil::PtyPair;
use dbg_transport::{ConnectError, SerialSpec, Spec, open};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// 板子那一头回话最多等这么久，超时说明数据根本没到。
const WAIT: Duration = Duration::from_secs(5);

fn spec(board: &PtyPair) -> Spec {
    Spec::Serial(SerialSpec {
        port: board.slave_path().to_string_lossy().into_owned(),
        baud: 115_200,
    })
}

async fn read_exact(reader: &mut (impl AsyncReadExt + Unpin), len: usize) -> Vec<u8> {
    let mut buf = vec![0; len];
    tokio::time::timeout(WAIT, reader.read_exact(&mut buf))
        .await
        .expect("读超时")
        .expect("读失败");
    buf
}

#[tokio::test]
async fn bytes_written_through_the_connection_arrive_at_the_board() {
    let board = PtyPair::open().unwrap();
    let (_reader, mut writer) = open(spec(&board)).await.unwrap().into_halves();
    let sent = b"AT+VER?\r\n";

    writer.write_all(sent).await.unwrap();

    assert_eq!(board.read(sent.len(), WAIT).await.unwrap(), sent);
}

#[tokio::test]
async fn bytes_from_the_board_arrive_through_the_connection() {
    let board = PtyPair::open().unwrap();
    let (mut reader, _writer) = open(spec(&board)).await.unwrap().into_halves();

    board.write(b"OK\r\n").unwrap();

    assert_eq!(read_exact(&mut reader, 4).await, b"OK\r\n");
}

#[tokio::test]
async fn a_serial_port_that_is_not_there_is_reported_as_an_error() {
    let missing = Spec::Serial(SerialSpec {
        port: "/dev/ttyDOES-NOT-EXIST".into(),
        baud: 115_200,
    });

    assert!(matches!(open(missing).await, Err(ConnectError::Serial(_))));
}
