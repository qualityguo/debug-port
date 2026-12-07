//! 核心：页面会话和它们的状态。
//!
//! 全部状态归一个任务独占，谁都不加锁。外壳经本地接口发来的东西排成消息送到这里，
//! 连接那一头读到的字节也送到这里，再由这里分发给各个外壳。
//!
//! 页面的编号有两套，别混：
//!
//! - **引用**（`gui:N`）按位置编，方法参数用它，`close_page` 之后余下的页面往前移
//!   （旧版约定）。
//! - **流帧头上的页号**是位置 + 1（0 是核心自留的，界面按这个换算）。核心内部路由
//!   用会话自己的稳定键（[`PageKey`]），三套换算只在无关页关闭时才恰好相等。

use std::collections::HashMap;

use bytes::Bytes;
use dbg_core::hex::to_hex_display;
use dbg_core::tap::ByteTap;
use dbg_core::wire::{
    ClearScreenParams, ClosePageParams, ClosePageResult, ConnectParams, DisconnectClientParams,
    DisconnectClientResult, Frame, NewPageParams, NewPageResult, PageId, PagesResult, ReadAtParams,
    ReadAtResult, RecvParams, RecvResult, Request, Response, ScreenParams, SendParams,
    SetTermSizeParams,
};
use dbg_transport::Spec;
use serde_json::{Value, json};
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;

use crate::page::{ConnMsg, PageCommand, PageKey, PageKind, PageSession, SrMode, TermMode};

/// 核心收消息的队列有多长。满了的发送方等着，外壳和连接那边自然慢下来。
const TO_CORE_CAPACITY: usize = 256;

/// 扣着没答的 connect：连接事件到了再拿页面信息回答（同步建立的连接，
/// 回答里已打开/已关闭得是事实，旧版开关的动作完成才回话）。
struct PendingConnect {
    key: PageKey,
    id: Option<u64>,
    page_ref: String,
    reply: oneshot::Sender<Response>,
}

/// 外壳的编号，实例内不重复。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct ShellId(pub u64);

/// 送给核心的一条消息。
#[derive(Debug)]
pub enum ToCore {
    /// 某个页面的连接接通了，之后往它的连接写字节用 `writer`。`page` 是会话的稳定键。
    BoardOpen {
        page: PageKey,
        writer: mpsc::UnboundedSender<ConnMsg>,
    },
    /// 某个页面的连接收到了字节。
    BoardData { page: PageKey, data: Bytes },
    /// 某个页面的连接断了，或者根本没接通。带原因。
    BoardError { page: PageKey, reason: String },
    /// TCP Server 页的客户端列表变了，带当前的存活客户端。
    BoardClients { page: PageKey, clients: Vec<String> },
    /// 一个外壳握完手了，从这一刻起页面新到的字节都发给它。
    ShellJoined {
        shell: ShellId,
        out: mpsc::UnboundedSender<ToShell>,
    },
    /// 一个外壳断开了。
    ShellLeft { shell: ShellId },
    /// 外壳往某个页面写字节（写入帧）。页号按位置编（页号 = 位置 + 1）。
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
    /// 一条二进制帧：页面的字节流，或终端页的清屏通知。
    Frame(Frame),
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

/// 跑起来的核心：消息循环的任务，页面会话都在它怀里。只能经 [`CoreHandle`] 送消息进来，
/// 关掉时会话跟着收尾，连接手里的串口和套接字随之关掉。
pub struct RunningCore {
    handle: CoreHandle,
    task: JoinHandle<()>,
}

impl RunningCore {
    /// 起核心，并让每个页面去连板子。
    pub fn start(pages: Vec<Spec>) -> Self {
        let (tx, rx) = mpsc::channel(TO_CORE_CAPACITY);
        let handle = CoreHandle { tx };
        let core = Core::with_startup_pages(pages, handle.clone());
        let task = tokio::spawn(core.run(rx));
        RunningCore { handle, task }
    }

    pub fn handle(&self) -> CoreHandle {
        self.handle.clone()
    }

    /// 停掉核心。任务被直接掐断，会话随之丢掉，连接手里的串口和套接字跟着关掉。
    pub fn abort(&mut self) {
        self.task.abort();
    }
}

impl Drop for RunningCore {
    fn drop(&mut self) {
        self.abort();
    }
}

struct Shell {
    id: ShellId,
    out: mpsc::UnboundedSender<ToShell>,
    /// 每个页面一份读游标（按会话的稳定键记账）：`recv` 只给这个外壳上次没读过的。
    taps: HashMap<PageKey, ByteTap>,
}

/// 核心：页面会话和连上来的外壳。只能经 [`CoreHandle`] 送消息进来。
struct Core {
    /// 页面在 `pages` 里的位置就是它的引用：`gui:0` 是第一个。
    pages: Vec<PageSession>,
    shells: Vec<Shell>,
    /// 扣着没答的 connect。
    pending_connects: Vec<PendingConnect>,
    /// 每个种类开过几个页面，命名用（旧版 `_counters`）。
    counters: HashMap<&'static str, usize>,
    /// 下一个页面会话的稳定键。
    next_key: u32,
    /// 自己的把手，`connect` 要用它开连接。
    handle: CoreHandle,
}

impl Core {
    /// 起核心，并让每个页面去连板子。
    fn with_startup_pages(pages: Vec<Spec>, handle: CoreHandle) -> Self {
        let mut core = Core::new(handle);
        for spec in pages {
            core.open_startup_page(spec);
        }
        core
    }

    fn new(handle: CoreHandle) -> Self {
        Core {
            pages: Vec::new(),
            shells: Vec::new(),
            pending_connects: Vec::new(),
            counters: HashMap::new(),
            next_key: 1,
            handle,
        }
    }

    /// 启动配置的一个页面：种类按连接的样子定，开好就去连。
    fn open_startup_page(&mut self, spec: Spec) {
        let kind = PageKind::from_startup_spec(&spec);
        let title = self.next_title(kind.key(), kind.title_root());
        let key = PageKey(self.next_key);
        self.next_key += 1;
        let mut session = PageSession::new(key, kind, title);
        // 启动页一上来就连（旧版开窗即恢复各页面的连接）。第一次打开算换目标，
        // 屏幕清过这件事看一眼摘掉：此刻还没有外壳，广播是空操作。
        if let Err(error) = session.open_connection(&self.handle) {
            tracing::warn!(page = key.0, %error, "页面的连接开不了");
        }
        let _ = session.take_screen_cleared();
        self.pages.push(session);
    }

    /// 按种类依次命名：第一个叫词根，之后带序号（旧版 add_page：收发、收发 2、终端、终端 2）。
    fn next_title(&mut self, key: &'static str, root: &str) -> String {
        let counter = self.counters.entry(key).or_insert(0);
        *counter += 1;
        let n = *counter;
        if n == 1 {
            root.to_owned()
        } else {
            format!("{root} {n}")
        }
    }

    async fn run(mut self, mut rx: mpsc::Receiver<ToCore>) {
        while let Some(message) = rx.recv().await {
            self.handle_message(message);
        }
    }

    fn handle_message(&mut self, message: ToCore) {
        match message {
            ToCore::BoardOpen { page, writer } => {
                if let Some(session) = self.session_mut(page) {
                    session.note_open(writer);
                }
                // 连接开好了，等它开好的 connect 就有答案了。
                self.settle_connects(page);
            }
            ToCore::BoardData { page, data } => self.on_board_data(page, data),
            ToCore::BoardError { page, reason } => {
                if let Some(session) = self.session_mut(page) {
                    session.note_closed(reason.clone());
                }
                // 没接通也算有答案：照旧版，错误报出来，页面信息里如实写。
                self.settle_connects(page);
                tracing::warn!(page = page.0, reason, "页面的连接结束了");
            }
            ToCore::BoardClients { page, clients } => {
                if let Some(session) = self.session_mut(page) {
                    session.set_clients(clients);
                }
            }
            ToCore::ShellJoined { shell, out } => self.shells.push(Shell {
                id: shell,
                out,
                taps: HashMap::new(),
            }),
            ToCore::ShellLeft { shell } => self.shells.retain(|s| s.id != shell),
            ToCore::ShellInput { page, data } => {
                // 写入帧的页号按位置编：页号 = 位置 + 1。
                let index = match page.0.checked_sub(1) {
                    Some(position) => position as usize,
                    None => return,
                };
                if let Some(session) = self.pages.get_mut(index) {
                    session.write(data);
                }
            }
            ToCore::Request {
                shell,
                request,
                reply,
            } => {
                // connect 可能要等连接事件才有答案，回答由 dispatch 自己发。
                self.dispatch(shell, request, reply);
            }
        }
    }

    fn session_mut(&mut self, key: PageKey) -> Option<&mut PageSession> {
        self.pages.iter_mut().find(|session| session.key() == key)
    }

    /// 页面新到了字节：记下它落在字节流的什么位置，喂给各外壳的读游标，
    /// 再推给每个外壳。终端页的屏幕也吃同一份字节流（核心里的那一份）。
    fn on_board_data(&mut self, key: PageKey, data: Bytes) {
        let Some(index) = self.pages.iter().position(|session| session.key() == key) else {
            return;
        };
        let offset = self.pages[index].stream.feed(&data);
        // 外壳的读游标也喂上，`recv` 从这里取。
        for shell in &mut self.shells {
            shell.taps.entry(key).or_default().feed(&data);
        }
        // 屏幕状态不影响字节流本身：游标、read_at 补字节照常。
        self.pages[index].note_data(&data);
        // 流帧头上的页号按位置编：页号 = 位置 + 1。
        let frame = Frame::Stream {
            page: PageId(index as u32 + 1),
            offset,
            data,
        };

        self.shells
            .retain(|shell| shell.out.send(ToShell::Frame(frame.clone())).is_ok());
    }

    /// 屏幕清了：给每个外壳发一条清屏帧（页号照流帧的编法：位置 + 1）。
    /// 字节流不动，这只是屏幕状态的通知。
    fn broadcast_screen_clear(&mut self, key: PageKey) {
        let Some(index) = self.pages.iter().position(|session| session.key() == key) else {
            return;
        };
        let frame = Frame::Clear {
            page: PageId(index as u32 + 1),
        };
        self.shells
            .retain(|shell| shell.out.send(ToShell::Frame(frame.clone())).is_ok());
    }

    /// 外壳调用的方法。名字和语义沿用旧版 `ipc.py`。
    fn dispatch(&mut self, shell: ShellId, request: Request, reply: oneshot::Sender<Response>) {
        // 没给参数按空对象对待。
        let params = if request.params.is_null() {
            json!({})
        } else {
            request.params
        };
        let id = request.id;
        let answer = match request.method.as_str() {
            "ping" => Response::ok(id, json!({ "pong": true, "gui": true })),
            "pages" => self.list_pages(id),
            "send" => self.send(id, params),
            "recv" => self.recv(shell, id, params),
            "screen" => self.screen(id, params),
            "clear_screen" => self.clear_screen(id, params),
            "set_term_size" => self.set_term_size(id, params),
            "connect" => return self.connect(id, params, reply),
            "new_page" => self.new_page(id, params),
            "close_page" => self.close_page(id, params),
            "read_at" => self.read_at(id, params),
            "disconnect_client" => self.disconnect_client(id, params),
            other => Response::error(
                id,
                format!(
                    "未知方法: '{other}'(pages/send/recv/screen/clear_screen/set_term_size/connect/new_page/close_page/read_at/disconnect_client/ping)"
                ),
            ),
        };
        let _ = reply.send(answer);
    }

    /// 找页面（旧版 `ipc.py` 的 `_find_page`：id 形状、序号、范围各说各的错）。
    fn find_page(&self, page_ref: &str) -> Result<usize, String> {
        let Some(rest) = page_ref.strip_prefix("gui:") else {
            return Err(format!(
                "GUI 页面 id 应为 'gui:<序号>',收到: '{page_ref}'(用 transport_list 查询)"
            ));
        };
        let Ok(index) = rest.parse::<usize>() else {
            return Err(format!("页面序号非法: '{page_ref}'"));
        };
        if index >= self.pages.len() {
            return Err(format!(
                "页面不存在: {page_ref}(共 {} 个页面)",
                self.pages.len()
            ));
        }
        Ok(index)
    }

    fn list_pages(&self, id: Option<u64>) -> Response {
        let pages = self
            .pages
            .iter()
            .enumerate()
            .map(|(index, session)| session.info(page_ref(index)))
            .collect();
        to_response(id, PagesResult { pages })
    }

    /// `send`：类型化命令，按页面种类分发（终端页是键入；收发页给错就报错）。
    fn send(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: SendParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("send 的参数不对：{error}")),
        };
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => return Response::error(id, error),
        };
        match self.pages[index].command(PageCommand::Send(params), &page_ref(index)) {
            Ok(result) => Response::ok(id, result),
            Err(error) => Response::error(id, error),
        }
    }

    /// `screen`：读页面当前的屏幕内容。终端页是核心里的仿真屏幕（类型化命令，
    /// 按页面种类分发）；收发页的半边随票 13 落。
    fn screen(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: ScreenParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("screen 的参数不对：{error}")),
        };
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => return Response::error(id, error),
        };
        match self.pages[index].command(PageCommand::Screen, &page_ref(index)) {
            Ok(result) => Response::ok(id, result),
            Err(error) => Response::error(id, error),
        }
    }

    /// `clear_screen`：清空终端页的核心屏幕。已订阅外壳同步收到清屏帧
    /// （界面照着清自己的显示，人和 AI 看到同一份）；字节流不动。
    fn clear_screen(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: ClearScreenParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("clear_screen 的参数不对：{error}")),
        };
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => return Response::error(id, error),
        };
        let key = self.pages[index].key();
        match self.pages[index].command(PageCommand::ClearScreen(params), &page_ref(index)) {
            Ok(result) => {
                // 命令真清了屏幕才广播；通知走在回答前面，外壳先清再收到回话。
                if self.pages[index].take_screen_cleared() {
                    self.broadcast_screen_clear(key);
                }
                Response::ok(id, result)
            }
            Err(error) => Response::error(id, error),
        }
    }

    /// `set_term_size`：终端行列同步（界面把算好的行列报上来）。行列写进核心
    /// 屏幕尺寸；SSH 连接经 08 的 resize 控制操作同步远端伪终端。
    fn set_term_size(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: SetTermSizeParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("set_term_size 的参数不对：{error}")),
        };
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => return Response::error(id, error),
        };
        match self.pages[index].command(PageCommand::SetTermSize(params), &page_ref(index)) {
            Ok(result) => Response::ok(id, result),
            Err(error) => Response::error(id, error),
        }
    }

    fn recv(&mut self, shell: ShellId, id: Option<u64>, params: Value) -> Response {
        let params: RecvParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("recv 的参数不对：{error}")),
        };
        if params.clean {
            return Response::error(id, "clean 还没有做，M5 再加");
        }
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => return Response::error(id, error),
        };
        let key = self.pages[index].key();
        let Some(tap) = self
            .shells
            .iter_mut()
            .find(|s| s.id == shell)
            .map(|s| s.taps.entry(key).or_default())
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

    /// `connect`：连接开关的全语义。返回切完之后的页面信息，`id` 照参数的写法。
    ///
    /// 旧版的连接开关在四种同步建立的连接上是打开动作完成才回来的（串口是
    /// 同步打开，回答里 connected 已经是真的），只有 TCP Client 打开立即返回。
    /// 这里照这个语义：同步建立的 connect 扣下回答，等连接事件来了再答；
    /// TCP Client 的马上答「连接中」。
    fn connect(&mut self, id: Option<u64>, params: Value, reply: oneshot::Sender<Response>) {
        let params: ConnectParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => {
                let _ = reply.send(Response::error(id, format!("connect 的参数不对：{error}")));
                return;
            }
        };
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => {
                let _ = reply.send(Response::error(id, error));
                return;
            }
        };
        // 同一页面上还欠着的 connect 先按现状回答，别压着旧问题。
        self.settle_connects(self.pages[index].key());
        let key = self.pages[index].key();
        let opened = self.pages[index].connect(&params, &self.handle);
        // 换目标重开清了屏幕的话，先广播清屏通知再回答（外壳先清再收到回话）。
        if self.pages[index].take_screen_cleared() {
            self.broadcast_screen_clear(key);
        }
        match opened {
            Err(error) => {
                let _ = reply.send(Response::error(id, error));
            }
            Ok(false) => {
                // 马上能答的：开关动作已经翻完（关闭、TCP Client 的打开），拿现状回答。
                let info = self.pages[index].info(params.page.clone());
                let _ = reply.send(Response::ok(id, serde_json::to_value(info).unwrap()));
            }
            Ok(true) => {
                self.pending_connects.push(PendingConnect {
                    key,
                    id,
                    page_ref: params.page,
                    reply,
                });
            }
        }
    }

    /// 某个页面的连接事件到了，把它欠着的 connect 都答掉：拿着此刻的页面信息回答。
    fn settle_connects(&mut self, key: PageKey) {
        let mut rest = Vec::new();
        std::mem::swap(&mut rest, &mut self.pending_connects);
        for pending in rest {
            if pending.key != key {
                self.pending_connects.push(pending);
                continue;
            }
            let index = match self.find_page(&pending.page_ref) {
                Ok(index) => index,
                // 页面被关了：按现状如实回答。
                Err(_) => self.pages.len(),
            };
            let info = match self.pages.get(index) {
                Some(session) => session.info(pending.page_ref),
                None => {
                    let _ = pending.reply.send(Response::error(
                        pending.id,
                        format!(
                            "页面不存在: {}(共 {} 个页面)",
                            pending.page_ref,
                            self.pages.len()
                        ),
                    ));
                    continue;
                }
            };
            let _ = pending.reply.send(Response::ok(
                pending.id,
                serde_json::to_value(info).unwrap(),
            ));
        }
    }

    /// `new_page`：开一个新页面。默认种类是收发页（旧版取第一个插件），
    /// 按种类依次命名；指令页不在迁移范围，明确拒绝。
    fn new_page(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: NewPageParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("new_page 的参数不对：{error}")),
        };
        if params.plugin.as_deref() == Some("protocol") {
            return Response::error(id, "指令页不在迁移范围（旧版的指令页不迁）");
        }
        let kind = match params.plugin.as_deref().unwrap_or("send_receive") {
            "send_receive" => PageKind::SendReceive {
                mode: SrMode::Serial,
                serial: Default::default(),
            },
            "terminal" => PageKind::Terminal {
                serial: Default::default(),
                ssh: Default::default(),
                mode: TermMode::Serial,
                term: Box::default(),
            },
            other => {
                return Response::error(
                    id,
                    format!("未知插件: '{other}'(可选: ['send_receive', 'terminal'])"),
                );
            }
        };
        let title = self.next_title(kind.key(), kind.title_root());
        let key = PageKey(self.next_key);
        self.next_key += 1;
        // 新页面不自动连（旧版 add_page 也只是把页面开出来）。
        self.pages.push(PageSession::new(key, kind, title));
        let index = self.pages.len() - 1;
        let result = NewPageResult {
            page: self.pages[index].info(page_ref(index)),
            hint: "send/recv/wait_for/screen/log_export 都用这个 gui: id".to_owned(),
        };
        to_response(id, result)
    }

    /// `close_page`：关掉一个页面。页号不存在报错（附录 C 第 13 条的行为修正：
    /// 旧版这里直接崩）。连接随会话收尾；余下的页面按位置重新编号，引用前移。
    fn close_page(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: ClosePageParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("close_page 的参数不对：{error}")),
        };
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => return Response::error(id, error),
        };
        // 页面没了，欠着的 connect 也到头了：按现状答掉（会答「页面不存在」）。
        let key = self.pages[index].key();
        let session = self.pages.remove(index);
        self.settle_connects(key);
        let result = ClosePageResult {
            closed: params.page,
            title: session.title().to_owned(),
            had_connection: session.is_open(),
            remaining: self.pages.len(),
        };
        to_response(id, result)
    }

    /// `read_at`：从页面的字节流里按偏移补一段字节。外壳从流帧的偏移里发现缺口
    /// 就从这里补，不静默丢字节。
    fn read_at(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: ReadAtParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("read_at 的参数不对：{error}")),
        };
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => return Response::error(id, error),
        };
        let (offset, bytes) = self.pages[index]
            .stream
            .read_at(params.offset, params.max_bytes);
        to_response(
            id,
            ReadAtResult {
                offset,
                text: String::from_utf8_lossy(bytes).into_owned(),
                hex: to_hex_display(bytes),
                bytes: bytes.len(),
            },
        )
    }

    /// `disconnect_client`：断开 TCP Server 页的客户端。空串 = 全部，
    /// 断不存在的对端不出错。
    fn disconnect_client(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: DisconnectClientParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => {
                return Response::error(id, format!("disconnect_client 的参数不对：{error}"));
            }
        };
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => return Response::error(id, error),
        };
        let session = &mut self.pages[index];
        session.disconnect_client(&params.peer);
        to_response(
            id,
            DisconnectClientResult {
                clients: session.clients().to_vec(),
            },
        )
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
