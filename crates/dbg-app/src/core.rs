//! 核心：页面和它们的状态。
//!
//! 全部状态归一个任务独占，谁都不加锁。外壳经本地接口发来的东西排成消息送到这里，
//! 连接那一头读到的字节也送到这里，再由这里分发给各个外壳。

use std::collections::HashMap;

use bytes::Bytes;
use dbg_core::hex::{parse_hex_text, to_hex_display};
use dbg_core::tap::ByteTap;
use dbg_core::wire::{
    Frame, PageId, PageInfo, PagesResult, RecvParams, RecvResult, Request, Response, SendParams,
    SendResult,
};
use dbg_transport::{Event, Spec};
use serde_json::json;
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;

/// 核心收消息的队列有多长。满了的发送方等着，外壳和连接那边自然慢下来。
const TO_CORE_CAPACITY: usize = 256;

/// 外壳的编号，实例内不重复。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ShellId(pub u64);

/// 送给核心的一条消息。
#[derive(Debug)]
pub enum ToCore {
    /// 某个页面的连接接通了，之后往它的连接写字节用 `writer`。
    BoardOpen {
        page: PageId,
        writer: mpsc::UnboundedSender<Bytes>,
    },
    /// 某个页面的连接收到了字节。
    BoardData { page: PageId, data: Bytes },
    /// 某个页面的连接断了，或者根本没接通。
    BoardClosed { page: PageId, reason: String },
    /// 一个外壳握完手了，从这一刻起页面新到的字节都发给它。
    ShellJoined {
        shell: ShellId,
        out: mpsc::UnboundedSender<ToShell>,
    },
    /// 一个外壳断开了。
    ShellLeft { shell: ShellId },
    /// 外壳往某个页面的连接写字节。
    ShellInput { page: PageId, data: Bytes },
    /// 外壳调用一个方法，答案从 `reply` 回去。
    Request {
        shell: ShellId,
        request: Request,
        reply: oneshot::Sender<Response>,
    },
}

/// 送给外壳的东西。
#[derive(Debug)]
pub enum ToShell {
    /// 页面字节流的一帧。
    Stream(Frame),
    /// 一条 JSON 文本，是一次方法调用的回答。
    Text(String),
}

/// 往核心送消息的把手。能克隆，外壳和连接各拿一份。
#[derive(Debug, Clone)]
pub struct CoreHandle {
    tx: mpsc::Sender<ToCore>,
}

impl CoreHandle {
    pub async fn send(&self, message: ToCore) {
        // 核心退出后没人收，消息丢掉就是了。
        let _ = self.tx.send(message).await;
    }

    /// 调一个方法，等核心回答。
    pub async fn request(&self, shell: ShellId, request: Request) -> Response {
        let (reply, answer) = oneshot::channel();
        self.send(ToCore::Request {
            shell,
            request,
            reply,
        })
        .await;
        answer.await.unwrap_or_else(|_| {
            Response::error(None, "核心已经退出，没有回答。请重新启动 debug-port。")
        })
    }
}

/// 跑起来的核心：消息循环的任务，加上每个页面连接的任务。只能经 [`CoreHandle`] 送消息进来，
/// 关掉时连接跟着收尾。
pub struct RunningCore {
    handle: CoreHandle,
    task: JoinHandle<()>,
    connections: Vec<JoinHandle<()>>,
}

impl RunningCore {
    /// 起核心，并让每个页面去连板子。
    pub fn start(pages: Vec<(PageId, Spec)>) -> Self {
        let (tx, rx) = mpsc::channel(TO_CORE_CAPACITY);
        let handle = CoreHandle { tx };
        let (core, connections) = Core::start(pages, handle.clone());
        let task = tokio::spawn(core.run(rx));
        RunningCore {
            handle,
            task,
            connections,
        }
    }

    pub fn handle(&self) -> CoreHandle {
        self.handle.clone()
    }

    /// 停掉核心和所有连接。任务被直接掐断，连接手里的串口和套接字随之关掉。
    pub fn abort(&mut self) {
        self.task.abort();
        for connection in &self.connections {
            connection.abort();
        }
        self.connections.clear();
    }
}

impl Drop for RunningCore {
    fn drop(&mut self) {
        self.abort();
    }
}

struct Page {
    id: PageId,
    /// `serial` 或 `ssh`。
    conn_type: &'static str,
    /// 连的是什么：串口设备路径，或 `主机:端口`。
    target: String,
    /// 字节流到目前一共收了多少字节，也是下一段的起点偏移。
    stream_len: u64,
    /// 往连接里写字节的通道。没连上时是空的。
    writer: Option<mpsc::UnboundedSender<Bytes>>,
}

struct Shell {
    id: ShellId,
    out: mpsc::UnboundedSender<ToShell>,
    /// 每个页面一份读游标：`recv` 只给这个外壳上次没读过的。
    taps: HashMap<PageId, ByteTap>,
}

/// 核心：页面和连上来的外壳。只能经 [`CoreHandle`] 送消息进来。
pub struct Core {
    /// 页面在 `pages` 里的位置就是它的编号：`gui:0` 是第一个。
    pages: Vec<Page>,
    shells: Vec<Shell>,
}

impl Core {
    /// 起核心的任务，并让每个页面去连板子。
    fn start(pages: Vec<(PageId, Spec)>, handle: CoreHandle) -> (Self, Vec<JoinHandle<()>>) {
        let mut core = Core::new();
        let connections = pages
            .into_iter()
            .map(|(page, spec)| {
                let (conn_type, target) = describe(&spec);
                core.pages.push(Page {
                    id: page,
                    conn_type,
                    target,
                    stream_len: 0,
                    writer: None,
                });
                spawn_connection(page, spec, handle.clone())
            })
            .collect();
        (core, connections)
    }

    fn new() -> Self {
        Core {
            pages: Vec::new(),
            shells: Vec::new(),
        }
    }

    async fn run(mut self, mut rx: mpsc::Receiver<ToCore>) {
        while let Some(message) = rx.recv().await {
            self.handle(message);
        }
    }

    fn handle(&mut self, message: ToCore) {
        match message {
            ToCore::BoardOpen { page, writer } => {
                if let Some(page) = self.page_mut(page) {
                    page.writer = Some(writer);
                }
            }
            ToCore::BoardData { page, data } => self.on_board_data(page, data),
            ToCore::BoardClosed { page, reason } => {
                if let Some(page) = self.page_mut(page) {
                    page.writer = None;
                }
                tracing::warn!(page = page.0, reason, "页面的连接结束了");
            }
            ToCore::ShellJoined { shell, out } => self.shells.push(Shell {
                id: shell,
                out,
                taps: HashMap::new(),
            }),
            ToCore::ShellLeft { shell } => self.shells.retain(|s| s.id != shell),
            ToCore::ShellInput { page, data } => {
                if let Some(writer) = self.page_mut(page).and_then(|page| page.writer.as_ref()) {
                    let _ = writer.send(data);
                }
            }
            ToCore::Request {
                shell,
                request,
                reply,
            } => {
                let _ = reply.send(self.dispatch(shell, request));
            }
        }
    }

    fn page_mut(&mut self, id: PageId) -> Option<&mut Page> {
        self.pages.iter_mut().find(|page| page.id == id)
    }

    /// 页面新到了字节：记下它落在字节流的什么位置，再推给每个外壳。
    fn on_board_data(&mut self, id: PageId, data: Bytes) {
        let Some(page) = self.page_mut(id) else {
            return;
        };
        let offset = page.stream_len;
        page.stream_len += data.len() as u64;
        // 外壳的读游标也喂上，`recv` 从这里取。
        for shell in &mut self.shells {
            shell.taps.entry(id).or_default().feed(&data);
        }
        let frame = Frame::Stream {
            page: id,
            offset,
            data,
        };

        self.shells
            .retain(|shell| shell.out.send(ToShell::Stream(frame.clone())).is_ok());
    }

    /// 外壳调用的方法。名字和语义沿用旧版 `ipc.py`。
    fn dispatch(&mut self, shell: ShellId, request: Request) -> Response {
        // 没给参数按空对象对待。
        let params = if request.params.is_null() {
            json!({})
        } else {
            request.params
        };
        match request.method.as_str() {
            "ping" => Response::ok(request.id, json!({ "pong": true })),
            "pages" => self.list_pages(request.id),
            "send" => self.send(request.id, params),
            "recv" => self.recv(shell, request.id, params),
            other => Response::error(
                request.id,
                format!(
                    "未知方法: {other:?}(pages/send/recv/screen/connect/new_page/close_page/log/ping)"
                ),
            ),
        }
    }

    fn list_pages(&self, id: Option<u64>) -> Response {
        let pages = self
            .pages
            .iter()
            .enumerate()
            .map(|(index, page)| PageInfo {
                id: page_ref(index),
                title: page.target.clone(),
                plugin: "terminal".to_owned(),
                connected: page.writer.is_some(),
                conn_type: page.conn_type.to_owned(),
                target: page.target.clone(),
                charset: "utf-8".to_owned(),
                supported: vec!["send".to_owned(), "recv".to_owned()],
            })
            .collect();
        to_response(id, PagesResult { pages })
    }

    fn send(&mut self, id: Option<u64>, params: serde_json::Value) -> Response {
        let params: SendParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("send 的参数不对：{error}")),
        };
        let page = match self.page_by_ref(&params.page) {
            Some(page) => page,
            None => return Response::error(id, format!("没有这样的页面: {}", params.page)),
        };
        if page.writer.is_none() {
            return Response::error(id, format!("{} 没有连接", params.page));
        }
        let data: Vec<u8> = match (params.text.as_deref(), params.hex.as_deref()) {
            (Some(_), Some(_)) | (None, None) => {
                return Response::error(id, "text 和 hex 必须二选一");
            }
            (Some(text), None) => text.as_bytes().to_vec(),
            (None, Some(hex)) => match parse_hex_text(hex) {
                Ok(bytes) => bytes,
                Err(error) => return Response::error(id, error),
            },
        };
        // 补一个回车：等同按一次 Enter，只发 \r。伪终端的行规程自己把它转成换行，
        // 补 \r\n 就多出一个空行（旧版 ipc.py 的注释原话）。M0 的页面都是终端页。
        let mut data = data;
        if params.append_newline {
            data.extend_from_slice(b"\r");
        }
        // `page` 借着 `self.pages`，先把要用的拿出来再写。
        let writer = page.writer.clone().expect("上面查过有连接");
        let sent = data.len();
        // 写不进去说明连接刚好断了，这不是成功，别骗调用方。
        if writer.send(Bytes::from(data)).is_err() {
            return Response::error(id, format!("{} 的连接刚好断了，没发出去", params.page));
        }
        to_response(
            id,
            SendResult {
                sent,
                note: "字节已按键盘输入写入连接".to_owned(),
            },
        )
    }

    fn recv(&mut self, shell: ShellId, id: Option<u64>, params: serde_json::Value) -> Response {
        let params: RecvParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("recv 的参数不对：{error}")),
        };
        if params.clean {
            return Response::error(id, "clean 还没有做，M5 再加");
        }
        let Some(index) = self.index_of(&params.page) else {
            return Response::error(id, format!("没有这样的页面: {}", params.page));
        };
        // 页面自己带着页号，别在这里再编一次“gui:N 是 N+1”。
        let page_id = self.pages[index].id;
        let Some(tap) = self
            .shells
            .iter_mut()
            .find(|s| s.id == shell)
            .map(|s| s.taps.entry(page_id).or_default())
        else {
            return Response::error(id, "这个外壳已经断开了");
        };
        let data = if params.peek {
            tap.peek(params.max_bytes)
        } else {
            tap.take(params.max_bytes)
        };
        to_response(
            id,
            RecvResult {
                text: String::from_utf8_lossy(data).into_owned(),
                hex: to_hex_display(data),
                bytes: data.len(),
                pending: tap.pending(),
                conn_id: params.page,
            },
        )
    }

    /// 按 `gui:N` 找页面。
    fn page_by_ref(&mut self, page_ref: &str) -> Option<&mut Page> {
        self.index_of(page_ref).map(|index| &mut self.pages[index])
    }

    fn index_of(&self, page_ref: &str) -> Option<usize> {
        let index = page_ref.strip_prefix("gui:")?.parse::<usize>().ok()?;
        (index < self.pages.len()).then_some(index)
    }
}

/// 第 `index` 个页面在方法参数里的写法。
fn page_ref(index: usize) -> String {
    format!("gui:{index}")
}

/// 结果能转成 JSON 就包成回答。
fn to_response<T: serde::Serialize>(id: Option<u64>, result: T) -> Response {
    match serde_json::to_value(result) {
        Ok(value) => Response::ok(id, value),
        Err(error) => Response::error(id, format!("结果转不成 JSON：{error}")),
    }
}

/// 一条连接的种类和它连的是什么，给 `pages` 用。名字照旧版 NetManager 的模式。
fn describe(spec: &Spec) -> (&'static str, String) {
    match spec {
        Spec::Serial(serial) => ("serial", serial.port.clone()),
        Spec::Ssh(ssh) => ("ssh", format!("{}:{}", ssh.host, ssh.port)),
        Spec::TcpServer(net) => ("tcp-server", format!("{}:{}", net.host, net.port)),
        Spec::TcpClient(net) => ("tcp-client", format!("{}:{}", net.host, net.port)),
        Spec::Udp(net) => ("udp", format!("{}:{}", net.host, net.port)),
    }
}

/// 打开一条连接，然后守着它：事件流里的数据事件交给核心，核心要写的字节写进连接。
/// 连接废了（错误事件）或者主动关掉了，就告诉核心一声。
fn spawn_connection(page: PageId, spec: Spec, core: CoreHandle) -> JoinHandle<()> {
    tokio::spawn(async move {
        // TCP Client 是唯一异步建立的连接：打开先返回，握手成功才告诉核心，
        // 页面的「连接中…」就挂在这一段（旧版 established 信号的实物）。其余
        // 四种打开返回时就已经建立。
        let connecting = matches!(spec, Spec::TcpClient(_));
        let mut connection = match dbg_transport::open(spec).await {
            Ok(connection) => connection,
            Err(error) => {
                tracing::warn!(page = page.0, %error, "页面的连接打不开");
                core.send(ToCore::BoardClosed {
                    page,
                    reason: error.to_string(),
                })
                .await;
                return;
            }
        };

        let (writer, mut writes) = mpsc::unbounded_channel::<Bytes>();
        let mut writer = Some(writer);
        // 打开即建立的四种，这一刻就告诉核心。
        if !connecting && let Some(writer) = writer.take() {
            core.send(ToCore::BoardOpen { page, writer }).await;
        }

        loop {
            tokio::select! {
                event = connection.event() => match event {
                    // 不会再来事件了：错误早在事件里报过，或者这是主动关闭。
                    None => break,
                    Some(Event::Data { data, .. }) => {
                        core.send(ToCore::BoardData { page, data }).await;
                    }
                    Some(Event::Established) => {
                        // TCP Client 连上了：「连接中…」到此结束。
                        if let Some(writer) = writer.take() {
                            core.send(ToCore::BoardOpen { page, writer }).await;
                        }
                    }
                    // 客户端列表变化是 M3 页面会话的事，这里只把信息带上。
                    Some(Event::ClientsChanged { .. }) => {}
                    Some(Event::Error { reason }) => {
                        // 旧版语义：致命错误，主窗口收到就关连接。
                        core.send(ToCore::BoardClosed { page, reason }).await;
                        break;
                    }
                },
                written = writes.recv() => {
                    let Some(data) = written else {
                        // 核心没了，这条连接也不用守了。
                        break;
                    };
                    // 冲一下，保证这一段马上发出去。写失败不在这一步上报：连接废了
                    // 会发错误事件，从上面那个分支走出去，只报一次。
                    let _ = connection.send(&data, None).await;
                }
            }
        }
    })
}
