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
//!   「key → 页号」的换算收在 [`crate::page_ref`]，核心别处不再手写。

use std::collections::HashMap;
use std::time::Duration;

use bytes::Bytes;
use dbg_core::charset::CharsetDecoder;
use dbg_core::hex::to_hex_display;
use dbg_core::scrub::LogScrubber;
use dbg_core::tap::ByteTap;
use dbg_core::wire::{
    AddressesResult, AiWriteAllowedResult, ApprovalChoice, ClearCountersParams,
    ClearExemptionsParams, ClearExemptionsResult, ClearScreenParams, ClosePageParams,
    ClosePageResult, ConnectParams, CoreEvent, DirEntry, DisconnectClientParams,
    DisconnectClientResult, ExemptionsResult, Frame, ListDirParams, ListDirResult, LogParams,
    NewPageParams, NewPageResult, PageId, PageState, PagesResult, PendingApprovalInfo,
    PendingApprovalsResult, ReadAtParams, ReadAtResult, RecordParams, RecvParams, RecvResult,
    ReorderPagesParams, ReorderPagesResult, Request, ResolveApprovalParams, ResolveApprovalResult,
    Response, ScreenParams, SelectPathParams, SendParams, SendResult, SerialPortInfo,
    SerialPortsResult, SetAiWriteAllowedParams, SetSettingsParams, SetTermSizeParams,
    SettingsResult, Theme, ThemeResult, UpdateOptionsParams,
};
use dbg_transport::Spec;
use serde_json::{Value, json};
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;

use crate::page::{
    ConnMsg, PageCommand, PageKey, PageKind, PageSession, SendReceiveMode, TermMode, WriteSource,
};
use crate::page_ref::{FramePage, frame_page_of};

/// AI 写的审批超时（票 ai-operation-modes/01）：命中审批的写扣这么久没人批就
/// 视同拒绝落拒。真实进程固定两分钟；测试的改短开关在 `testutil.rs`
/// （testutil 特性下 [`Core::approval_timeout`] 才读环境变量，生产路径不碰环境）。
const DEFAULT_APPROVAL_TIMEOUT: Duration = Duration::from_secs(120);

/// 生效的审批超时：生产构建就是 [`DEFAULT_APPROVAL_TIMEOUT`]；testutil 特性
/// （只有测试开）下先问 `testutil::approval_timeout_from_env` 的测试开关。
fn approval_timeout() -> Duration {
    #[cfg(feature = "testutil")]
    if let Some(shorter) = crate::testutil::approval_timeout_from_env() {
        return shorter;
    }
    DEFAULT_APPROVAL_TIMEOUT
}

/// 核心收消息的队列有多长。满了的发送方等着，外壳和连接那边自然慢下来。
const TO_CORE_CAPACITY: usize = 256;

/// 测试用：一个没人收消息的 [`CoreHandle`]（页面会话的 `connect` 只在开关连接时
/// 才往核心送消息，纯配置的调用用不着真的核心）。
#[cfg(test)]
pub(crate) fn test_handle() -> (CoreHandle, mpsc::Receiver<ToCore>) {
    let (tx, rx) = mpsc::channel(TO_CORE_CAPACITY);
    (CoreHandle { tx }, rx)
}

/// 一个读者的 `recv` 欠条：核心手头没数据时把它扣着，新数据到了或到点了再答。
/// 旧版是外壳每 30 毫秒轮询一次；新版等在核心这边，数据一到马上给。
struct ParkedRecv {
    shell: ShellId,
    key: PageKey,
    /// 扣条时解析好的页面写法，回答里的 `conn_id` 照它带回。
    page_ref: String,
    /// 调用的 `id`，回答原样带回。
    id: Option<u64>,
    params: RecvParams,
    reply: oneshot::Sender<Response>,
    deadline: tokio::time::Instant,
}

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

/// 外壳的种类（本地接口握手时定，票 ai-input-visibility/02）：Origin 是浏览器
/// WebSocket 必带的头，带了（`access.rs` 校验过是本工具自己的来源）就是界面外壳；
/// 不带的是 MCP 服务这类非浏览器外壳——它的「写」按 AI 对待。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ShellKind {
    /// 浏览器界面：人的键入从这里来。
    Ui,
    /// 非浏览器外壳：MCP 服务、集成测试，写路径按 AI 对待。
    Ai,
}

/// 送给核心的一条消息。
#[derive(Debug)]
pub enum ToCore {
    /// 某个页面的连接接通了，之后往它的连接写字节用 `writer`。`page` 是会话的稳定键。
    BoardOpen {
        page: PageKey,
        writer: mpsc::UnboundedSender<ConnMsg>,
    },
    /// 某个页面的连接收到了字节。`peer` 是 TCP Server/UDP 的对端（"ip:port"）。
    BoardData {
        page: PageKey,
        data: Bytes,
        peer: Option<String>,
    },
    /// 某个页面的连接断了，或者根本没接通。带原因。
    BoardError { page: PageKey, reason: String },
    /// TCP Server 页的客户端列表变了，带当前的存活客户端。
    BoardClients { page: PageKey, clients: Vec<String> },
    /// 一个外壳握完手了，从这一刻起页面新到的字节都发给它。种类是握手时定的
    /// （[`ShellKind`]），写路径拿它打来源标（票 02）。
    ShellJoined {
        shell: ShellId,
        out: mpsc::UnboundedSender<ToShell>,
        kind: ShellKind,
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
    /// 页面显示日志的增量（推送事件，不是方法回答）。
    Event(CoreEvent),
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
    task: Option<JoinHandle<()>>,
    /// 掐断核心任务用的把手（任务本身连同它的完成通知交给了监督任务）。
    abort_handle: Option<tokio::task::AbortHandle>,
}

impl RunningCore {
    /// 起核心，并让每个页面去连板子。设置从 `settings` 起，`set_settings` 写回
    /// `settings_path`（没有就只留内存）。`theme` 是进程定下的主题偏好（票 23）。
    pub fn start(
        pages: Vec<Spec>,
        settings: dbg_core::settings::Settings,
        settings_path: Option<std::path::PathBuf>,
        theme: Theme,
    ) -> Self {
        let (tx, rx) = mpsc::channel(TO_CORE_CAPACITY);
        let handle = CoreHandle { tx };
        let core = Core::with_startup_pages(pages, settings, settings_path, handle.clone(), theme);
        let task = tokio::spawn(core.run(rx));
        RunningCore {
            handle,
            task: Some(task),
            abort_handle: None,
        }
    }

    pub fn handle(&self) -> CoreHandle {
        self.handle.clone()
    }

    /// 停掉核心。任务被直接掐断，会话随之丢掉，连接手里的串口和套接字跟着关掉。
    pub fn abort(&mut self) {
        if let Some(handle) = self.abort_handle.take() {
            handle.abort();
        }
        // 还没交给监督任务时（比如 `serve` 中途失败），任务还在自己手里。
        if let Some(task) = self.task.take() {
            task.abort();
        }
    }

    /// 核心任务本身：实例的监督任务拿它等核心退出。掐断的把手留在自己手里，
    /// [`RunningCore::abort`] 在交出去之后照样管用。
    pub fn hand_over_task(&mut self) -> JoinHandle<()> {
        let task = self.task.take().expect("核心任务刚起，一定在");
        self.abort_handle = Some(task.abort_handle());
        task
    }
}

impl Drop for RunningCore {
    fn drop(&mut self) {
        self.abort();
    }
}

/// 一个读者在一个页面上的读取状态：游标加它自己的解码/清洗进度。
///
/// `recv` 的解码按页面字符集增量进行，状态每读者一份、跨调用连续（附录 C 第 2 条
/// 的行为修正：跨片的半个字符拼起来）。页面换了字符集就重建（`label` 记着
/// 现在吃的是哪个字符集）；`peek` 不消费游标，也从不推进这些状态。
struct ReaderState {
    tap: ByteTap,
    /// `recv` 文本用的增量解码器。
    decoder: Option<(String, CharsetDecoder)>,
    /// `recv` 清洗用的读者级持久清洗器（旧 `_scrub_bytes` 的 take 语义；
    /// peek 用一次性的，不在这里）。
    scrubber: Option<(String, LogScrubber)>,
}

impl Default for ReaderState {
    fn default() -> Self {
        ReaderState {
            tap: ByteTap::new(),
            decoder: None,
            scrubber: None,
        }
    }
}

impl ReaderState {
    /// 拿增量解码器，字符集对不上（页面切了字符集）就重建。
    fn decoder(&mut self, label: &str) -> &mut CharsetDecoder {
        if self
            .decoder
            .as_ref()
            .is_none_or(|(known, _)| known != label)
        {
            self.decoder = Some((
                label.to_owned(),
                CharsetDecoder::new(label).expect("页面字符集是校验过的标签"),
            ));
        }
        &mut self.decoder.as_mut().unwrap().1
    }

    /// 拿读者级清洗器，字符集对不上就重建。
    fn scrubber(&mut self, label: &str) -> &mut LogScrubber {
        if self
            .scrubber
            .as_ref()
            .is_none_or(|(known, _)| known != label)
        {
            self.scrubber = Some((
                label.to_owned(),
                LogScrubber::new(label).expect("页面字符集是校验过的标签"),
            ));
        }
        &mut self.scrubber.as_mut().unwrap().1
    }
}

struct Shell {
    id: ShellId,
    /// 握手时定的种类（[`ShellKind`]）：写路径的来源标从这里来（票 02）。
    kind: ShellKind,
    out: mpsc::UnboundedSender<ToShell>,
    /// 每个页面一份读取状态（按会话的稳定键记账）：`recv` 只给这个外壳上次没读过的。
    readers: HashMap<PageKey, ReaderState>,
}

/// 核心：页面会话和连上来的外壳。只能经 [`CoreHandle`] 送消息进来。
struct Core {
    /// 页面在 `pages` 里的位置就是它的引用：`gui:0` 是第一个。
    pages: Vec<PageSession>,
    shells: Vec<Shell>,
    /// 扣着没答的 connect。
    pending_connects: Vec<PendingConnect>,
    /// 扣着没答的 recv：等新数据，或者等超时。
    parked_recvs: Vec<ParkedRecv>,
    /// 每个种类开过几个页面，命名用（旧版 `_counters`）。
    counters: HashMap<&'static str, usize>,
    /// 下一个页面会话的稳定键。
    next_key: u32,
    /// 全量设置：`get_settings`/`set_settings` 的状态，改了就落盘。
    settings: dbg_core::settings::Settings,
    /// 设置文件在哪。None 是「位置定不下来」，设置只留内存。
    settings_path: Option<std::path::PathBuf>,
    /// 空闲退出时长（设置里的 `idle_exit_seconds`）；None 是 0 = 不退出。
    idle_timeout: Option<Duration>,
    /// 空闲退出的到点时刻。挂在最后一个外壳断开（或实例开张）的那一刻。
    idle_deadline: Option<tokio::time::Instant>,
    /// `exit` 方法叫的退出：把手头的消息办完就收。
    exiting: bool,
    /// 进程定下的主题偏好（票 23）：serve 入口读环境变量交进来，
    /// `theme` 方法原样给外壳。它是进程强制不是持久偏好，不进设置文件。
    theme: Theme,
    /// 全局「AI 写」开关（票 ai-input-visibility/04）：false 时 AI 外壳的
    /// `send` 在写入口就被拒。初值允许；存核心、不落盘、不进设置，重启复位
    /// （跟 `theme` 一样是进程态，不同的是它随开关翻动并广播 `ai_write_changed`）。
    ai_write_allowed: bool,
    /// 审批门（票 ai-operation-modes/01）：AI 的写没批的都扣在这里，等界面
    /// 点框（resolve_approval）、超时（fire_due）或总闸拨挡（压过待批）落定。
    pending_approvals: Vec<PendingApproval>,
    /// 本会话免问白名单（票 01 的归类标签）：allow-class 登记进来，命中的
    /// 静默放行。内存态，重启清空（spec 的白名单口径）。
    exemptions: Vec<String>,
    /// 下一个审批单号。
    next_approval: u64,
    /// 审批超时：扣满没人批视同拒绝。
    approval_timeout: Duration,
    /// 自己的把手，`connect` 要用它开连接。
    handle: CoreHandle,
}

/// 扣着没答的 AI send：写被审批门挂起了，人点框（或超时/总闸）才答。
struct PendingApproval {
    /// 审批单号。
    request: u64,
    /// 写落在哪个页面（按会话的稳定键记账）。
    key: PageKey,
    /// 广播给外壳的单据内容（`list_pending_approvals` 也用它回话）。
    info: PendingApprovalInfo,
    /// 原始的 send 参数：批准后原样落板。
    params: SendParams,
    /// 扣着的窗口问（票 ai-write-waiting）：首问加历次续问，每问各一份回答。
    /// 客户端一次只问一条，正常至多一条在扣；裁决时答最后一问，其余按「还在
    /// 等」作废（票面口径：续问不重复弹框，同一张单）。
    asks: Vec<Ask>,
    /// 裁决时刻：审批超时的到点（视同拒绝）。
    deadline: tokio::time::Instant,
}

/// 一条扣着的窗口问：send 参数里的 `timeout` 到点先答「还在等审批」。
struct Ask {
    /// 这问的调用 `id`，回答原样带回。
    id: Option<u64>,
    reply: oneshot::Sender<Response>,
    /// 窗口到点时刻；`None` 是不带窗口的问，一直等到裁决。
    deadline: Option<tokio::time::Instant>,
}

/// 拒绝（人点的或超时视同的）给 AI 的指路文案（票 01）：不拒之门外，指条路。
const DENY_GUIDANCE: &str =
    "人拒绝了这次写：不要原样重发。先向人说明这条操作的用意与后果，人同意后再试。";
/// 审批超时（没人批）视同拒绝的文案：同一句指路，前面交代原因。
const TIMEOUT_GUIDANCE: &str =
    "审批超时没人批，视同拒绝。不要原样重发。先向人说明这条操作的用意与后果，人同意后再试。";
/// 总闸拨挡压过在途待批的落拒文案。
const SWITCHED_OFF_GUIDANCE: &str =
    "人拨下了总闸，AI 写全部暂停，这条待批的写作废。等总闸放开、人同意后再试。";
/// 页面被关掉压过在途待批的落拒文案：与另外三路同一指路口径（评审裁决）。
const PAGE_CLOSED_GUIDANCE: &str = "这个页面已经关了，这条待批的写作废。先向人说明这条操作的用意与后果，人同意后再对还开着的页面试。";
/// 窗口问到点人还没批的「还在等」备注（票 ai-write-waiting）：不是错误，回答
/// 仍是成功形状，`pending` 才是判别标志，文案只给人看。
const PENDING_NOTE: &str = "还在等审批：窗口到点了人还没批，拿单号续问接着等。";

/// 本地接口的方法名总表。`dispatch` 的 match 臂与它一一对应（见那边的注释），
/// 未知方法的报错文案由它生成——名单是唯一的一份，别在文案里再抄一遍。
const METHODS: &[&str] = &[
    "pages",
    "send",
    "recv",
    "screen",
    "clear_screen",
    "set_term_size",
    "connect",
    "new_page",
    "close_page",
    "reorder_pages",
    "read_at",
    "update_options",
    "clear_counters",
    "disconnect_client",
    "list_dir",
    "select_path",
    "record",
    "log",
    "get_settings",
    "set_settings",
    "get_ai_write_allowed",
    "set_ai_write_allowed",
    "list_pending_approvals",
    "resolve_approval",
    "list_exemptions",
    "clear_exemptions",
    "theme",
    "list_serial_ports",
    "list_addresses",
    "exit",
    "ping",
];

/// 参数里带页面写法（`page` 字段）的类型共有的一个读法：
/// 「解析→找页面→执行」的骨架 [`Core::page_request`] 靠它取页面写法。
trait PageParam {
    fn page_param(&self) -> &str;
}

/// 带页面写法的参数类型在这里一一登记；它们的字段名都叫 `page`。
macro_rules! page_params {
    ($($kind:ty),* $(,)?) => {
        $(
            impl PageParam for $kind {
                fn page_param(&self) -> &str {
                    &self.page
                }
            }
        )*
    };
}

page_params!(
    SendParams,
    ScreenParams,
    ClearScreenParams,
    SetTermSizeParams,
    ReadAtParams,
    UpdateOptionsParams,
    ClearCountersParams,
    DisconnectClientParams,
    SelectPathParams,
    RecordParams,
    LogParams,
);

impl Core {
    /// 起核心，并让每个页面去连板子。
    fn with_startup_pages(
        pages: Vec<Spec>,
        settings: dbg_core::settings::Settings,
        settings_path: Option<std::path::PathBuf>,
        handle: CoreHandle,
        theme: Theme,
    ) -> Self {
        let mut core = Core::new(settings, settings_path, handle, theme);
        // CLI 启动页优先（M0 语义）：--ssh/--serial 给了就不恢复。
        // 没有才按存下的标签重建（重启恢复，ADR 0002：页面是核心状态，恢复归
        // 核心，MCP 拉起的无头实例也要有页面可用）；再没有——tabs.keys 为空的
        // 首次启动——默认开收发页和终端页两页（user story 10）。
        if !pages.is_empty() {
            for spec in pages {
                core.open_startup_page(spec);
            }
        } else if !core.settings.tabs.keys.is_empty() {
            core.restore_tabs();
        } else {
            core.open_default_pages();
        }
        core
    }

    fn new(
        settings: dbg_core::settings::Settings,
        settings_path: Option<std::path::PathBuf>,
        handle: CoreHandle,
        theme: Theme,
    ) -> Self {
        // 空闲退出时长可配（行为变化第 12 条）：0 = 不退出，不引入假时钟，到点实测。
        let idle_timeout = (settings.idle_exit_seconds > 0)
            .then(|| Duration::from_secs(settings.idle_exit_seconds));
        Core {
            pages: Vec::new(),
            shells: Vec::new(),
            pending_connects: Vec::new(),
            parked_recvs: Vec::new(),
            counters: HashMap::new(),
            next_key: 1,
            settings,
            settings_path,
            idle_timeout,
            // 开张就一个外壳都没有：空闲计时从这一刻起算。
            idle_deadline: idle_timeout.map(|timeout| tokio::time::Instant::now() + timeout),
            exiting: false,
            theme,
            // 开张即允许 AI 写（票 ai-input-visibility/04）：屏蔽是运行态，不落盘。
            ai_write_allowed: true,
            pending_approvals: Vec::new(),
            exemptions: Vec::new(),
            next_approval: 0,
            approval_timeout: approval_timeout(),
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

    /// 按 `settings.tabs` 重建页面（票 19）。keys 一格一个页面（页面种类的 key，
    /// 同一种类可以开多个）；titles 是自动命名的结果，原样应用；未知种类跳过
    /// （向前兼容）。恢复只建页面，不自动连——存下的只有种类和标题，连接目标
    /// 归各页面自己的记忆（收发页的端口、SSH 的主机，票 20 接）。
    /// `tabs.current` 是外壳的选中项，外壳启动时自己落（本地接口上没有「选中」
    /// 的概念，核心表达不了它）。
    fn restore_tabs(&mut self) {
        let tabs = self.settings.tabs.clone();
        for (index, key) in tabs.keys.iter().enumerate() {
            let Some(kind) = kind_from_key(key) else {
                continue;
            };
            let title = match tabs.titles.get(index) {
                // 存下的标题原样应用；命名计数从它接着走（收发、收发 2 之后新建的
                // 收发页叫收发 3）。
                Some(title) => {
                    self.note_restored_title(kind.key(), kind.title_root(), title);
                    title.clone()
                }
                // 档案缺了标题（keys 比 titles 长）：按命名规则补一个。
                None => self.next_title(kind.key(), kind.title_root()),
            };
            self.create_page(kind, title);
        }
    }

    /// 首次启动的默认两页（user story 10）：收发页和终端页各一，不自动连。
    fn open_default_pages(&mut self) {
        for key in ["send_receive", "terminal"] {
            let kind = kind_from_key(key).expect("默认两页的 key 一定认识");
            let title = self.next_title(kind.key(), kind.title_root());
            self.create_page(kind, title);
        }
    }

    /// 开一个页面：分稳定键、进清单。`new_page`、恢复、首次默认三处共用。
    fn create_page(&mut self, kind: PageKind, title: String) {
        let key = PageKey(self.next_key);
        self.next_key += 1;
        self.pages.push(PageSession::new(key, kind, title));
    }

    /// 恢复的标题接回命名计数：精确的词根算 1，`词根 n`（n>1）算 n，
    /// 别的形状不该有，不动计数。
    fn note_restored_title(&mut self, key: &'static str, root: &str, title: &str) {
        let n = if title == root {
            Some(1)
        } else {
            title
                .strip_prefix(root)
                .and_then(|rest| rest.strip_prefix(' '))
                .and_then(|n| n.parse::<usize>().ok())
                .filter(|n| *n > 1)
        };
        if let Some(n) = n {
            let counter = self.counters.entry(key).or_insert(0);
            if n > *counter {
                *counter = n;
            }
        }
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
        loop {
            if self.exiting {
                // exit 方法叫的退出：Core 在这里被丢弃，各页面的连接随之收尾
                // （和关窗一样），停接口、删发现文件是监督任务的事。
                break;
            }
            // 最早要醒的定时器：页面的合并窗口、自动换行、欠着的 recv 超时，
            // 以及空闲退出的到点时刻。没有就睡到下一条消息来。
            let deadline = self.next_deadline();
            let timer = async {
                match deadline {
                    Some(deadline) => tokio::time::sleep_until(deadline).await,
                    None => std::future::pending::<()>().await,
                }
            };
            tokio::select! {
                message = rx.recv() => match message {
                    Some(message) => self.handle_message(message),
                    // 所有的发送方都没了：核心退场。
                    None => break,
                },
                _ = timer => {
                    if self.idle_due() {
                        // 到点的同一刻有消息挤进来（尤其外壳刚连上还没处理）：先办正事。
                        match rx.try_recv() {
                            Ok(message) => {
                                self.handle_message(message);
                                self.fire_due();
                                continue;
                            }
                            Err(mpsc::error::TryRecvError::Empty) => {
                                tracing::info!("没有外壳连着，空闲超时，实例退出");
                                break;
                            }
                            Err(mpsc::error::TryRecvError::Disconnected) => break,
                        }
                    }
                    self.fire_due();
                }
            }
        }
    }

    /// 空闲退出到点、而且确实没有外壳连着。
    fn idle_due(&self) -> bool {
        self.shells.is_empty()
            && self
                .idle_deadline
                .is_some_and(|deadline| deadline <= tokio::time::Instant::now())
    }

    /// 全核心下一个要醒的时刻（含空闲退出的到点时刻）。
    fn next_deadline(&self) -> Option<tokio::time::Instant> {
        let mut deadline = self
            .pages
            .iter()
            .filter_map(|session| session.next_deadline())
            .min();
        for parked in &self.parked_recvs {
            deadline = Some(match deadline {
                Some(current) => current.min(parked.deadline),
                None => parked.deadline,
            });
        }
        // 扣着的审批也有到点时刻（票 ai-operation-modes/01）：超时视同拒绝。
        // 窗口问的到点也算（票 ai-write-waiting）：到点先答「还在等」。
        for pending in &self.pending_approvals {
            deadline = Some(match deadline {
                Some(current) => current.min(pending.deadline),
                None => pending.deadline,
            });
            for ask in &pending.asks {
                if let Some(ask_deadline) = ask.deadline {
                    deadline = Some(match deadline {
                        Some(current) => current.min(ask_deadline),
                        None => ask_deadline,
                    });
                }
            }
        }
        if let Some(idle) = self.idle_deadline {
            deadline = Some(match deadline {
                Some(current) => current.min(idle),
                None => idle,
            });
        }
        deadline
    }

    /// 到点的定时器：页面的合并窗口和自动换行，扣着的 recv 超时。
    fn fire_due(&mut self) {
        let now = tokio::time::Instant::now();
        for session in &mut self.pages {
            session.fire_timers(now);
        }
        for parked in drain_where(&mut self.parked_recvs, |parked| parked.deadline <= now) {
            // 超时了：按现状回答（多半是空的，旧版超时也这么答）。
            let answer = self.read_recv(parked.shell, parked.key, &parked.params);
            let response = match answer {
                Ok(result) => Response::ok(parked.id, serde_json::to_value(result).unwrap()),
                Err(error) => Response::error(parked.id, error),
            };
            let _ = parked.reply.send(response);
        }
        // 扣着的审批到点没人批：视同拒绝落拒（票 ai-operation-modes/01）。
        // 最后一问拿裁决文案，先前扣着的问按「还在等」作废（票 ai-write-waiting）。
        for pending in drain_where(&mut self.pending_approvals, |pending| {
            pending.deadline <= now
        }) {
            self.broadcast_approval_resolved(pending.request, false);
            settle_verdict(pending.request, pending.asks, TIMEOUT_GUIDANCE.to_owned());
        }
        // 幸存单据的窗口问到点：先答一句「还在等」，裁决另算（票 ai-write-waiting）。
        for pending in &mut self.pending_approvals {
            let due = drain_where(&mut pending.asks, |ask| {
                ask.deadline.is_some_and(|deadline| deadline <= now)
            });
            for ask in due {
                let _ = ask.reply.send(pending_answer(ask.id, pending.request));
            }
        }
        self.flush_appends();
    }

    /// 广播一条事件给所有外壳，断掉的外壳顺手清掉。各处广播同形，收在这里。
    fn broadcast_event(&mut self, event: CoreEvent) {
        self.shells
            .retain(|shell| shell.out.send(ToShell::Event(event.clone())).is_ok());
    }

    /// 广播一帧给所有外壳（同 [`Core::broadcast_event`]，帧版）。
    fn broadcast_frame(&mut self, frame: Frame) {
        self.shells
            .retain(|shell| shell.out.send(ToShell::Frame(frame.clone())).is_ok());
    }

    /// 把各页面攒下的日志增量推给订阅的外壳。
    fn flush_appends(&mut self) {
        // 先攒后推：推送要借 `self.shells`，清单的借用得先放开。
        let drained: Vec<(PageKey, Vec<_>)> = self
            .pages
            .iter_mut()
            .map(|session| (session.key(), session.drain_appends()))
            .collect();
        for (key, appends) in drained {
            // 页号现查（刚还在清单里，一定查得到）。
            let Some(page) = frame_page_of(&self.pages, key) else {
                continue;
            };
            for append in appends {
                let event = CoreEvent::PageLog {
                    page: page.into(),
                    seq: append.seq,
                    text: append.text,
                };
                // 断掉的外壳顺手清掉。
                self.broadcast_event(event);
            }
        }
    }

    /// 挂上空闲计时：从现在起没有任何外壳满 `idle_exit_seconds` 就退出。
    /// 计时从最后一个外壳断开算起（「外壳」包括 MCP 服务的连接）。
    fn arm_idle(&mut self) {
        if let Some(timeout) = self.idle_timeout {
            self.idle_deadline = Some(tokio::time::Instant::now() + timeout);
        }
    }

    fn handle_message(&mut self, message: ToCore) {
        // 这几种消息可能改页面清单的模样（连接的三态变化在这里；新建、关闭、
        // 排序在 Request 的 dispatch 里，那边自己看着广播）。前后指纹一比，变了
        // 就整表广播 pages_changed，外壳的标签栏跟着核心走。页面的字节和计数
        // 不在指纹里：它们一跳一跳地变，广播不起。
        let watched = matches!(
            message,
            ToCore::BoardOpen { .. } | ToCore::BoardError { .. } | ToCore::BoardClients { .. }
        );
        let before = watched.then(|| pages_signature(&self.pages));
        match message {
            ToCore::BoardOpen { page, writer } => {
                // 连接开好了，等它开好的 connect 就有答案了。开好的那一刻把
                // 终端页的 SSH 凭据记进设置（票 21：连接成功才写回，密码不落盘）。
                let remembered = self.session_mut(page).and_then(|session| {
                    session.note_open(writer);
                    session
                        .is_open()
                        .then(|| session.ssh_credentials())
                        .flatten()
                });
                if let Some((host, port, user)) = remembered {
                    self.remember_terminal_ssh(host, port, user);
                }
                self.settle_connects(page);
            }
            ToCore::BoardData { page, data, peer } => self.on_board_data(page, data, peer),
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
            ToCore::ShellJoined { shell, out, kind } => {
                self.shells.push(Shell {
                    id: shell,
                    kind,
                    out,
                    readers: HashMap::new(),
                });
                // 有外壳在：空闲计时解除（MCP 服务长连着就不退）。
                self.idle_deadline = None;
            }
            ToCore::ShellLeft { shell } => {
                self.shells.retain(|s| s.id != shell);
                // 外壳走了，它扣着的 recv 没人等了：连人带条子一起扔。
                self.parked_recvs.retain(|parked| parked.shell != shell);
                // 最后一个外壳走了：空闲计时从这一刻起算。
                if self.shells.is_empty() {
                    self.arm_idle();
                }
            }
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
                // connect 可能要等连接事件才有答案，回答由 dispatch 自己发；
                // recv 手头没数据时把回答扣到新数据或超时。
                self.dispatch(shell, request, reply);
            }
        }
        // 这条消息可能让显示日志长了几个字：统一推给订阅的外壳。
        self.flush_appends();
        // 页面清单的模样变了就整表广播（连接开、断这类三态变化）。
        if watched && before != Some(pages_signature(&self.pages)) {
            self.broadcast_pages();
        }
    }

    /// 整表广播页面清单（票 19）：新建、关闭、排序、连接三态的变化都从这条走。
    fn broadcast_pages(&mut self) {
        let pages = self
            .pages
            .iter()
            .enumerate()
            .map(|(index, session)| session.info(page_ref(index)))
            .collect();
        let event = CoreEvent::PagesChanged { pages };
        self.broadcast_event(event);
    }

    /// 广播 AI 输入事件（票 02）：AI 的 send 落页后叫一声，各外壳都收到
    /// （界面拿它给回显着色，票 03）。只是通知：不进字节流，不影响 `recv`。
    /// 意图（票 ai-operation-modes/02）原样透传；缺省的事件不带该字段。
    fn broadcast_ai_input(&mut self, key: PageKey, text: String, intent: Option<String>) {
        let Some(page) = frame_page_of(&self.pages, key) else {
            return;
        };
        let event = CoreEvent::AiInput {
            page: page.into(),
            text,
            intent,
        };
        self.broadcast_event(event);
    }

    /// 广播「AI 写」开关的变化（票 ai-input-visibility/04）：所有外壳一起翻状态，
    /// 界面的状态栏按钮不靠轮询（票 05）。值没变的 set 不到这里。
    fn broadcast_ai_write_changed(&mut self) {
        let event = CoreEvent::AiWriteChanged {
            allowed: self.ai_write_allowed,
        };
        self.broadcast_event(event);
    }

    fn session_mut(&mut self, key: PageKey) -> Option<&mut PageSession> {
        self.pages.iter_mut().find(|session| session.key() == key)
    }

    /// 这个外壳的「写」算谁的（票 02）：浏览器界面是人，其余外壳是 AI。
    /// 外壳不在册（刚好断线）按人算：断掉的壳发不出新请求，不该触发 AI 事件。
    fn shell_source(&self, shell: ShellId) -> WriteSource {
        match self.shells.iter().find(|registered| registered.id == shell) {
            Some(registered) => match registered.kind {
                ShellKind::Ui => WriteSource::Human,
                ShellKind::Ai => WriteSource::Ai,
            },
            None => WriteSource::Human,
        }
    }

    /// 页面新到了字节：记下它落在字节流的什么位置，喂给各外壳的读游标，
    /// 收发页把这片字节并进显示日志（旧版 `_handle_rx`：tap 先喂，暂停管不到它），
    /// 终端页的屏幕也吃同一份字节流，然后推流帧给每个外壳；最后叫醒欠着的 recv。
    fn on_board_data(&mut self, key: PageKey, data: Bytes, peer: Option<String>) {
        let Some(index) = self.pages.iter().position(|session| session.key() == key) else {
            return;
        };
        let offset = self.pages[index].stream.feed(&data);
        // 外壳的读游标也喂上，`recv` 从这里取。暂停只冻显示路径，喂游标照旧。
        for shell in &mut self.shells {
            shell.readers.entry(key).or_default().tap.feed(&data);
        }
        // 收发页的接收路径：合并窗口、暂停、计数都在这里面。
        self.pages[index].receive(&data, peer.as_deref());
        // 屏幕状态不影响字节流本身：游标、read_at 补字节照常。
        self.pages[index].note_data(&data);
        // 流帧头上的页号按位置编（换算在 page_ref）：稳定 key 跟着会话走
        // （评审修复）：换位前后同一页号上可能换了会话，外壳的连接层拿
        // key 分认换位窗口里的帧。
        let frame = Frame::Stream {
            page: FramePage::at(index).into(),
            offset,
            key: key.0,
            data,
        };

        self.broadcast_frame(frame);

        // 有新数据：欠在这个页面上的 recv 全部醒来（旧版 30 毫秒轮询改成了这一下）。
        self.settle_parked_recvs(key);
    }

    /// 新数据到了：欠在这个页面上的 recv 逐条回答。
    fn settle_parked_recvs(&mut self, key: PageKey) {
        for parked in drain_where(&mut self.parked_recvs, |parked| parked.key == key) {
            let answer = self.read_recv(parked.shell, parked.key, &parked.params);
            let response = match answer {
                Ok(result) => Response::ok(parked.id, serde_json::to_value(result).unwrap()),
                Err(error) => Response::error(parked.id, error),
            };
            let _ = parked.reply.send(response);
        }
    }

    /// 页面没了：欠在它上面的 recv 按「页面不存在」答掉，别让调用方白等。
    fn settle_parked_recvs_as_gone(&mut self, key: PageKey) {
        for parked in drain_where(&mut self.parked_recvs, |parked| parked.key == key) {
            let _ = parked.reply.send(Response::error(
                parked.id,
                format!(
                    "页面不存在: {}(共 {} 个页面)",
                    parked.page_ref,
                    self.pages.len()
                ),
            ));
        }
    }

    /// 屏幕清了：给每个外壳发一条清屏帧（页号照流帧的编法，换算在 page_ref）。
    /// 字节流不动，这只是屏幕状态的通知。
    fn broadcast_screen_clear(&mut self, key: PageKey) {
        let Some(page) = frame_page_of(&self.pages, key) else {
            return;
        };
        let frame = Frame::Clear { page: page.into() };
        self.broadcast_frame(frame);
    }

    /// 外壳调用的方法。名字和语义沿用旧版 `ipc.py`。
    ///
    /// match 臂与下面的 [`METHODS`] 一一对应；未知方法的报错文案由 [`METHODS`]
    /// 生成，加方法时两处一起动（文案这半边不会自己跟上新臂）。
    fn dispatch(&mut self, shell: ShellId, request: Request, reply: oneshot::Sender<Response>) {
        // 没给参数按空对象对待。
        let params = if request.params.is_null() {
            json!({})
        } else {
            request.params
        };
        let id = request.id;
        // 进门时的清单指纹：收银台出门时再算一遍，变了就广播 pages_changed。
        let before = pages_signature(&self.pages);
        let answer = match request.method.as_str() {
            "ping" => Response::ok(id, json!({ "pong": true, "gui": true })),
            "pages" => self.list_pages(id),
            "send" => {
                // 来源标（票 02）：这次写算 AI 的还是人的，按请求的外壳定。
                // 审批门（票 ai-operation-modes/01）：AI 的写命中审批时回答
                // 扣在核心等人的点框——同步路当场答，异步路那里答，都归
                // `send` 自己的具名出口。
                let source = self.shell_source(shell);
                self.send(id, params, source, &before, reply);
                return;
            }
            "recv" => {
                // 手头没数据时扣着不答，新数据或超时到了再答。
                self.recv(shell, id, params, reply);
                return;
            }
            "screen" => self.screen(id, params),
            "clear_screen" => self.clear_screen(id, params),
            "set_term_size" => self.set_term_size(id, params),
            "connect" => {
                // connect 可能要等连接事件才有答案：同步路当场答，异步路扣到
                // 连接事件（settle_connects 那头答）。广播与回答的次序归收银台。
                self.connect(id, params, &before, reply);
                return;
            }
            "new_page" => self.new_page(id, params),
            "close_page" => self.close_page(id, params),
            "reorder_pages" => self.reorder_pages(id, params),
            "read_at" => self.read_at(id, params),
            "update_options" => self.update_options(id, params),
            "clear_counters" => self.clear_counters(id, params),
            "disconnect_client" => self.disconnect_client(id, params),
            "list_dir" => self.list_dir(id, params),
            "select_path" => self.select_path(id, params),
            "record" => self.record(id, params),
            "log" => self.log(id, params),
            "get_settings" => to_response(
                id,
                SettingsResult {
                    settings: self.settings.clone(),
                },
            ),
            "set_settings" => self.set_settings(id, params),
            "get_ai_write_allowed" => to_response(
                id,
                AiWriteAllowedResult {
                    allowed: self.ai_write_allowed,
                },
            ),
            "set_ai_write_allowed" => self.set_ai_write_allowed(id, params),
            "list_pending_approvals" => to_response(
                id,
                PendingApprovalsResult {
                    requests: self
                        .pending_approvals
                        .iter()
                        .map(|pending| pending.info.clone())
                        .collect(),
                },
            ),
            "resolve_approval" => {
                // 授权面在界面外壳：人点框才答。批了的写当场落板、回答押着
                // 的原路带回去——同 connect 的扣回答特例，具名出口。
                self.resolve_approval(id, params, &before, reply);
                return;
            }
            "list_exemptions" => to_response(
                id,
                ExemptionsResult {
                    classes: self.exemptions.clone(),
                },
            ),
            "clear_exemptions" => self.clear_exemptions(id, params),
            "theme" => {
                // 主题偏好（票 23）：核心启动时从进程环境定下的那一份，原样给
                // 外壳。system 时外壳自己跟系统深浅色，light/dark 是进程强制。
                to_response(id, ThemeResult { theme: self.theme })
            }
            "list_serial_ports" => self.list_serial_ports(id),
            "list_addresses" => to_response(
                id,
                AddressesResult {
                    addresses: crate::addresses::local_addresses(),
                },
            ),
            "exit" => {
                // 显式退出（票 18：M4 界面的「退出」入口调的就是它）：回答先出去，
                // 随后核心收尾退出；停接口、删发现文件交给监督任务。
                self.exiting = true;
                Response::ok(id, json!({ "exiting": true }))
            }
            other => Response::error(id, format!("未知方法: '{other}'({})", METHODS.join("/"))),
        };
        // 收银台：广播先于回答，从这里出。
        self.settle_and_reply(&before, answer, reply);
    }

    /// 收银台：「改状态 → 算指纹 → 广播 → 回答」的唯一出口。
    ///
    /// 进门时的清单指纹 `before` 与此刻一比，变了就先广播
    /// [`CoreEvent::PagesChanged`]——外壳两头都认次序，但清单以事件为准，事件
    /// 定要走在引起它的回答前面；顺序在这里定死，调用方不用各自记得。之后才发
    /// 回答。回答只欠不发的（connect 的扣回答特例）走具名出口
    /// [`Core::settle_only`]。
    fn settle_and_reply(
        &mut self,
        before: &[PageSignatureItem],
        answer: Response,
        reply: oneshot::Sender<Response>,
    ) {
        self.settle_only(before);
        let _ = reply.send(answer);
    }

    /// 收银台的「只广播不发回答」出口（评审修复：原来是
    /// `settle_and_reply(before, None, None)`，两个 `None` 不自解释）。connect
    /// 的扣回答特例专用：回答已押进 `pending_connects` 等连接事件，这里只负责
    /// 清单指纹的广播，回答由 [`Core::settle_connects`] 那头发。
    fn settle_only(&mut self, before: &[PageSignatureItem]) {
        if pages_signature(&self.pages) != before {
            self.broadcast_pages();
        }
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

    /// 页面方法的公共骨架——旧版每个方法各抄一遍的「参数解析→找页面→执行→
    /// 包装回答」。`method` 只进参数报错的文案；`run` 在找到的页面上办事，
    /// 返回的 `Value` 包成 ok、`Err` 的原因包成 error。命令真清了屏幕的
    /// （只有 `clear_screen`）在这里广播清屏通知；AI 的 send 真落到页面上的
    /// 广播 ai_input。页面事件的广播与回答的次序都归收银台管（见
    /// [`Core::settle_and_reply`]），骨架本身不 发回答。
    fn page_request<P, F>(
        &mut self,
        id: Option<u64>,
        method: &str,
        params: Value,
        run: F,
    ) -> Response
    where
        P: serde::de::DeserializeOwned + PageParam,
        F: FnOnce(&mut PageSession, P, &str) -> Result<Value, String>,
    {
        let params: P = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("{method} 的参数不对：{error}")),
        };
        let index = match self.find_page(params.page_param()) {
            Ok(index) => index,
            Err(error) => return Response::error(id, error),
        };
        let page_ref = params.page_param().to_owned();
        let answer = run(&mut self.pages[index], params, &page_ref);
        match answer {
            Ok(value) => {
                self.settle_page_events(index);
                Response::ok(id, value)
            }
            Err(error) => Response::error(id, error),
        }
    }

    /// 页面事件广播的共用半截（[`Core::page_request`] 和 `connect` 同走这一份）：
    /// 命令真清了屏幕的发清屏通知，AI 的 send 真落到页面上的发 ai_input。
    /// 事件与回答的次序由收银台结构保证，这里不声明。
    fn settle_page_events(&mut self, index: usize) {
        if self.pages[index].take_screen_cleared() {
            let key = self.pages[index].key();
            self.broadcast_screen_clear(key);
        }
        if let Some(pending) = self.pages[index].take_ai_input() {
            let key = self.pages[index].key();
            self.broadcast_ai_input(key, pending.text, pending.intent);
        }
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
    /// `source` 是这次写的来源标（票 02）。AI 的写在总闸之后过审批门
    /// （票 ai-operation-modes/01）：
    ///
    /// ```text
    /// ① 总闸挡了？→ 拒
    /// ② 免问白名单命中？→ 静默放行
    /// ③ 黑名单命中？→ 审批 + 红警示
    /// ④ 其余 → 审批，人点一下 → 放行
    /// ```
    ///
    /// 人的写（界面外壳）不经审批门。命中审批的回答扣在
    /// [`Core::pending_approvals`]，由 `resolve_approval`/超时/总闸那头答。
    fn send(
        &mut self,
        id: Option<u64>,
        params: Value,
        source: WriteSource,
        before: &[PageSignatureItem],
        reply: oneshot::Sender<Response>,
    ) {
        // ① 全局屏蔽 AI 写（票 ai-input-visibility/04）：拒绝点就在写入口，
        // AI 的 send 还没进页面会话就拒掉，调试机一个字节都收不到。总闸优先
        // 级最高：白名单与在途待批都压不过它（拨挡见 `set_ai_write_allowed`）。
        if source == WriteSource::Ai && !self.ai_write_allowed {
            let _ = reply.send(Response::error(id, "人已在界面屏蔽 AI 输入"));
            return;
        }
        // 人（界面外壳）的写与界面 send：不过审批门，直接落页。
        if source != WriteSource::Ai {
            let answer = self.perform_send(id, params, source);
            self.settle_and_reply(before, answer, reply);
            return;
        }
        // AI 的写：解析、归类，过免问白名单；没命中的进审批。
        let params: SendParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => {
                let _ = reply.send(Response::error(id, format!("send 的参数不对：{error}")));
                return;
            }
        };
        // 续问（票 ai-write-waiting）：带单号的 send 不重新过审批门，挂到那张
        // 单上继续等；先前还扣着的问按「还在等」答掉（客户端一次一问）。
        if let Some(resume) = params.resume {
            let ask_deadline = params.timeout.map(|window| {
                tokio::time::Instant::now() + Duration::from_secs_f64(window.max(0.0))
            });
            match self
                .pending_approvals
                .iter_mut()
                .find(|p| p.request == resume)
            {
                Some(pending) => {
                    // 先前还扣着的问按「还在等」答掉（客户端一次一问）。
                    for old in std::mem::take(&mut pending.asks) {
                        let _ = old.reply.send(pending_answer(old.id, pending.request));
                    }
                    pending.asks.push(Ask {
                        id,
                        reply,
                        deadline: ask_deadline,
                    });
                    self.settle_only(before);
                }
                None => {
                    let _ = reply.send(Response::error(
                        id,
                        format!("审批单不存在或已处理: {resume}"),
                    ));
                    self.settle_only(before);
                }
            }
            return;
        }
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => {
                let _ = reply.send(Response::error(id, error));
                return;
            }
        };
        let class = crate::approval::write_class(&params, self.pages[index].is_terminal());
        // ② 免问白名单命中：静默放行，不广播待批。
        if self.exemptions.contains(&class) {
            let params = serde_json::to_value(params).expect("SendParams 一定能转回 JSON");
            let answer = self.perform_send(id, params, WriteSource::Ai);
            self.settle_and_reply(before, answer, reply);
            return;
        }
        // ③④ 进审批：黑名单命中只是把警示行带上框，拦不拦都是这一道。
        let (text, hex) = crate::approval::write_display(&params);
        let danger = params
            .text
            .as_deref()
            .and_then(crate::approval::danger_reason);
        self.next_approval += 1;
        let request = self.next_approval;
        let page = frame_page_of(&self.pages, self.pages[index].key())
            .map(FramePage::into)
            .expect("刚按位置找到的页面，一定换算得出页号");
        let info = PendingApprovalInfo {
            request,
            page,
            text,
            is_hex: hex,
            class: class.clone(),
            danger: danger.map(str::to_owned),
            intent: params.intent.clone(),
        };
        let ask_deadline = params
            .timeout
            .map(|window| tokio::time::Instant::now() + Duration::from_secs_f64(window.max(0.0)));
        let pending = PendingApproval {
            request,
            key: self.pages[index].key(),
            info,
            params,
            asks: vec![Ask {
                id,
                reply,
                deadline: ask_deadline,
            }],
            deadline: tokio::time::Instant::now() + self.approval_timeout,
        };
        let event = CoreEvent::ApprovalPending {
            info: pending.info.clone(),
        };
        self.broadcast_event(event);
        self.pending_approvals.push(pending);
        self.settle_only(before);
    }

    /// `send` 的落板半截（总闸/白名单/审批放行之后的同一条路）：参数已到手，
    /// 交给页面会话办，照旧在回答前广播页面事件（清屏、`ai_input`）。
    /// 来源标跟着走：人的写照打人的标（`ai_input` 不广播，票 02 的口径）。
    fn perform_send(&mut self, id: Option<u64>, params: Value, source: WriteSource) -> Response {
        self.page_request(
            id,
            "send",
            params,
            |session, params: SendParams, page_ref| {
                session.command(PageCommand::Send { params, source }, page_ref)
            },
        )
    }

    /// `resolve_approval`（票 01）：界面点框的三选。放行一次只放当前条；
    /// 本会话此类免问把归类标签记进白名单（内存态）再放行；拒绝落拒并给 AI
    /// 指路文案。结果广播 `approval_resolved`（先于回答，收银台的次序）。
    fn resolve_approval(
        &mut self,
        id: Option<u64>,
        params: Value,
        before: &[PageSignatureItem],
        reply: oneshot::Sender<Response>,
    ) {
        let params: ResolveApprovalParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => {
                let _ = reply.send(Response::error(
                    id,
                    format!("resolve_approval 的参数不对：{error}"),
                ));
                return;
            }
        };
        let at = match self
            .pending_approvals
            .iter()
            .position(|pending| pending.request == params.request)
        {
            Some(at) => at,
            None => {
                let _ = reply.send(Response::error(
                    id,
                    format!("审批单不存在或已处理: {}", params.request),
                ));
                return;
            }
        };
        let mut pending = self.pending_approvals.remove(at);
        match params.choice {
            ApprovalChoice::Deny => {
                // 先广播结果再答两头的回答（收银台的次序）。
                self.broadcast_approval_resolved(pending.request, false);
                settle_verdict(pending.request, pending.asks, DENY_GUIDANCE.to_owned());
                let _ = reply.send(Response::ok(
                    id,
                    serde_json::to_value(ResolveApprovalResult { approved: false })
                        .expect("结果一定能转成 JSON"),
                ));
            }
            ApprovalChoice::AllowOnce | ApprovalChoice::AllowClass => {
                if params.choice == ApprovalChoice::AllowClass
                    && !self.exemptions.contains(&pending.info.class)
                {
                    self.exemptions.push(pending.info.class.clone());
                }
                self.broadcast_approval_resolved(pending.request, true);
                let mut asks = std::mem::take(&mut pending.asks);
                let last = asks.pop();
                let ask_id = last.as_ref().and_then(|ask| ask.id);
                let params =
                    serde_json::to_value(pending.params).expect("SendParams 一定能转回 JSON");
                let answer = self.perform_send(ask_id, params, WriteSource::Ai);
                // 两头的回答各走各的：落板的回答带给押着 send 的最后一问，审批人
                // 自己的 resolve_approval 也得有答（批了的单子回话不欠）。先前还
                // 扣着的问按「还在等」作废（票 ai-write-waiting）。
                if let Some(ask) = last {
                    self.settle_and_reply(before, answer, ask.reply);
                }
                for ask in asks {
                    let _ = ask.reply.send(pending_answer(ask.id, pending.request));
                }
                let _ = reply.send(Response::ok(
                    id,
                    serde_json::to_value(ResolveApprovalResult { approved: true })
                        .expect("结果一定能转成 JSON"),
                ));
                return;
            }
        }
        self.settle_only(before);
    }

    /// 广播一张审批单的结果（票 01）：界面拿它收起框。
    fn broadcast_approval_resolved(&mut self, request: u64, approved: bool) {
        self.broadcast_event(CoreEvent::ApprovalResolved { request, approved });
    }

    /// `clear_exemptions`（票 01）：会话内清除豁免条目。`class` 给了只清那
    /// 一条，没给全清。白名单是人的授权面，MCP 工具面不给。
    fn clear_exemptions(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: ClearExemptionsParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => {
                return Response::error(id, format!("clear_exemptions 的参数不对：{error}"));
            }
        };
        let before_len = self.exemptions.len();
        match params.class {
            Some(class) => self.exemptions.retain(|known| *known != class),
            None => self.exemptions.clear(),
        }
        to_response(
            id,
            ClearExemptionsResult {
                cleared: before_len - self.exemptions.len(),
            },
        )
    }

    /// `screen`：读页面当前的画面。终端页是核心里的仿真屏幕，收发页是接收日志
    /// 的尾部（票 13 的半边）。都走类型化命令，按页面种类分发。
    fn screen(&mut self, id: Option<u64>, params: Value) -> Response {
        self.page_request(
            id,
            "screen",
            params,
            |session, _: ScreenParams, page_ref| session.command(PageCommand::Screen, page_ref),
        )
    }

    /// `clear_screen`：清空终端页的核心屏幕。已订阅外壳同步收到清屏帧
    /// （界面照着清自己的显示，人和 AI 看到同一份）；字节流不动。
    /// 清屏通知由 [`Core::page_request`] 在回答前广播；收发页没有屏幕。
    fn clear_screen(&mut self, id: Option<u64>, params: Value) -> Response {
        self.page_request(
            id,
            "clear_screen",
            params,
            |session, params: ClearScreenParams, page_ref| {
                session.command(PageCommand::ClearScreen(params), page_ref)
            },
        )
    }

    /// `set_term_size`：终端行列同步（界面把算好的行列报上来）。行列写进核心
    /// 屏幕尺寸；SSH 连接经 08 的 resize 控制操作同步远端伪终端。
    fn set_term_size(&mut self, id: Option<u64>, params: Value) -> Response {
        self.page_request(
            id,
            "set_term_size",
            params,
            |session, params: SetTermSizeParams, page_ref| {
                session.command(PageCommand::SetTermSize(params), page_ref)
            },
        )
    }

    fn recv(
        &mut self,
        shell: ShellId,
        id: Option<u64>,
        params: Value,
        reply: oneshot::Sender<Response>,
    ) {
        let params: RecvParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => {
                let _ = reply.send(Response::error(id, format!("recv 的参数不对：{error}")));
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
        let key = self.pages[index].key();
        // 先看一眼：手头有数据就马上答；timeout 不等（<=0）也马上答。
        let answer = self.read_recv(shell, key, &params);
        let empty_or_error = match &answer {
            Err(_) => true,
            Ok(result) => result.bytes == 0,
        };
        if !empty_or_error || params.timeout <= 0.0 {
            let response = match answer {
                Ok(result) => Response::ok(id, serde_json::to_value(result).unwrap()),
                Err(error) => Response::error(id, error),
            };
            let _ = reply.send(response);
            return;
        }
        // 手头没数据：把回答扣到新数据到了或超时（旧版 30 毫秒轮询改成异步等待）。
        let deadline =
            tokio::time::Instant::now() + Duration::from_secs_f64(params.timeout.max(0.0));
        let page_ref = params.page.clone();
        self.parked_recvs.push(ParkedRecv {
            shell,
            key,
            page_ref,
            id,
            params,
            reply,
            deadline,
        });
    }

    /// `recv` 的读取本体：游标语义（take/peek），文本按页面字符集增量解码，
    /// clean 用字符级清洗器（take 用读者级持久的，peek 用一次性的——旧
    /// `_scrub_bytes` 的语义），hex 始终是原始字节，pending 是取完后剩的。
    fn read_recv(
        &mut self,
        shell: ShellId,
        key: PageKey,
        params: &RecvParams,
    ) -> Result<RecvResult, String> {
        let index = match self.pages.iter().position(|session| session.key() == key) {
            Some(index) => index,
            None => return Err("页面不存在".to_owned()),
        };
        let label = self.pages[index].charset_label().to_owned();
        let Some(position) = self.shells.iter().position(|s| s.id == shell) else {
            return Err("这个外壳已经断开了".to_owned());
        };
        let reader = self.shells[position].readers.entry(key).or_default();
        let data = if params.peek {
            reader.tap.peek(params.max_bytes)
        } else {
            reader.tap.take(params.max_bytes)
        };
        // 字节复制一份：解码器归 reader 所有，data 借着 tap，同一结构体两头借不动。
        // 一块最多 max_bytes（默认 8192），复制无碍。
        let data = data.to_vec();
        let (text, pending) = {
            let pending = reader.tap.pending();
            let text = if params.clean {
                if params.peek {
                    // 只看不取：不能推进共享状态机，每次用全新的清洗器近似处理。
                    LogScrubber::new(&label)?.feed(&data)
                } else {
                    reader.scrubber(&label).feed(&data)
                }
            } else if params.peek {
                // 只看不取：解码状态也不推进，一次性解这一块（旧版按块整解码的写法）。
                CharsetDecoder::new(&label)?.feed(&data)
            } else {
                // 取走：解码状态每读者一份，跨调用连续，跨片的半个字符在这里拼起来。
                reader.decoder(&label).feed(&data)
            };
            (text, pending)
        };
        Ok(RecvResult {
            text,
            hex: to_hex_display(&data),
            bytes: data.len(),
            pending,
            conn_id: params.page.clone(),
        })
    }

    /// `update_options`：收发页的选项更新。回答是改完之后的页面信息。
    fn update_options(&mut self, id: Option<u64>, params: Value) -> Response {
        self.page_request(
            id,
            "update_options",
            params,
            |session, params: UpdateOptionsParams, page_ref| {
                session.command(PageCommand::UpdateOptions(params), page_ref)?;
                let info = session.info(page_ref.to_owned());
                Ok(json!(info))
            },
        )
    }

    /// `clear_counters`：把页面的 RX/TX 计数归零（旧版界面的清零按钮）。
    fn clear_counters(&mut self, id: Option<u64>, params: Value) -> Response {
        self.page_request(
            id,
            "clear_counters",
            params,
            |session, params: ClearCountersParams, page_ref| {
                session.command(PageCommand::ClearCounters, page_ref)?;
                let info = session.info(params.page);
                Ok(json!(info))
            },
        )
    }

    /// `connect`：连接开关的全语义。返回切完之后的页面信息，`id` 照参数的写法。
    ///
    /// 旧版的连接开关在四种同步建立的连接上是打开动作完成才回来的（串口是
    /// 同步打开，回答里 connected 已经是真的），只有 TCP Client 打开立即返回。
    /// 这里照这个语义：同步建立的 connect 扣下回答，等连接事件来了再答；
    /// TCP Client 的马上答「连接中」。
    fn connect(
        &mut self,
        id: Option<u64>,
        params: Value,
        before: &[PageSignatureItem],
        reply: oneshot::Sender<Response>,
    ) {
        let params: ConnectParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => {
                let answer = Response::error(id, format!("connect 的参数不对：{error}"));
                self.settle_and_reply(before, answer, reply);
                return;
            }
        };
        let index = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => {
                let answer = Response::error(id, error);
                self.settle_and_reply(before, answer, reply);
                return;
            }
        };
        // 同一页面上还欠着的 connect 先按现状回答，别压着旧问题。
        self.settle_connects(self.pages[index].key());
        let key = self.pages[index].key();
        let opened = self.pages[index].connect(&params, &self.handle);
        // 换目标重开清了屏幕的话，清屏通知与 page_request 同一条路（settle_page_events）。
        self.settle_page_events(index);
        match opened {
            Err(error) => {
                let answer = Response::error(id, error);
                self.settle_and_reply(before, answer, reply);
            }
            Ok(false) => {
                // 马上能答的：开关动作已经翻完（关闭、TCP Client 的打开），拿现状回答。
                let info = self.pages[index].info(params.page.clone());
                let answer = Response::ok(id, serde_json::to_value(info).unwrap());
                self.settle_and_reply(before, answer, reply);
            }
            Ok(true) => {
                // 扣回答：等连接事件（settle_connects 那头答）。三态变化照常
                // 先广播（收银台的扣回答特例，走具名出口 settle_only）。
                self.pending_connects.push(PendingConnect {
                    key,
                    id,
                    page_ref: params.page,
                    reply,
                });
                self.settle_only(before);
            }
        }
    }

    /// 某个页面的连接事件到了，把它欠着的 connect 都答掉：拿着此刻的页面信息回答。
    fn settle_connects(&mut self, key: PageKey) {
        for pending in drain_where(&mut self.pending_connects, |pending| pending.key == key) {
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

    /// `new_page`：开一个新页面。默认种类是收发页（旧版按第一个页面种类取默认），
    /// 按种类依次命名；指令页不在迁移范围，明确拒绝。
    fn new_page(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: NewPageParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("new_page 的参数不对：{error}")),
        };
        if params.plugin.as_deref() == Some("protocol") {
            return Response::error(id, "指令页不在迁移范围（旧版的指令页不迁）");
        }
        let kind = match kind_from_key(params.plugin.as_deref().unwrap_or("send_receive")) {
            Some(kind) => kind,
            None => {
                let other = params.plugin.as_deref().unwrap_or_default();
                return Response::error(
                    id,
                    format!("未知页面种类: '{other}'(可选: ['send_receive', 'terminal'])"),
                );
            }
        };
        let title = self.next_title(kind.key(), kind.title_root());
        // 新页面不自动连（旧版 add_page 也只是把页面开出来）。
        self.create_page(kind, title);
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
        // 页面没了，欠着的 connect 和 recv 也到头了：按现状答掉（会答「页面不存在」）。
        let key = self.pages[index].key();
        let session = self.pages.remove(index);
        self.settle_connects(key);
        self.settle_parked_recvs_as_gone(key);
        // 页面没了，扣在它上面的审批单也到头了：作废落拒，别让 AI 白等
        // （票 ai-operation-modes/01）。
        let gone = drain_where(&mut self.pending_approvals, |pending| pending.key == key);
        for pending in gone {
            self.broadcast_approval_resolved(pending.request, false);
            // 指路口径与拒绝/超时/总闸三路一致：交代原因，指条路（评审裁决）。
            settle_verdict(
                pending.request,
                pending.asks,
                PAGE_CLOSED_GUIDANCE.to_owned(),
            );
        }
        let result = ClosePageResult {
            closed: params.page,
            title: session.title().to_owned(),
            had_connection: session.is_open(),
            remaining: self.pages.len(),
        };
        to_response(id, result)
    }

    /// `reorder_pages`：把一个页面挪到目标位置（旧版拖动标签排序，页面随之移动）。
    /// 引用按位置编（`gui:N`），挪动之后整体重算，回答里带挪完的清单；
    /// 挪不动（页面不存在、目标位置出界）报错，页面不动。
    fn reorder_pages(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: ReorderPagesParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("reorder_pages 的参数不对：{error}")),
        };
        let from = match self.find_page(&params.page) {
            Ok(index) => index,
            Err(error) => return Response::error(id, error),
        };
        if params.to >= self.pages.len() {
            return Response::error(
                id,
                format!(
                    "目标位置超出范围: {}(共 {} 个页面)",
                    params.to,
                    self.pages.len()
                ),
            );
        }
        let session = self.pages.remove(from);
        self.pages.insert(params.to, session);
        let pages = self
            .pages
            .iter()
            .enumerate()
            .map(|(index, session)| session.info(page_ref(index)))
            .collect();
        to_response(id, ReorderPagesResult { pages })
    }

    /// `read_at`：从页面的字节流里按偏移补一段字节。外壳从流帧的偏移里发现缺口
    /// 就从这里补，不静默丢字节。
    fn read_at(&mut self, id: Option<u64>, params: Value) -> Response {
        self.page_request(id, "read_at", params, |session, params: ReadAtParams, _| {
            let (offset, bytes) = session.stream.read_at(params.offset, params.max_bytes);
            Ok(json!(ReadAtResult {
                offset,
                text: String::from_utf8_lossy(bytes).into_owned(),
                hex: to_hex_display(bytes),
                bytes: bytes.len(),
            }))
        })
    }

    /// `list_dir`：列一个目录的条目，供界面做自己的文件选择对话框（ADR 0005）。
    /// 不给路径从家目录开始；目录在前、同类按名字排，界面不用再排。
    fn list_dir(&self, id: Option<u64>, params: Value) -> Response {
        let params: ListDirParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("list_dir 的参数不对：{error}")),
        };
        let path = match params.path.filter(|path| !path.is_empty()) {
            Some(path) => std::path::PathBuf::from(path),
            None => home_dir(),
        };
        let entries = match std::fs::read_dir(&path) {
            Ok(entries) => entries,
            Err(error) => {
                return Response::error(id, format!("列目录失败:{}（{}）", path.display(), error));
            }
        };
        let mut listed = Vec::new();
        for entry in entries {
            let entry = match entry {
                Ok(entry) => entry,
                Err(error) => {
                    return Response::error(
                        id,
                        format!("列目录失败:{}（{}）", path.display(), error),
                    );
                }
            };
            let is_dir = entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false);
            listed.push(DirEntry {
                name: entry.file_name().to_string_lossy().into_owned(),
                path: entry.path().to_string_lossy().into_owned(),
                is_dir,
            });
        }
        listed.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| a.name.cmp(&b.name)));
        // 实际列出的目录给绝对路径：界面拿它当下一层的起点，不用自己拼。
        let path = std::fs::canonicalize(&path).unwrap_or(path);
        to_response(
            id,
            ListDirResult {
                path: path.to_string_lossy().into_owned(),
                entries: listed,
            },
        )
    }

    /// `select_path`：把界面选的本地路径存进页面（记录文件和数据源共用）。
    /// 空串 = 取消选择。路径不要求此刻存在：记录文件可以新建。
    fn select_path(&mut self, id: Option<u64>, params: Value) -> Response {
        self.page_request(
            id,
            "select_path",
            params,
            |session, params: SelectPathParams, _| {
                session.select_path(params.path);
                let info = session.info(params.page);
                Ok(json!(info))
            },
        )
    }

    /// `record`：开/关记录文件。开时路径取页面存着的选中路径，文件打不开报错带原因。
    fn record(&mut self, id: Option<u64>, params: Value) -> Response {
        self.page_request(
            id,
            "record",
            params,
            |session, params: RecordParams, page_ref| {
                session.command(PageCommand::Record(params), page_ref)
            },
        )
    }

    /// `log`：收发页完整显示日志，终端页当前屏幕加旧版 note。
    fn log(&mut self, id: Option<u64>, params: Value) -> Response {
        self.page_request(id, "log", params, |session, _: LogParams, page_ref| {
            session.command(PageCommand::Log, page_ref)
        })
    }

    /// `disconnect_client`：断开 TCP Server 页的客户端。空串 = 全部，
    /// 断不存在的对端不出错。
    fn disconnect_client(&mut self, id: Option<u64>, params: Value) -> Response {
        self.page_request(
            id,
            "disconnect_client",
            params,
            |session, params: DisconnectClientParams, _| {
                session.disconnect_client(&params.peer);
                Ok(json!(DisconnectClientResult {
                    clients: session.clients().to_vec(),
                }))
            },
        )
    }

    /// `list_serial_ports`：枚举本机串口，设备名加描述（票 10 的枚举接上接口）。
    /// 旧版把 pyserial `comports()` 的结果直接填进下拉框，这层同样当不会失败的操作。
    fn list_serial_ports(&self, id: Option<u64>) -> Response {
        let ports = dbg_transport::serial::available_ports()
            .into_iter()
            .map(|info| SerialPortInfo {
                port: info.port,
                description: info.description,
            })
            .collect();
        to_response(id, SerialPortsResult { ports })
    }

    /// 终端页的 SSH 连接开好了：把主机、端口、用户写进设置并落盘（票 21 的
    /// SSH 记忆，旧版 `_remember_ssh_settings` 的写回时机改成连接成功那一刻）。
    /// 密码从不进设置；凭据没变化就不写盘。
    fn remember_terminal_ssh(&mut self, host: String, port: u16, user: String) {
        let terminal = &mut self.settings.terminal;
        if terminal.ssh_host == host && terminal.ssh_port == port && terminal.ssh_user == user {
            return;
        }
        terminal.ssh_host = host;
        terminal.ssh_port = port;
        terminal.ssh_user = user;
        if let Some(path) = &self.settings_path
            && let Err(error) = crate::settings::store(path, &self.settings)
        {
            tracing::warn!(path = %path.display(), %error, "SSH 记忆写不进设置文件");
        }
    }

    /// `set_ai_write_allowed`（票 ai-input-visibility/04）：翻全局「AI 写」开关。
    /// 界面外壳（状态栏按钮，票 05）和 MCP 都可调。存核心、不落盘，重启复位
    /// 「允许」。值真变了才广播 `ai_write_changed`（次序归收银台）。
    fn set_ai_write_allowed(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: SetAiWriteAllowedParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => {
                return Response::error(id, format!("set_ai_write_allowed 的参数不对：{error}"));
            }
        };
        if self.ai_write_allowed != params.allowed {
            self.ai_write_allowed = params.allowed;
            // 总闸压过在途待批（票 ai-operation-modes/01）：拨挡即全停，
            // 扣着的审批单全部作废、AI 那头按落拒回答。
            for pending in std::mem::take(&mut self.pending_approvals) {
                self.broadcast_approval_resolved(pending.request, false);
                settle_verdict(
                    pending.request,
                    pending.asks,
                    SWITCHED_OFF_GUIDANCE.to_owned(),
                );
            }
            self.broadcast_ai_write_changed();
        }
        to_response(
            id,
            AiWriteAllowedResult {
                allowed: self.ai_write_allowed,
            },
        )
    }

    /// `set_settings`：全量写回并落盘。回答里是落盘之后的全量设置。
    /// 文件位置定不下来（没给 `settings_path`，环境里也没有惯例位置）就只留内存，如实说明。
    fn set_settings(&mut self, id: Option<u64>, params: Value) -> Response {
        let params: SetSettingsParams = match serde_json::from_value(params) {
            Ok(params) => params,
            Err(error) => return Response::error(id, format!("set_settings 的参数不对：{error}")),
        };
        self.settings = params.settings;
        // 空闲时长变了按新值算：改成了 0 就把挂着的计时摘下来；
        // 没有外壳在就从现在重新挂（改动这一刻算重新起算）。
        self.idle_timeout = (self.settings.idle_exit_seconds > 0)
            .then(|| Duration::from_secs(self.settings.idle_exit_seconds));
        self.idle_deadline = match self.idle_timeout {
            Some(timeout) if self.shells.is_empty() => Some(tokio::time::Instant::now() + timeout),
            _ => None,
        };
        match &self.settings_path {
            Some(path) => {
                if let Err(error) = crate::settings::store(path, &self.settings) {
                    return Response::error(id, format!("设置写不进 {}：{error}", path.display()));
                }
            }
            None => {
                tracing::warn!("设置文件的位置定不下来，这次的设置只留在了内存里");
            }
        }
        to_response(
            id,
            SettingsResult {
                settings: self.settings.clone(),
            },
        )
    }
}

/// 挂起队列「swap-过滤-应答」的公共前半（fire_due、settle_parked_recvs、
/// settle_parked_recvs_as_gone、settle_connects 四处同型）：按 `wanted` 把要
/// 处理的条目整个拿走，其余原样放回、先后顺序不变。应答的那一半留在调用方——
/// 回答要用到整个 `self`，过滤和应答只能分两步。
fn drain_where<T>(queue: &mut Vec<T>, mut wanted: impl FnMut(&T) -> bool) -> Vec<T> {
    let mut rest = Vec::new();
    std::mem::swap(&mut rest, queue);
    let mut taken = Vec::new();
    for item in rest {
        if wanted(&item) {
            taken.push(item);
        } else {
            queue.push(item);
        }
    }
    taken
}

/// 窗口问到点人还没批的「还在等」回答（票 ai-write-waiting）：成功形状、
/// `pending` 是判别标志、单号供续问。
fn pending_answer(id: Option<u64>, request: u64) -> Response {
    Response::ok(
        id,
        serde_json::to_value(SendResult {
            sent: 0,
            note: PENDING_NOTE.to_owned(),
            pending: true,
            request: Some(request),
        })
        .expect("结果一定能转成 JSON"),
    )
}

/// 裁决（拒/审批超时/页面关/总闸）落答（票 ai-write-waiting）：最后一问拿裁决
/// 的回答（id 带回那一问的调用 id，客户端按号认答），其余还扣着的问按「还在
/// 等」作废——客户端一次只问一条，正常只有最后一问在扣。
fn settle_verdict(request: u64, mut asks: Vec<Ask>, guidance: String) {
    if let Some(ask) = asks.pop() {
        let _ = ask.reply.send(Response::error(ask.id, guidance));
    }
    for ask in asks {
        let _ = ask.reply.send(pending_answer(ask.id, request));
    }
}

/// 第 `index` 个页面在方法参数里的写法。
fn page_ref(index: usize) -> String {
    format!("gui:{index}")
}

/// 清单指纹的单页条目（收银台 [`Core::settle_and_reply`] 前后各比一整份）。
type PageSignatureItem = (PageKey, PageState, Option<String>, usize);

/// 页面清单的便宜指纹：位置、稳定键、三态、回到已关闭的原因、客户端个数。
/// [`Core::handle_message`] 前后各算一遍，指纹变了才广播 [`CoreEvent::PagesChanged`]。
/// 指纹认哪些字段由下面的 diff 测试钉住（`pages_signature_tells_apart_...`）。
fn pages_signature(pages: &[PageSession]) -> Vec<PageSignatureItem> {
    pages
        .iter()
        .map(|session| {
            (
                session.key(),
                session.state(),
                session.reason().map(str::to_owned),
                session.clients().len(),
            )
        })
        .collect()
}

/// 页面种类的 key 建出对应种类的页面：`new_page`、恢复、首次默认共用这一份
/// 对照。未知 key 给不出页面（调用方各按自己的语义报错或跳过）。
fn kind_from_key(key: &str) -> Option<PageKind> {
    match key {
        "send_receive" => Some(PageKind::SendReceive {
            mode: SendReceiveMode::Serial,
            serial: Default::default(),
            sr: Box::new(crate::send_receive::SendReceiveState::new()),
        }),
        "terminal" => Some(PageKind::Terminal {
            serial: Default::default(),
            ssh: Default::default(),
            mode: TermMode::Serial,
            term: Box::default(),
        }),
        _ => None,
    }
}

/// 文件选择对话框的起点：家目录；拿不到就当前目录。
fn home_dir() -> std::path::PathBuf {
    std::env::var_os("HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_default()
}

/// 结果能转成 JSON 就包成回答。
fn to_response<T: serde::Serialize>(id: Option<u64>, result: T) -> Response {
    match serde_json::to_value(result) {
        Ok(value) => Response::ok(id, value),
        Err(error) => Response::error(id, format!("结果转不成 JSON：{error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::page::SendReceiveMode;

    /// 一份「清单模样」素净的页面：收发页、串口、没开连接。
    fn session(key: u32) -> PageSession {
        PageSession::new(
            PageKey(key),
            PageKind::SendReceive {
                mode: SendReceiveMode::Serial,
                serial: Default::default(),
                sr: Box::new(crate::send_receive::SendReceiveState::new()),
            },
            "收发".to_owned(),
        )
    }

    /// connect 参数：串口打开动作，设备用假名（连不上也行，本测试只看三态）。
    fn connect_open() -> dbg_core::wire::ConnectParams {
        let mut params: dbg_core::wire::ConnectParams =
            serde_json::from_value(json!({ "page": "gui:0", "open": true })).unwrap();
        params.device = Some("/dev/ttyTEST".to_owned());
        params
    }

    /// 外壳可见的「清单模样」字段，一条一条登记在这里：每条构造只差这一个
    /// 字段的两份会话，断言指纹必不同。
    ///
    /// 扩展方式（将来加字段的占位说明）：给 [`PageSession`] 加了任何外壳看得到、
    /// 影响清单模样的字段时，在这里补一条只差它的登记，再让 [`pages_signature`]
    /// 认它——本测试当场红灯逼你两处一起动，外壳不再失明。例如将来给页面加
    /// 「录制中」标记：
    ///
    /// ```ignore
    /// // 登记处：两份会话只差 recording
    /// let (mut a, mut b) = (session(1), session(1));
    /// a.start_recording(...);
    /// assert_ne!(pages_signature(&[a]), pages_signature(&[b]), "录制中不进指纹");
    /// ```
    #[tokio::test]
    async fn pages_signature_tells_apart_sessions_differing_in_any_visible_field() {
        let (core, _rx) = test_handle();

        // 稳定 key：同位置不同会话分得开。
        assert_ne!(
            pages_signature(&[session(1)]),
            pages_signature(&[session(2)]),
            "稳定 key 不进指纹"
        );

        // 三态：一条在连接中，一条没开。
        let mut connecting = session(1);
        connecting.connect(&connect_open(), &core).unwrap();
        assert_eq!(connecting.state(), PageState::Connecting);
        assert_ne!(
            pages_signature(&[connecting]),
            pages_signature(&[session(1)]),
            "三态不进指纹"
        );

        // 回到已关闭的原因：主动关闭（无原因）与废了（带原因）分得开。
        let mut torn_down = session(1);
        torn_down.note_closed("串口拔了".to_owned());
        assert_eq!(torn_down.reason(), Some("串口拔了"));
        assert_ne!(
            pages_signature(&[torn_down]),
            pages_signature(&[session(1)]),
            "关闭原因不进指纹"
        );

        // 客户端个数：TCP Server 页有客户端连着与空着分得开。
        let mut with_client = session(1);
        with_client.set_clients(vec!["127.0.0.1:5000".to_owned()]);
        assert_ne!(
            pages_signature(&[with_client]),
            pages_signature(&[session(1)]),
            "客户端个数不进指纹"
        );
    }
}
