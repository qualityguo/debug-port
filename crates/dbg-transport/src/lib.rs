//! 连接：串口、TCP Client、TCP Server、UDP、SSH 五种，统一成一种抽象。
//!
//! 打开一条连接返回一个句柄：事件流 + 写半边 + 控制操作。连接上发生的事按顺序从事件流
//! 里出来，四种事件：数据到达（分片带对端）、已建立、错误（带原因）、客户端列表变化。
//! 页面会话不关心对面到底是哪一种连接。

pub mod net;
pub mod serial;
pub mod ssh;

#[cfg(feature = "testutil")]
pub mod testutil;

use bytes::Bytes;
use russh::client;
pub use serialport::{DataBits, FlowControl, Parity, StopBits};
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

/// 读连接一次最多读这么多。
pub(crate) const CHUNK: usize = 64 * 1024;

/// 一条连接的写半边：往这里写就是发给板子。
pub type BoxedWriter = Box<dyn AsyncWrite + Unpin + Send>;

/// 要打开哪一种连接。
pub enum Spec {
    Serial(SerialSpec),
    Ssh(SshSpec),
    /// 监听本机地址和端口，等板子连进来。监听成功打开返回即已建立。
    TcpServer(NetSpec),
    /// 连向远端。唯一异步建立的：打开立即返回，握手成功才发「已建立」。
    TcpClient(NetSpec),
    /// 绑定本机地址和端口，数据报一条条收。绑定成功打开返回即已建立。
    Udp(NetSpec),
}

/// 串口：旧版收发页/终端页收发参数的全集。
#[derive(Clone)]
pub struct SerialSpec {
    pub port: String,
    pub baud: u32,
    /// 数据位 5/6/7/8（旧版收发页 DATA_BITS 的并集）。
    pub data_bits: DataBits,
    /// 校验：无/奇/偶（旧版 PARITY 的并集）。
    pub parity: Parity,
    /// 停止位 1/2。旧版下拉框里的「1.5」在这套栈里没有第三种取值，这不是搬丢：
    /// pyserial 在 POSIX 上本来就把 1.5 当 2 配——serialposix.py 里
    /// `cflag |= CSTOPB  # XXX same as TWO.. there is no POSIX support for 1.5`，
    /// 不报错。serialport 的枚举同样只有 1/2，正好照实映射；旧界面要不要保留
    /// 「1.5」选项是 M4 的事，保留了也落在这两格里的 2 上。
    pub stop_bits: StopBits,
    /// 流控：无 / RTS-CTS（硬件）/ XON-XOFF（软件）。旧版界面只有这三组固定
    /// 搭配（FLOW_CONTROL 的 rtscts + xonxoff 两个布尔），一一对应。
    pub flow_control: FlowControl,
}

/// 网络连接共用的地址：`""` 和 `"0.0.0.0"` 在本机一侧是绑定全部地址（旧版
/// AnyIPv4 的语义），其余按地址解析。
#[derive(Clone)]
pub struct NetSpec {
    pub host: String,
    pub port: u16,
}

/// SSH：密码登录。
#[derive(Clone)]
pub struct SshSpec {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub password: String,
}

/// 打开连接时出的错。
#[derive(Debug, thiserror::Error)]
pub enum ConnectError {
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error("串口打不开：{0}")]
    Serial(#[from] serialport::Error),
    #[error("SSH 出错：{0}")]
    Ssh(#[from] russh::Error),
    #[error("SSH 认证失败：用户名或密码不对")]
    AuthFailed,
    #[error("SSH 连接超时")]
    TimedOut,
    #[error("监听失败：{0}")]
    Listen(std::io::Error),
    #[error("绑定失败：{0}")]
    Bind(std::io::Error),
}

/// 连接上的一件事。四种事件，按发生的顺序从事件流里出来。
#[derive(Debug, PartialEq)]
pub enum Event {
    /// 数据到达：一个分片，和它来自的对端。TCP Server 和 UDP 的分片才带对端，
    /// 串口、SSH、TCP Client 的不带。对端和字节在同一个事件里，顺序天然不乱。
    Data { data: Bytes, peer: Option<Peer> },
    /// 连接已建立。只有 TCP Client 是异步连上的，连上了才发这个；串口和 SSH
    /// 打开返回时就已经建立，不发。
    Established,
    /// 致命错误：连接废了，带原因。收到就该关掉这条连接（旧版 error_occurred 的语义）。
    Error { reason: String },
    /// TCP Server 的客户端列表变了，带当前的存活客户端（"ip:port" 全量，照旧版
    /// clients_changed(list)）。连上、断开、被踢各发一次。
    ClientsChanged { clients: Vec<Peer> },
}

/// 连接的对端，一律 "ip:port"。
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct Peer(String);

impl Peer {
    pub fn new(value: impl Into<String>) -> Self {
        Peer(value.into())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

impl std::fmt::Display for Peer {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl From<std::net::SocketAddr> for Peer {
    fn from(addr: std::net::SocketAddr) -> Self {
        Peer(addr.to_string())
    }
}

/// 一条打开的连接：事件流 + 写半边 + 控制操作。
///
/// 三个 `Option` 组成收尾状态机，谁在什么时候被拿走、拿走后哪些路径非法：
///
/// - `reader`（守着读端的后台任务）：`close()` 的第一步（`stop_reading`）和
///   `Drop` 谁先到谁拿走并掐断。拿走后读端不再产生事件，错误不会再从事件流里
///   出来。
/// - `writer`（写半边）：只有串口、SSH 有——网络三种的写半边在各自的 `Control`
///   里，这个字段从头就是 `None`。两条拿走的路：`send()` 写失败（和 `events_tx`
///   一起）、`close()`。拿走后 `send()` 直接返回「连接已经关了」，不碰事件流。
/// - `events_tx`（句柄手里发错误事件的一端）：`send()` 写失败发完致命错误事件
///   就拿走（串口、SSH 上这一步和拿 `writer` 同时发生），`close()` 也拿走。拿走
///   后句柄自己不再发任何事件：致命错误已报完（08 的语义，收到就该关连接），
///   主动关闭期间的错误不算错。读端任务还攥着自己那份克隆，它的收尾归
///   `reader` 管。
///
/// 三处拿走都幂等：`close()` 对已经收尾的连接，每一步都是空操作。
pub struct Connection {
    /// 连接上的事按顺序从这里出来。不是 `Option`、从不被拿走；`close()` 把
    /// 积压的事件抽干。
    events: mpsc::UnboundedReceiver<Event>,
    /// 收尾状态机见 struct 注释。
    events_tx: Option<mpsc::UnboundedSender<Event>>,
    /// 收尾状态机见 struct 注释。
    writer: Option<BoxedWriter>,
    /// 控制操作。
    control: Control,
    /// 收尾状态机见 struct 注释。
    reader: Option<JoinHandle<()>>,
}

/// 一条连接的控制操作。
enum Control {
    /// 串口没有控制操作；连接关掉之后也没有。
    None,
    /// SSH：行列同步走通道写半边的 window-change；会话句柄要跟着连接一起活着。
    Ssh {
        write_half: russh::ChannelWriteHalf<client::Msg>,
        session: client::Handle<ssh::TrustAnyHostKey>,
    },
    /// UDP：写半边是 send_to（每个数据报各带目标），读端在后台任务里泵着。
    /// 套接字和读端任务共享一份，主动关闭时任务被掐断，句柄一丢套接字就关。
    Udp { socket: Arc<tokio::net::UdpSocket> },
    /// TCP Server：客户端列表、事件出口和各客户端的发送队列都在共享状态里，
    /// 读端任务是 accept 循环。
    TcpServer(Arc<net::TcpServerState>),
    /// TCP Client：发送队列在共享状态里（Mutex 护着，握手完成之前是空的）。
    /// 会话任务（连上、读、写）就是读端任务。
    TcpClient {
        queue: Arc<Mutex<net::TcpClientQueue>>,
    },
}

/// 读到的一块字节变成数据事件：一个分片，带对端就标上。串口、SSH、TCP Client
/// 不带对端（只有一条），TCP Server 和 UDP 每个分片各带各的对端。
pub(crate) fn data_event(buf: &[u8], peer: Option<Peer>) -> Event {
    Event::Data {
        data: Bytes::copy_from_slice(buf),
        peer,
    }
}

/// 读连接的后台任务：读到的字节变成数据事件，读到头或读出错变成带原因的错误事件，
/// 然后事件流到此为止。
async fn pump(
    mut reader: impl AsyncRead + Unpin,
    events_tx: mpsc::UnboundedSender<Event>,
    eof_reason: &'static str,
) {
    let mut buf = vec![0u8; CHUNK];
    loop {
        match reader.read(&mut buf).await {
            Ok(0) => {
                let _ = events_tx.send(Event::Error {
                    reason: eof_reason.to_owned(),
                });
                break;
            }
            Ok(n) => {
                if events_tx.send(data_event(&buf[..n], None)).is_err() {
                    // 没人听了：连接已经被主动关掉，错误也不用再报。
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

impl Connection {
    /// 组装一条没有对端的连接（串口）：读半边交给后台任务，读到的字节变成
    /// 数据事件；写半边和控制操作留在句柄里。
    ///
    /// 读到 EOF 时事件流以 `eof_reason` 的错误事件收尾——串口、SSH、TCP Client
    /// 对 EOF 各有各的说法。带对端、分片要标对端的连接（TCP Server、UDP）和
    /// 读写要挤在一个任务里的 TCP Client 自己泵事件。
    pub(crate) fn new(
        reader: impl AsyncRead + Unpin + Send + 'static,
        writer: BoxedWriter,
        control: Control,
        eof_reason: &'static str,
    ) -> Connection {
        let (events_tx, events) = mpsc::unbounded_channel();
        let task = tokio::spawn(pump(reader, events_tx.clone(), eof_reason));
        Connection::from_parts(task, events_tx, events, Some(writer), control)
    }

    /// 组装一条 SSH 连接。SSH 的读半边要借着自己才能变成 AsyncRead，这一步
    /// 只能发生在后台任务里，所以 SSH 走这个入口，拆通道也在这里拆。
    pub(crate) fn from_ssh_channel(
        channel: russh::Channel<client::Msg>,
        writer: BoxedWriter,
        session: client::Handle<ssh::TrustAnyHostKey>,
        eof_reason: &'static str,
    ) -> Connection {
        let (events_tx, events) = mpsc::unbounded_channel();
        let (mut read_half, write_half) = channel.split();
        // 后台任务拿自己的一份，句柄留一份发错误事件用。
        let pump_tx = events_tx.clone();
        let task = tokio::spawn(async move {
            // reader 借着 read_half 出正文，两者都要留到任务结束。
            let reader = read_half.make_reader();
            pump(reader, pump_tx, eof_reason).await;
        });
        Connection::from_parts(
            task,
            events_tx,
            events,
            Some(writer),
            Control::Ssh {
                write_half,
                session,
            },
        )
    }

    /// 组装一条连接，部件齐了就拼上。串口、SSH、网络三种都走这里。
    pub(crate) fn from_parts(
        task: JoinHandle<()>,
        events_tx: mpsc::UnboundedSender<Event>,
        events: mpsc::UnboundedReceiver<Event>,
        writer: Option<BoxedWriter>,
        control: Control,
    ) -> Connection {
        Connection {
            events,
            events_tx: Some(events_tx),
            writer,
            control,
            reader: Some(task),
        }
    }

    /// 连接上的下一件事。None 表示不会再有事件了。
    pub async fn event(&mut self) -> Option<Event> {
        self.events.recv().await
    }

    /// 发字节给板子，写满、冲出去才算成功。带 `peer` 的写目标语义见 [`net`]：
    /// TCP Server 发指定客户端或全部，UDP 按目标 "ip:port" 发；串口、SSH 没有
    /// 对端的概念，带了也发往唯一的对端。
    ///
    /// 写失败说明连接废了：这里返回错误，带原因的错误事件也从事件流里出去——
    /// 连接废了就明说，不悄悄丢字。之后这条连接不可再写。
    ///
    /// 还有一类「没得发」的错误：UDP 目标非法或没带目标。这些只返回 `Err`，
    /// 不发错误事件——连接还活着，旧版此时 `write` 返回 0，页面拿 0 就知道
    /// 没发出去。
    pub async fn send(&mut self, data: &[u8], peer: Option<&Peer>) -> std::io::Result<()> {
        match &self.control {
            Control::TcpServer(state) => return net::server_send(state, data, peer),
            Control::TcpClient { queue } => return net::client_send(queue, data),
            Control::Udp { socket } => return net::udp_send(socket, data, peer).await,
            Control::None | Control::Ssh { .. } => {}
        }
        // 串口、SSH 没有对端的概念：带了 `peer` 也发往那唯一的对端。
        let Some(writer) = self.writer.as_mut() else {
            return Err(std::io::Error::new(
                std::io::ErrorKind::NotConnected,
                "连接已经关了",
            ));
        };
        let sent = match writer.write_all(data).await {
            Ok(()) => writer.flush().await,
            Err(error) => Err(error),
        };
        if let Err(error) = sent {
            self.writer = None;
            if let Some(events_tx) = &self.events_tx {
                let _ = events_tx.send(Event::Error {
                    reason: error.to_string(),
                });
            }
            self.events_tx = None;
            return Err(error);
        }
        Ok(())
    }

    /// TCP Server 踢客户端：`None` = 全部（旧版的空串），`Some(peer)` = 指定的
    /// 那一个。断开不存在的对端什么都不发生；其他种类的连接没有客户端，也什么
    /// 都不做。列表变化从事件流里出去。
    pub fn disconnect_client(&mut self, peer: Option<&Peer>) {
        if let Control::TcpServer(state) = &self.control {
            net::server_disconnect(state, peer);
        }
    }

    /// 控制操作：把终端行列同步给远端的伪终端。串口没有行列，什么都不做。
    /// 旧版 resize 失败就吞掉：行列同步尽力而为，不值得为它废一条连接。
    pub async fn resize(&mut self, cols: u32, rows: u32) {
        if let Control::Ssh { write_half, .. } = &self.control {
            let _ = write_half.window_change(cols, rows, 0, 0).await;
        }
    }

    /// 主动关闭这条连接。之后错误不再上报（旧版 `_stopping` 的语义：主动关闭时
    /// 端口失效不算错），句柄不可再写。直接丢弃句柄也算主动关闭。
    pub async fn close(&mut self) {
        self.stop_reading().await;
        // TCP Server 的客户端要一并踢光（旧版 stop() 逐个 disconnectFromHost）。
        if let Control::TcpServer(state) = &self.control {
            net::close_server(state);
        }
        self.close_ssh_channel().await;
        self.writer = None;
        self.events_tx = None;
        // 关闭之前攒下的事件也不上报：主动关闭期间的错误不算错。
        while self.events.try_recv().is_ok() {}
    }

    /// 读端的后台任务就此停：从此错误不会再从事件流里出来。
    async fn stop_reading(&mut self) {
        if let Some(reader) = self.reader.take() {
            reader.abort();
            // 等它真的停下来：掐断点之后不会再有事件。
            let _ = reader.await;
        }
    }

    /// SSH 的通道要优雅关掉：发 CHANNEL_CLOSE，远端才知道这头挂了。串口没有
    /// 协议可讲，关掉文件描述符就是关闭。UDP 更简单：读端任务已经被掐断，
    /// 句柄一丢套接字就关了。
    async fn close_ssh_channel(&mut self) {
        if let Control::Ssh {
            write_half,
            session,
        } = std::mem::replace(&mut self.control, Control::None)
        {
            let _ = write_half.close().await;
            // 会话跟着断：句柄一丢，russh 自己收尾。
            drop(session);
        }
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        // 句柄直接丢弃也算主动关闭：读端的后台任务就此停，错误不再上报。
        if let Some(reader) = self.reader.take() {
            reader.abort();
        }
        // 这里的关闭是异步收尾，Drop 里等不了，照 russh 自己 CloseOnDrop 的做法：
        // 起个任务把 CHANNEL_CLOSE 发出去，再让会话断掉。没有运行时（连接没在
        // 异步上下文里）就只能放弃优雅：会话直接丢，TCP 由操作系统收尾。
        let ssh = match std::mem::replace(&mut self.control, Control::None) {
            Control::Ssh {
                write_half,
                session,
            } => Some((write_half, session)),
            // TCP Server 的客户端也要一并踢光（旧版 stop() 的语义）。
            Control::TcpServer(state) => {
                net::close_server(&state);
                None
            }
            // UDP 和串口没有要异步收尾的东西：读端任务已掐断，套接字随控制块
            // 一起丢弃，TCP 由操作系统收尾。
            _ => None,
        };
        if let Some((write_half, session)) = ssh
            && let Ok(runtime) = tokio::runtime::Handle::try_current()
        {
            runtime.spawn(async move {
                let _ = write_half.close().await;
                // 会话跟着断：句柄一丢，russh 自己收尾。
                drop(session);
            });
        }
    }
}

/// 打开一条连接。
pub async fn open(spec: Spec) -> Result<Connection, ConnectError> {
    match spec {
        Spec::Serial(spec) => serial::open(&spec).await,
        Spec::Ssh(spec) => ssh::open(&spec).await,
        Spec::TcpServer(spec) => net::open_server(&spec).await,
        Spec::TcpClient(spec) => net::open_client(&spec).await,
        Spec::Udp(spec) => net::open_udp(&spec).await,
    }
}
