//! SSH 连接的回环（接缝 4）。对端是进程内的 SSH 测试服务器，不依赖系统里的 sshd。

use dbg_transport::testutil::{PtyRequest, SshTestServer, WAIT, WindowChange};
use dbg_transport::{ConnectError, Event, open};

/// 从事件流里收满 `len` 字节：数据分片按到达顺序拼起来。数据和对端走同一条事件，
/// 顺手验证 SSH 的分片不带对端。
async fn collect(connection: &mut dbg_transport::Connection, len: usize) -> Vec<u8> {
    let mut out = Vec::new();
    while out.len() < len {
        match tokio::time::timeout(WAIT, connection.event())
            .await
            .expect("等事件超时")
        {
            Some(Event::Data { data, peer }) => {
                assert!(peer.is_none(), "SSH 的分片不该带对端，却带着 {peer:?}");
                out.extend_from_slice(&data);
            }
            Some(Event::Error { reason }) => panic!("不该出错：{reason}"),
            Some(_) => {}
            None => panic!("连接关死了，还差 {} 字节", len - out.len()),
        }
    }
    out
}

/// 测试服务器每启动一次换一把新的主机密钥，所以每一条测试都在顺带说明：
/// 没见过的主机指纹照常接受。板子每重烧一次指纹就变，这是有意的。
#[tokio::test]
async fn output_from_the_board_arrives_through_the_connection() {
    let board = SshTestServer::start().await.unwrap();
    let mut connection = open(board.spec()).await.unwrap();

    let output = b"hello from the board\r\n";
    board.write(output);

    assert_eq!(collect(&mut connection, output.len()).await, output);
}

#[tokio::test]
async fn bytes_typed_arrive_at_the_board() {
    let board = SshTestServer::start().await.unwrap();
    let mut connection = open(board.spec()).await.unwrap();

    let typed = b"ls -l\r";
    connection.send(typed, None).await.unwrap();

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

#[tokio::test]
async fn the_remote_closing_the_shell_surfaces_the_old_message() {
    let board = SshTestServer::start().await.unwrap();
    let mut connection = open(board.spec()).await.unwrap();

    board.close_shell().await;

    match tokio::time::timeout(WAIT, connection.event())
        .await
        .expect("等错误事件超时")
    {
        Some(Event::Error { reason }) => assert_eq!(reason, "远程主机关闭了连接"),
        other => panic!("该是错误事件，却来了 {other:?}"),
    }
}

#[tokio::test]
async fn resizing_the_terminal_reaches_the_remote_pty() {
    let board = SshTestServer::start().await.unwrap();
    let mut connection = open(board.spec()).await.unwrap();

    connection.resize(120, 40).await;

    assert_eq!(
        board.window_change().await,
        WindowChange {
            cols: 120,
            rows: 40,
        }
    );
}
