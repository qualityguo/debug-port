//! SSH 连接的回环（接缝 4）。对端是进程内的 SSH 测试服务器，不依赖系统里的 sshd。

use std::time::Duration;

use dbg_transport::testutil::{PtyRequest, SshTestServer};
use dbg_transport::{ConnectError, open};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// 板子那一头回话最多等这么久。
const WAIT: Duration = Duration::from_secs(5);

async fn read_exact(reader: &mut (impl AsyncReadExt + Unpin), len: usize) -> Vec<u8> {
    let mut buf = vec![0; len];
    tokio::time::timeout(WAIT, reader.read_exact(&mut buf))
        .await
        .expect("读超时")
        .expect("读失败");
    buf
}

/// 测试服务器每启动一次换一把新的主机密钥，所以每一条测试都在顺带说明：
/// 没见过的主机指纹照常接受。板子每重烧一次指纹就变，这是有意的。
#[tokio::test]
async fn output_from_the_board_arrives_through_the_connection() {
    let board = SshTestServer::start().await.unwrap();
    let (mut reader, _writer) = open(board.spec()).await.unwrap().into_halves();

    let output = b"hello from the board\r\n";
    board.write(output);

    assert_eq!(read_exact(&mut reader, output.len()).await, output);
}

#[tokio::test]
async fn bytes_typed_arrive_at_the_board() {
    let board = SshTestServer::start().await.unwrap();
    let (_reader, mut writer) = open(board.spec()).await.unwrap().into_halves();

    let typed = b"ls -l\r";
    writer.write_all(typed).await.unwrap();

    assert_eq!(board.received(typed.len()).await, typed);
}

#[tokio::test]
async fn the_board_sees_an_xterm_of_80_columns_and_24_rows() {
    let board = SshTestServer::start().await.unwrap();
    let _connection = open(board.spec()).await.unwrap();

    assert_eq!(
        board.pty_request().await,
        PtyRequest {
            term: "xterm".into(),
            cols: 80,
            rows: 24,
        }
    );
}

#[tokio::test]
async fn a_rejected_password_is_reported_as_an_authentication_failure() {
    let board = SshTestServer::start_rejecting_passwords().await.unwrap();

    assert!(matches!(
        open(board.spec()).await,
        Err(ConnectError::AuthFailed)
    ));
}
