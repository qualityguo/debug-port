//! 串口连接的回环（接缝 4）。伪终端对的从端当串口设备，主端当板子那一头。

use dbg_transport::testutil::{PtyPair, WAIT};
use dbg_transport::{
    ConnectError, DataBits, Event, FlowControl, Parity, SerialSpec, Spec, StopBits, open,
};

fn spec(board: &PtyPair) -> Spec {
    Spec::Serial(SerialSpec {
        port: board.slave_path().to_string_lossy().into_owned(),
        baud: 115_200,
        // 旧版界面的默认值：8 数据位、无校验、1 停止位、无流控。
        data_bits: DataBits::Eight,
        parity: Parity::None,
        stop_bits: StopBits::One,
        flow_control: FlowControl::None,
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

    connection.send(sent, None).await.unwrap();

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
        data_bits: DataBits::Eight,
        parity: Parity::None,
        stop_bits: StopBits::One,
        flow_control: FlowControl::None,
    });

    assert!(matches!(open(missing).await, Err(ConnectError::Serial(_))));
}

/// 旧版收发页参数全集的并集：数据位 5/6/7/8 × 校验 无/偶/奇 × 停止位 1/2 ×
/// 流控 无 / RTS-CTS / XON-XOFF，共 72 组。伪终端不校验线路参数，能钉住的
/// 就是票面要的「能设、打开成功、字节照走」；参数在真串口上的生效由维护者
/// 在日常机上验（票面 Notes 的既定分工）。
#[tokio::test]
async fn every_parameter_combination_sets_opens_and_passes_bytes() {
    for data_bits in [
        DataBits::Five,
        DataBits::Six,
        DataBits::Seven,
        DataBits::Eight,
    ] {
        for parity in [Parity::None, Parity::Even, Parity::Odd] {
            for stop_bits in [StopBits::One, StopBits::Two] {
                for flow_control in [
                    FlowControl::None,
                    FlowControl::Hardware,
                    FlowControl::Software,
                ] {
                    let board = PtyPair::open().unwrap();
                    let mut connection = open(Spec::Serial(SerialSpec {
                        port: board.slave_path().to_string_lossy().into_owned(),
                        baud: 115_200,
                        data_bits,
                        parity,
                        stop_bits,
                        flow_control,
                    }))
                    .await
                    .unwrap();

                    connection.send(b"ping", None).await.unwrap();
                    assert_eq!(board.read(4, WAIT).await.unwrap(), b"ping");

                    connection.close().await;
                }
            }
        }
    }
}

#[tokio::test]
async fn fragments_arrive_in_order_and_carry_no_peer() {
    let board = PtyPair::open().unwrap();
    let mut connection = open(spec(&board)).await.unwrap();

    board.write(b"OK").unwrap();
    board.write(b"\r\n").unwrap();
    board.write(b"done").unwrap();

    assert_eq!(collect(&mut connection, 8).await, b"OK\r\ndone");
}

#[tokio::test]
async fn unplugging_the_board_surfaces_an_error_event_with_the_cause() {
    let board = PtyPair::open().unwrap();
    let mut connection = open(spec(&board)).await.unwrap();

    // 拔出替身：板子那一头整个没了。pty 从端读到的「文件尾」在串口上不存在，
    // 这是异常，要变成带原因的错误事件（真拔出 USB 串口走的是读出错，同样是
    // 错误事件，原因换成 EIO；写那一半的 EIO 由 a_failing_write 那条钉住）。
    drop(board);

    match tokio::time::timeout(WAIT, connection.event())
        .await
        .expect("等错误事件超时")
    {
        Some(Event::Error { reason }) => {
            assert_eq!(reason, "串口没有 EOF 的概念，却读到了文件尾")
        }
        other => panic!("该是错误事件，却来了 {other:?}"),
    }
}

#[tokio::test]
async fn closing_the_connection_reports_no_further_errors_and_blocks_writes() {
    let board = PtyPair::open().unwrap();
    let mut connection = open(spec(&board)).await.unwrap();

    connection.close().await;

    // 关掉之后句柄不可再写。
    assert!(connection.send(b"hi", None).await.is_err());

    // 板子此刻拔掉也不会再有错误上来：主动关闭期间的错误不算错（旧版 _stopping）。
    drop(board);
    assert_eq!(connection.event().await, None);
}

#[tokio::test]
async fn a_failing_write_surfaces_an_error_event_too() {
    let board = PtyPair::open().unwrap();
    let mut connection = open(spec(&board)).await.unwrap();

    // 拔出替身再写：写不进去，连接废了就明说，不悄悄丢字。
    drop(board);
    assert!(connection.send(b"hello", None).await.is_err());

    match tokio::time::timeout(WAIT, connection.event())
        .await
        .expect("等错误事件超时")
    {
        Some(Event::Error { .. }) => {}
        other => panic!("该是错误事件，却来了 {other:?}"),
    }

    // 连接废了，再写直接失败。
    assert!(connection.send(b"hello", None).await.is_err());
}

/// 串口枚举：设备名 + 可得的描述信息。手上没有真 USB 串口时列表为空——
/// 「一台没有串口的机器返回空列表、不炸」本身就是这条断言的一半；另一半是
/// 返回的每个设备名都拿去能当打开串口的路径用（非空、落在 /dev 下）。
#[test]
fn enumerating_ports_gives_usable_names_and_an_empty_list_on_a_portless_machine() {
    let ports = dbg_transport::serial::available_ports();

    for info in &ports {
        assert!(!info.port.is_empty(), "设备名不该是空的");
        assert!(
            info.port.starts_with("/dev/"),
            "设备名该是能打开的路径，现在是 {info:?}"
        );
        if let Some(description) = &info.description {
            assert!(!description.is_empty(), "描述要么不给，要么就是非空的");
        }
    }
}
