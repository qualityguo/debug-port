//! 网络三种连接：TCP Server、TCP Client、UDP。旧版 NetManager（net.py）的语义
//! 一条条照搬（ADR 0004）：
//!
//! - TCP Server 和 UDP 打开返回即已建立（listen / bind 成功），失败同步报错，
//!   错误信息可读（旧版 errorString，兜底「监听失败」「绑定失败」）。
//! - TCP Client 是唯一异步建立的：打开立即返回，握手成功发「已建立」，远端关闭
//!   发「远程主机关闭了连接」；连接不加人工超时（旧版 connectToHost 没有，靠系统
//!   报错；SSH 的 10 秒是旧版 SshWorker 自己的参数，不外推）。
//! - server 的某个客户端断开只更新列表，不算连接的错误；只有 client 模式的远端
//!   断开才是致命错误（旧版 `_on_client_disconnected` 只对 client 模式发致命错误）。
//! - 对端一律 "ip:port" 字符串，UDP 的发送目标也是这个格式（旧版 rpartition(":") 解析）。
//! - 写目标：server 发指定客户端或全部；UDP 必须带目标。「没得发」（没有客户端、
//!   目标非法、还没连上）返回 `Err` 但不发错误事件——连接没废，旧版此时返回 0，
//!   页面拿 0 就知道没发出去。发到套接字上失败才带错误事件收尾（08 的写失败语义）。

use std::io;
use std::net::{IpAddr, SocketAddr};
use std::sync::Arc;

use bytes::Bytes;
use tokio::net::UdpSocket;
use tokio::sync::mpsc;

use super::{ConnectError, Connection, Control, Event, NetSpec, Peer};

/// UDP 单个数据报的上限。旧版 receiveDatagram(65536) 的 65536 原样搬过来：
/// IPv4 UDP 载荷最多 65507 字节，这个缓冲装得下任何一整条。
const DATAGRAM: usize = 65536;

/// 把 "0.0.0.0"、空串归一成任意地址（旧版 AnyIPv4 的语义），其余按地址解析。
fn net_addr(host: &str, port: u16) -> io::Result<SocketAddr> {
    let host: IpAddr = match host {
        "" | "0.0.0.0" => "0.0.0.0".parse().unwrap(),
        other => other.parse().map_err(|_| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                format!("不是有效的地址：{other}"),
            )
        })?,
    };
    Ok(SocketAddr::new(host, port))
}

/// 解析 "ip:port" 发送目标（旧版 rpartition(":") 从最后一个冒号劈开）。
/// 非法就给 None，调用方按「没发出去」处理。
fn parse_peer(peer: &Peer) -> Option<SocketAddr> {
    let (host, port) = peer.as_str().rsplit_once(':')?;
    if host.is_empty() || port.is_empty() || !port.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    Some(SocketAddr::new(host.parse().ok()?, port.parse().ok()?))
}

// ---------- UDP ----------

pub(crate) async fn open_udp(spec: &NetSpec) -> Result<Connection, ConnectError> {
    let addr = net_addr(&spec.host, spec.port).map_err(ConnectError::Bind)?;
    let socket = Arc::new(UdpSocket::bind(addr).await.map_err(ConnectError::Bind)?);
    let (events_tx, events) = mpsc::unbounded_channel();
    // 绑定成功即建立：打开返回就算连上了，不发「已建立」（只有 TCP Client 发）。
    let task = tokio::spawn(udp_pump(socket.clone(), events_tx.clone()));
    Ok(Connection::from_parts(
        task,
        events_tx,
        events,
        None,
        Control::Udp { socket },
    ))
}

/// UDP 的读端：每条数据报一个数据事件，带 sender 对端。空数据报跳过（旧版
/// `if dg.data():` 的原话），读出错按 08 的读规则收尾——旧版对 UDP 的读错误
/// 不上报（errorOccurred 没接），但读废了的套接字在这儿只会一直空转，明说更好。
async fn udp_pump(socket: Arc<UdpSocket>, events_tx: mpsc::UnboundedSender<Event>) {
    let mut buf = vec![0u8; DATAGRAM];
    loop {
        match socket.recv_from(&mut buf).await {
            Ok((0, _)) => continue,
            Ok((n, from)) => {
                let event = Event::Data {
                    data: Bytes::copy_from_slice(&buf[..n]),
                    peer: Some(Peer::from(from)),
                };
                if events_tx.send(event).is_err() {
                    // 没人听了：连接被主动关掉，错误也不用再报。
                    break;
                }
            }
            Err(error) => {
                let _ = events_tx.send(Event::Error {
                    reason: error.to_string(),
                });
                break;
            }
        }
    }
}

/// UDP 的写：目标必带，格式 "ip:port"。目标非法、没带目标、写失败都只是「没发
/// 出去」（`Err`，无错误事件）——旧版 writeDatagram 失败返回 0，连接不断。
pub(crate) async fn udp_send(
    socket: &UdpSocket,
    data: &[u8],
    peer: Option<&Peer>,
) -> io::Result<()> {
    let Some(peer) = peer else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "UDP 发送要带目标 ip:port",
        ));
    };
    let Some(addr) = parse_peer(peer) else {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            format!("发送目标得是 ip:port，这个不是：{peer}"),
        ));
    };
    // 数据报是原子的：send_to 回来就是系统调用做完了。失败只是「没发出去」，
    // 不上报错误（旧版 writeDatagram 失败返回 0，连接不断）。
    socket.send_to(data, addr).await.map(|_| ())
}
