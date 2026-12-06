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
//!   页面拿 0 就知道没发出去。套接字级的发送失败同样只返回 `Err`、不发错误事件
//!   （旧版 writeDatagram 失败返回 0，连接不断）；带错误事件收尾的只有连接废了的
//!   写失败（08 的写失败语义），网络三种里就是 TCP Client 会话发现远端没了。

use std::io;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};

use bytes::Bytes;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use super::{CHUNK, ConnectError, Connection, Control, Event, NetSpec, Peer};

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

// ---------- TCP Server ----------

/// server 手里的一个活客户端。写半边经每客户端一个的发送队列递给它自己的任务
/// （旧版 sock.write 的缓冲语义：进了队列就算交出去了），`task` 用来在踢人和
/// 关连接的时候掐断它。
struct ServerClient {
    peer: Peer,
    writes: mpsc::UnboundedSender<Bytes>,
    task: JoinHandle<()>,
}

/// server 的共享状态：客户端列表和事件出口。accept、各客户端的读写任务、句柄
/// 三方都摸它；锁只护住列表本身那几行，不跨 await。
pub(crate) struct TcpServerState {
    clients: Mutex<Vec<ServerClient>>,
    events: mpsc::UnboundedSender<Event>,
}

impl TcpServerState {
    fn snapshot(&self) -> Vec<Peer> {
        self.clients
            .lock()
            .unwrap()
            .iter()
            .map(|client| client.peer.clone())
            .collect()
    }

    /// 报一次客户端列表变化。载荷是全量的存活客户端（旧版
    /// clients_changed(list)），M3 的客户端栏直接拿去填。
    fn report_clients(&self) {
        let _ = self.events.send(Event::ClientsChanged {
            clients: self.snapshot(),
        });
    }

    /// 接进一个客户端：进列表、报变化、起它自己的读写任务。
    fn admit(self: &Arc<Self>, socket: TcpStream, addr: SocketAddr) {
        let peer = Peer::from(addr);
        let (writes, rx) = mpsc::unbounded_channel();
        let task = tokio::spawn(client_session(socket, peer.clone(), rx, self.clone()));
        self.clients.lock().unwrap().push(ServerClient {
            peer: peer.clone(),
            writes,
            task,
        });
        self.report_clients();
    }

    /// 客户端自己走了（EOF 或出错）：还在列表里就摘掉并报变化。不在了说明
    /// 是被踢的（踢人已经报过），不再重复报。
    fn drop_client(self: &Arc<Self>, peer: &Peer) {
        let mut clients = self.clients.lock().unwrap();
        if let Some(index) = clients.iter().position(|client| &client.peer == peer) {
            clients.remove(index);
            drop(clients);
            self.report_clients();
        }
    }
}

pub(crate) async fn open_server(spec: &NetSpec) -> Result<Connection, ConnectError> {
    let addr = net_addr(&spec.host, spec.port).map_err(ConnectError::Listen)?;
    let listener = TcpListener::bind(addr)
        .await
        .map_err(ConnectError::Listen)?;
    let (events_tx, events) = mpsc::unbounded_channel();
    let state = Arc::new(TcpServerState {
        clients: Mutex::new(Vec::new()),
        events: events_tx.clone(),
    });
    // 监听成功即建立：打开返回就算连上了，不发「已建立」（只有 TCP Client 发）。
    let task = tokio::spawn(accept_loop(listener, state.clone()));
    Ok(Connection::from_parts(
        task,
        events_tx,
        events,
        None,
        Control::TcpServer(state),
    ))
}

async fn accept_loop(listener: TcpListener, state: Arc<TcpServerState>) {
    // 旧版没接 QTcpServer 的 acceptError：接纳失败不声不响，就此停住，已连上的
    // 客户端照常干活。
    while let Ok((socket, addr)) = listener.accept().await {
        state.admit(socket, addr);
    }
}

/// 一个客户端的读写任务：读到的字节带着对端发出去，写队列里的字节写给这个
/// 客户端。EOF 和读写出错都只当「这个客户端走了」——这类错误在旧版里 Qt 归为
/// RemoteHostClosedError，`_on_socket_error` 静默、`_on_client_disconnected`
/// 只更新列表；server 自己不当致命错误（旧版只有 client 模式的远端断开才发）。
async fn client_session(
    socket: TcpStream,
    peer: Peer,
    mut writes_rx: mpsc::UnboundedReceiver<Bytes>,
    state: Arc<TcpServerState>,
) {
    let (mut read_half, mut write_half) = socket.into_split();
    let mut buf = vec![0u8; CHUNK];
    loop {
        tokio::select! {
            read = read_half.read(&mut buf) => match read {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let event = Event::Data {
                        data: Bytes::copy_from_slice(&buf[..n]),
                        peer: Some(peer.clone()),
                    };
                    if state.events.send(event).is_err() {
                        // 没人听了：连接被主动关掉。
                        break;
                    }
                }
            },
            Some(data) = writes_rx.recv() => {
                if write_half.write_all(&data).await.is_err() {
                    break;
                }
            }
            else => break,
        }
    }
    state.drop_client(&peer);
}

/// server 的写：带 `peer` 发给指定的客户端，不带发给全部。旧版 write 的原话
/// 照搬：指定的对端不在列表里时发全部（`[clients[peer]] if peer in clients else
/// list(clients.values())`），空串也走全部。没有客户端就 `Err`——数据不吃掉
/// 也不算发送成功（旧版返回 0）。
pub(crate) fn server_send(
    state: &TcpServerState,
    data: &[u8],
    peer: Option<&Peer>,
) -> io::Result<()> {
    let bytes = Bytes::copy_from_slice(data);
    let targets: Vec<mpsc::UnboundedSender<Bytes>> = {
        let clients = state.clients.lock().unwrap();
        match peer {
            Some(peer) => match clients.iter().find(|client| &client.peer == peer) {
                Some(client) => vec![client.writes.clone()],
                None => clients.iter().map(|client| client.writes.clone()).collect(),
            },
            None => clients.iter().map(|client| client.writes.clone()).collect(),
        }
    };
    if targets.is_empty() {
        return Err(io::Error::new(
            io::ErrorKind::NotConnected,
            "还没有客户端连上来",
        ));
    }
    // 递进发送队列就算交出去了：客户端死活由它自己的读写任务发现，变成列表
    // 变化，不算连接的写失败。
    let mut sent = false;
    for writes in targets {
        if writes.send(bytes.clone()).is_ok() {
            sent = true;
        }
    }
    if sent {
        Ok(())
    } else {
        Err(io::Error::new(
            io::ErrorKind::NotConnected,
            "客户端刚好都断了",
        ))
    }
}

/// server 踢客户端：`None` = 全部（旧版的空串），`Some(peer)` = 指定的那一个。
/// 断开不存在的对端什么都不发生（旧版 targets 为空连变化都不报）。被踢的客户端
/// 套接字直接关掉；排队没发完的字节不保证送达——踢人不用讲究。
pub(crate) fn server_disconnect(state: &TcpServerState, peer: Option<&Peer>) {
    let mut clients = state.clients.lock().unwrap();
    let mut kicked = Vec::new();
    match peer {
        None => kicked.append(&mut clients),
        Some(peer) => {
            if let Some(index) = clients.iter().position(|client| &client.peer == peer) {
                kicked.push(clients.remove(index));
            }
        }
    }
    if kicked.is_empty() {
        return;
    }
    for client in kicked {
        client.task.abort();
    }
    drop(clients);
    state.report_clients();
}

/// 主动关闭 server：把还连着的客户端一并踢光（旧版 stop() 逐个
/// disconnectFromHost），accept 任务在 `close()` 里一并被掐断。
pub(crate) fn close_server(state: &TcpServerState) {
    for client in state.clients.lock().unwrap().drain(..) {
        client.task.abort();
    }
}

// ---------- TCP Client ----------

/// 每条 TCP Client 连接一份的发送队列：握手完成之前是空的，会话任务连上后
/// 才装上。句柄的写全走它。
pub(crate) struct TcpClientLink {
    writes: Option<mpsc::UnboundedSender<Bytes>>,
}

pub(crate) async fn open_client(spec: &NetSpec) -> Result<Connection, ConnectError> {
    let (events_tx, events) = mpsc::unbounded_channel();
    let link = Arc::new(Mutex::new(TcpClientLink { writes: None }));
    // 旧版 connectToHost 没有人工超时：连不上靠系统报错（SSH 的 10 秒是旧版
    // SshWorker 自己的参数，不外推）。打开立即返回，握手的成败从事件流里出去。
    let task = tokio::spawn(tcp_client_session(
        spec.host.clone(),
        spec.port,
        events_tx.clone(),
        link.clone(),
    ));
    Ok(Connection::from_parts(
        task,
        events_tx,
        events,
        None,
        Control::TcpClient { link },
    ))
}

/// TCP Client 的会话任务：连上、装发送队列、发「已建立」，然后读写挤在一个
/// select 里。EOF 是「远程主机关闭了连接」——旧版 `_on_client_disconnected`
/// 只对 client 模式把远端断开当致命错误；读写出错带原因收尾（08 的读规则）。
async fn tcp_client_session(
    host: String,
    port: u16,
    events_tx: mpsc::UnboundedSender<Event>,
    link: Arc<Mutex<TcpClientLink>>,
) {
    // 断开收尾：发送队列拿走（之后再写就是「没发出去」），错误事件收尾。
    let disconnect = |reason: String| {
        link.lock().unwrap().writes = None;
        let _ = events_tx.send(Event::Error { reason });
    };
    let socket = match TcpStream::connect((host.as_str(), port)).await {
        Ok(socket) => socket,
        Err(error) => return disconnect(error.to_string()),
    };
    let (writes_tx, mut writes_rx) = mpsc::unbounded_channel();
    link.lock().unwrap().writes = Some(writes_tx);
    let _ = events_tx.send(Event::Established);

    let (mut read_half, mut write_half) = socket.into_split();
    let mut buf = vec![0u8; CHUNK];
    // 远端没了的经典路数（连接被重置、管道断了）在旧版里 Qt 归为
    // RemoteHostClosedError：`_on_socket_error` 静默、`_on_client_disconnected`
    // 照发「远程主机关闭了连接」。这里同样归到旧文案，别的错误带原因收尾。
    let remote_gone = |error: &std::io::Error| {
        matches!(
            error.kind(),
            std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::BrokenPipe
        )
    };
    loop {
        tokio::select! {
            read = read_half.read(&mut buf) => match read {
                Ok(0) => break disconnect("远程主机关闭了连接".to_owned()),
                Ok(n) => {
                    let event = Event::Data {
                        data: Bytes::copy_from_slice(&buf[..n]),
                        peer: None,
                    };
                    if events_tx.send(event).is_err() {
                        // 没人听了：连接被主动关掉，错误也不用再报。
                        break;
                    }
                }
                Err(error) if remote_gone(&error) => {
                    break disconnect("远程主机关闭了连接".to_owned())
                }
                Err(error) => break disconnect(error.to_string()),
            },
            // 写失败跟读出错一样是连接废了：明说，事件流以错误收尾。
            Some(data) = writes_rx.recv() => {
                if let Err(error) = write_half.write_all(&data).await {
                    if remote_gone(&error) {
                        break disconnect("远程主机关闭了连接".to_owned());
                    }
                    break disconnect(error.to_string());
                }
            }
            else => break,
        }
    }
}

/// TCP Client 的写：进了发送队列就算交出去了，队列里的字节由会话任务写给
/// 套接字。握手没完成（旧版此时 write 返回 0）或远端已经断了，都只是
/// 「没发出去」（`Err`，无错误事件——错误事件由会话任务从事件流里发）。
pub(crate) fn client_send(link: &Mutex<TcpClientLink>, data: &[u8]) -> io::Result<()> {
    let link = link.lock().unwrap();
    let Some(writes) = &link.writes else {
        return Err(io::Error::new(io::ErrorKind::NotConnected, "还没连上远端"));
    };
    let bytes = Bytes::copy_from_slice(data);
    writes
        .send(bytes)
        .map_err(|_| io::Error::new(io::ErrorKind::NotConnected, "远端已经断了，没发出去"))
}
