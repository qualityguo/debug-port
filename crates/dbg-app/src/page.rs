//! 页面会话：一个页面 = 一种页面种类 + 一条连接 + 它的字节流。
//!
//! 外壳只能用类型化命令操作页面，按种类分发；给错命令报错，不静默忽略。
//! 连接守护（M0 的 `spawn_connection`）挪进了会话：08/09 的事件面照吃，
//! 页面状态机三态——已关闭、连接中、已打开。

use std::num::NonZeroU16;

use bytes::Bytes;
use dbg_core::hex::{parse_hex_text, to_hex_display};
use dbg_core::scrub::{LogScrubber, Scrubber};
use dbg_core::tap::StreamLog;
use dbg_core::wire::{
    ClearScreenParams, ClearScreenResult, ConnectParams, LogResult, PageInfo, PageState,
    RecordKind, RecordParams, RecordResult, SaveSnapshotParams, SaveSnapshotResult, ScreenResult,
    SendParams, SendResult, SerialParamsInfo, SetTermSizeParams, SetTermSizeResult,
};

use crate::record::RecordFile;
use dbg_transport::{
    DataBits, Event, FlowControl, NetSpec, Parity, Peer, SerialSpec, Spec, SshSpec, StopBits,
};
use serde_json::{Value, json};
use tokio::sync::mpsc;
use tokio::task::JoinHandle;

use crate::core::{CoreHandle, ToCore};
use crate::send_receive::SendReceiveState;

/// 页面会话的稳定键：创建时从 1 依次分，关页不回收。连接守护拿它认路，
/// 外壳的读游标也按它记账。流帧头上的页号不是它——那是按位置编的（见 core.rs）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct PageKey(pub u32);

/// 页面的连接到了哪一步。三态，在 `pages` 里看得见。
pub enum Phase {
    /// 已关闭：没有连接，或连接废了。`reason` 是串口拔出、远端断开这类错误留下的；
    /// 主动关闭不算错，没有原因。
    Closed { reason: Option<String> },
    /// 连接中：打开动作还在路上。TCP Client 打开立即返回，握手成功才转已打开，
    /// 旧版界面的「连接中…」就挂在这一段（established 信号的实物）。
    Connecting,
    /// 已打开：连接已建立，往 `writer` 写就是发给板子。
    Open {
        writer: mpsc::UnboundedSender<ConnMsg>,
    },
}

/// 往连接守护送的东西：要发的字节（UDP 另带发送目标），或对 TCP Server
/// 客户端的断开指令。
pub enum ConnMsg {
    /// `peer` 只有 UDP 用：远程主机栏的发送目标（`ip:port`），其余连接方式
    /// 传 `None`（TCP/串口的目标归连接本身）。
    Data { data: Bytes, peer: Option<String> },
    /// `None` = 全部（旧版的空串），`Some(peer)` = 指定的那一个。
    Disconnect { peer: Option<String> },
    /// 终端行列同步给远端伪终端（SSH 的 window-change；串口没有行列，
    /// 连接那边什么都不做）。
    Resize { cols: u16, rows: u16 },
}

/// 「写」的来源标（票 ai-input-visibility/02）：字节流里没有「谁打的」信息，
/// 核心在写入口把来源记住。`ai_input` 事件（票 02）、屏蔽 AI 写（票 04）、
/// 记录的 `[AI]` 前缀（票 06）都认这个标。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WriteSource {
    /// AI 经 MCP 外壳的 send/send_and_wait 写入。
    Ai,
    /// 人经界面外壳键入。
    Human,
}

/// 页面上的类型化命令。每种页面种类各有一套，给错的报错。
pub enum PageCommand {
    /// `send`：终端页是键入（旧版 send_bytes）；收发页的发送路径在票 14 落。
    /// 来源标跟着命令走（票 02）：AI 的 send 落页后广播 `ai_input` 事件。
    Send {
        params: SendParams,
        source: WriteSource,
    },
    /// `update_options`：收发页的选项更新（接收设置加字符集；发送侧选项随票 14）。
    UpdateOptions(dbg_core::wire::UpdateOptionsParams),
    /// `clear_counters`：把 RX/TX 计数归零。
    ClearCounters,
    /// `screen`：终端页读仿真屏幕，收发页读接收日志的尾部（票 13 的半边）。
    Screen,
    /// `clear_screen`：清终端页的屏幕。已订阅外壳由核心广播清屏帧。
    ClearScreen(ClearScreenParams),
    /// `set_term_size`：终端行列同步。行列写进核心屏幕尺寸，
    /// SSH 连接再同步远端伪终端。
    SetTermSize(SetTermSizeParams),
    /// `record`：开/关记录文件。路径取页面存着的选中路径。
    Record(RecordParams),
    /// `log`：完整日志（收发页）或当前屏幕加 note（终端页）。
    Log,
}

/// 页面种类。收发页、终端页各自实现自己的命令集与信息（旧版 `_page_info`
/// 按 `do_send`/`send_bytes` 的属性分派，这里改成显式的种类）。
pub enum PageKind {
    /// 收发页：按帧收发数据的页面种类。接收路径（分片合并、显示日志、计数、
    /// 选项）在 [`SendReceiveState`]；发送路径在票 14 落。
    SendReceive {
        mode: SendReceiveMode,
        serial: SerialSide,
        sr: Box<SendReceiveState>,
    },
    /// 终端页：交互式终端。第一个立起来的实体种类，M0 的键入路径在这里。
    Terminal {
        serial: SerialSide,
        ssh: SshSide,
        mode: TermMode,
        /// 核心里的仿真屏幕（ADR 0002）：吃和订阅同一份字节流。
        /// vt100 解析器内部是一整片格子，装在 Box 里别撑大枚举。
        term: Box<TermScreen>,
    },
}

/// 终端页在核心里的屏幕：vt100 解析字节流养出来的那一份（ADR 0002）。
/// MCP 的 `screen` 直接读它；界面（M4）用字节流自己渲染 xterm.js，两处所见一致
/// （spec Implementation Decisions）。终端仿真库不做接缝（spec Testing Decisions）：
/// vt100 在这里是实现细节，测试断言的是 `screen` 返回的文本和尺寸。
pub struct TermScreen {
    parser: vt100::Parser,
}

impl TermScreen {
    /// 80x24 起步（旧版 pyte `HistoryScreen(80, 24)`；SSH 伪终端也按这个尺寸申请，
    /// 之后随 `set_term_size` 长到界面报来的行列）。
    fn new() -> Self {
        TermScreen {
            parser: vt100::Parser::new(
                NonZeroU16::new(24).expect("24 不为 0"),
                NonZeroU16::new(80).expect("80 不为 0"),
                0,
            ),
        }
    }

    /// 字节流的一段喂进屏幕。跨片的半个 UTF-8 字符由解析器攒着等下一片，
    /// 不出乱码（终端字符集固定 UTF-8、增量解码）。
    fn feed(&mut self, data: &[u8]) {
        self.parser.process(data);
    }

    /// 行列写进屏幕尺寸（旧版 apply_term_size 的 `screen.resize(rows, cols)`）。
    fn set_size(&mut self, cols: u16, rows: u16) {
        self.parser.set_size(
            NonZeroU16::new(rows).expect("行列已在上游校验过"),
            NonZeroU16::new(cols).expect("行列已在上游校验过"),
        );
    }

    /// 屏幕现在的行列。
    fn size(&self) -> (u16, u16) {
        // vt100 的 size 返回 (rows, cols)，这里换成界面叫法在前。
        let (rows, cols) = self.parser.screen().size();
        (cols.get(), rows.get())
    }

    /// 屏幕内容（旧版 ipc.py `_screen` 的终端页半边）：每行去尾空白、去尾空行，
    /// 行间以换行相连；`size` 是 `列x行` 字符串。
    fn snapshot(&self) -> (String, String) {
        let (cols, rows) = self.size();
        // 行尾空白照旧版 rstrip：显式写进格子的空格也不留。
        let mut lines: Vec<String> = self
            .parser
            .screen()
            .rows(0, cols)
            .map(|line| line.trim_end().to_owned())
            .collect();
        while lines.last().is_some_and(|line| line.is_empty()) {
            lines.pop();
        }
        (lines.join("\n"), format!("{cols}x{rows}"))
    }
}

impl Default for TermScreen {
    fn default() -> Self {
        Self::new()
    }
}

/// 终端页的连接方式（旧版 conn_type_combo 的两格）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TermMode {
    Serial,
    Ssh,
}

/// 收发页 `connect` 的换型目标（旧版 conn_type_combo 的四格）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SendReceiveType {
    Serial,
    TcpClient,
    TcpServer,
    Udp,
}

/// `connect` 的 conn_type 标签换成换型目标。页面信息里的标签是连字符
/// （`tcp-client`），票面与旧版写法是下划线（`tcp_client`），两种都认。
fn send_receive_type(label: &str) -> Result<SendReceiveType, String> {
    match label.to_ascii_lowercase().replace('-', "_").as_str() {
        "serial" => Ok(SendReceiveType::Serial),
        "tcp_client" => Ok(SendReceiveType::TcpClient),
        "tcp_server" => Ok(SendReceiveType::TcpServer),
        "udp" => Ok(SendReceiveType::Udp),
        other => Err(format!(
            "不认识的连接类型: '{other}'(收发页可选: serial/tcp_client/tcp_server/udp)"
        )),
    }
}

/// [`PageSession::refill_send_receive`] 的回报：这次调用把页面配置动了哪一半。
/// 目标（网络 host/port）与串口五参数分开数——两半都算「动了」，连接开着调用
/// 方都要先断旧连接重连（票 panel-create-draft/04：原先参数只变不算，已连接
/// 页面拿到 ok 却不重连）。
#[derive(Default)]
struct Refilled {
    target: bool,
    serial_params: bool,
}

impl Refilled {
    /// 动没动：任一半动了都算。
    fn changed(&self) -> bool {
        self.target || self.serial_params
    }
}

/// `connect` 里网络目标的端口：必填，0 不算端口（旧版界面拦非法端口的接口侧等价）。
fn connect_net_port(params: &ConnectParams) -> Result<u16, String> {
    match params.port {
        Some(0) | None => Err("端口非法：端口必须是 1..65535 的整数".to_owned()),
        Some(port) => Ok(port),
    }
}

/// UDP 发送目标的格式预检（`ip:port`，与 dbg-transport `parse_peer` 同规则）。
/// 在页面这层拦下报错回调用方，不让坏目标悄悄死在连接守护的冲刷里
/// （旧版界面的「请先填写远程主机 IP:端口」权威语义）。
fn check_udp_peer(peer: &str) -> Result<(), String> {
    let bad = || "远程主机要填成 IP:端口".to_owned();
    let (host, port) = peer.rsplit_once(':').ok_or_else(bad)?;
    if host.is_empty()
        || !port.bytes().all(|byte| byte.is_ascii_digit())
        || port.parse::<u16>().is_err()
        || host.parse::<std::net::IpAddr>().is_err()
    {
        return Err(bad());
    }
    Ok(())
}

impl SendReceiveMode {
    /// 这个连接方式对应哪个换型目标（评审 F：type↔mode 配对的读方向，
    /// matches_kind 走它，不再另写一份级联）。
    fn kind(&self) -> SendReceiveType {
        match self {
            Self::Serial => SendReceiveType::Serial,
            Self::TcpClient(_) => SendReceiveType::TcpClient,
            Self::TcpServer(_) => SendReceiveType::TcpServer,
            Self::Udp(_) => SendReceiveType::Udp,
        }
    }
}

impl SendReceiveType {
    /// type↔mode 配对的唯一翻译处（评审 F）：换型目标落到连接方式只此一份——
    /// 串口不带网络目标；网络三型的目标从 `connect` 的 host/port 来（端口必填）。
    /// 端口的懒校验保住原语义：换去串口时不查 port。
    fn to_mode(self, params: &ConnectParams) -> Result<SendReceiveMode, String> {
        let net = || -> Result<NetTarget, String> {
            Ok(NetTarget {
                host: params
                    .host
                    .clone()
                    .unwrap_or_else(|| "127.0.0.1".to_owned()),
                port: connect_net_port(params)?,
            })
        };
        Ok(match self {
            Self::Serial => SendReceiveMode::Serial,
            Self::TcpClient => SendReceiveMode::TcpClient(net()?),
            Self::TcpServer => SendReceiveMode::TcpServer(net()?),
            Self::Udp => SendReceiveMode::Udp(net()?),
        })
    }
}

/// 收发页的连接方式（旧版 conn_type_combo 的四格：串口 + 三种网络）。
#[derive(Debug, Clone)]
pub enum SendReceiveMode {
    Serial,
    TcpClient(NetTarget),
    TcpServer(NetTarget),
    Udp(NetTarget),
}

/// 网络连接的对面：`主机:端口`。
#[derive(Debug, Clone)]
pub struct NetTarget {
    host: String,
    port: u16,
}

impl NetTarget {
    fn display(&self) -> String {
        format!("{}:{}", self.host, self.port)
    }

    fn net_spec(&self) -> NetSpec {
        NetSpec {
            host: self.host.clone(),
            port: self.port,
        }
    }
}

/// 页面现在的连接方式是不是这个换型目标（同型不算换）。
fn matches_kind(kind: &PageKind, want: SendReceiveType) -> bool {
    match kind {
        PageKind::SendReceive { mode, .. } => mode.kind() == want,
        PageKind::Terminal { .. } => false,
    }
}

/// 串口参数折算成读回的 wire 形状（标签与 `connect` 收的同一套，读回的值可以
/// 直接喂回去；票 panel-create-draft/06）。
fn serial_params_info(params: &SerialParams) -> SerialParamsInfo {
    SerialParamsInfo {
        baud: params.baud,
        data_bits: match params.data_bits {
            DataBits::Five => 5,
            DataBits::Six => 6,
            DataBits::Seven => 7,
            DataBits::Eight => 8,
        },
        stop_bits: match params.stop_bits {
            StopBits::One => 1,
            StopBits::Two => 2,
        },
        parity: match params.parity {
            Parity::None => "none",
            Parity::Odd => "odd",
            Parity::Even => "even",
        }
        .to_owned(),
        flow_control: match params.flow_control {
            FlowControl::None => "none",
            FlowControl::Hardware => "rtscts",
            FlowControl::Software => "xonxoff",
        }
        .to_owned(),
    }
}

/// 串口一侧的连接参数（旧版收发页的波特率/数据位/停止位/校验/流控五个控件）。
/// 默认 115200 8N1 无流控（旧版界面的默认值）；`connect` 给了就换。
#[derive(Debug, Clone)]
struct SerialParams {
    baud: u32,
    data_bits: DataBits,
    stop_bits: StopBits,
    parity: Parity,
    flow_control: FlowControl,
}

impl Default for SerialParams {
    fn default() -> Self {
        SerialParams {
            baud: 115_200,
            data_bits: DataBits::Eight,
            parity: Parity::None,
            stop_bits: StopBits::One,
            flow_control: FlowControl::None,
        }
    }
}

impl SerialParams {
    /// `connect` 给的串口参数填进来，非法值报错（报错时状态一个不动）。
    /// 回来动没动：动了且连接开着，调用方先断旧连接（旧版「换参数先断开」
    /// 与换设备同一语义）。
    fn apply(
        &mut self,
        baud: Option<u32>,
        data_bits: Option<u8>,
        stop_bits: Option<u8>,
        parity: Option<&str>,
        flow_control: Option<&str>,
    ) -> Result<bool, String> {
        let mut changed = false;
        if let Some(baud) = baud {
            if baud == 0 {
                return Err("波特率必须是正整数".to_owned());
            }
            changed |= self.baud != baud;
            self.baud = baud;
        }
        if let Some(bits) = data_bits {
            let value = match bits {
                5 => DataBits::Five,
                6 => DataBits::Six,
                7 => DataBits::Seven,
                8 => DataBits::Eight,
                other => return Err(format!("数据位必须是 5、6、7 或 8，收到 {other}")),
            };
            changed |= self.data_bits != value;
            self.data_bits = value;
        }
        if let Some(bits) = stop_bits {
            let value = match bits {
                1 => StopBits::One,
                2 => StopBits::Two,
                other => return Err(format!("停止位必须是 1 或 2，收到 {other}")),
            };
            changed |= self.stop_bits != value;
            self.stop_bits = value;
        }
        if let Some(label) = parity {
            let value = match label {
                "none" => Parity::None,
                "odd" => Parity::Odd,
                "even" => Parity::Even,
                other => {
                    return Err(format!("校验必须是 none、odd 或 even，收到 {other}"));
                }
            };
            changed |= self.parity != value;
            self.parity = value;
        }
        if let Some(label) = flow_control {
            let value = match label {
                "none" => FlowControl::None,
                "rtscts" => FlowControl::Hardware,
                "xonxoff" => FlowControl::Software,
                other => {
                    return Err(format!("流控必须是 none、rtscts 或 xonxoff，收到 {other}"));
                }
            };
            changed |= self.flow_control != value;
            self.flow_control = value;
        }
        Ok(changed)
    }
}

/// 串口一侧的配置：设备列表、当前选择和连接参数（旧版 port_combo 加参数控件）。
#[derive(Debug, Default)]
pub struct SerialSide {
    device: Option<String>,
    devices: Vec<String>,
    params: SerialParams,
}

impl SerialSide {
    /// 按页面存着的参数建一条串口连接（默认 115200 8N1 无流控，`connect` 可换）。
    fn spec(&self) -> Option<Spec> {
        Some(Spec::Serial(SerialSpec {
            port: self.device.clone()?,
            baud: self.params.baud,
            data_bits: self.params.data_bits,
            parity: self.params.parity,
            stop_bits: self.params.stop_bits,
            flow_control: self.params.flow_control,
        }))
    }

    /// 选设备；不在列表里就补进去再选（旧版 `_connect` 对新插设备的做法）。
    fn select(&mut self, device: &str) {
        if !self.devices.iter().any(|known| known == device) {
            self.devices.push(device.to_owned());
        }
        self.device = Some(device.to_owned());
    }

    /// `connect` 给的串口参数填进来。非法值报错（状态一个不动）；回来动没动——
    /// 动了且连接开着，调用方先断旧连接（换设备/换模式的同一语义）。
    fn apply_params(&mut self, params: &ConnectParams) -> Result<bool, String> {
        self.params.apply(
            params.baud,
            params.data_bits,
            params.stop_bits,
            params.parity.as_deref(),
            params.flow_control.as_deref(),
        )
    }
}

/// SSH 一侧的配置（旧版 terminal 页的四个输入框）。
#[derive(Debug, Default, Clone)]
pub struct SshSide {
    host: String,
    port: u16,
    user: String,
    password: String,
}

impl SshSide {
    /// 旧版 `current_device` 的形状：`ssh://[user@]host:port`，host 没填按 127.0.0.1。
    fn display(&self) -> String {
        let host = if self.host.is_empty() {
            "127.0.0.1"
        } else {
            &self.host
        };
        if self.user.is_empty() {
            format!("ssh://{host}:{}", self.port)
        } else {
            format!("ssh://{}@{host}:{}", self.user, self.port)
        }
    }

    fn spec(&self) -> Spec {
        Spec::Ssh(SshSpec {
            host: if self.host.is_empty() {
                "127.0.0.1".to_owned()
            } else {
                self.host.clone()
            },
            port: self.port,
            user: self.user.clone(),
            password: self.password.clone(),
        })
    }
}

impl PageKind {
    /// 启动配置的连接长成哪种页面：串口和 SSH 归终端页（M0 起的约定，键入路径在），
    /// 网络三种归收发页（旧版只有收发页有网络模式）。
    pub fn from_startup_spec(spec: &Spec) -> Self {
        match spec {
            Spec::Serial(serial) => PageKind::Terminal {
                serial: SerialSide {
                    device: Some(serial.port.clone()),
                    devices: vec![serial.port.clone()],
                    params: SerialParams {
                        baud: serial.baud,
                        data_bits: serial.data_bits,
                        parity: serial.parity,
                        stop_bits: serial.stop_bits,
                        flow_control: serial.flow_control,
                    },
                },
                ssh: SshSide::default(),
                mode: TermMode::Serial,
                term: Box::new(TermScreen::default()),
            },
            Spec::Ssh(ssh) => PageKind::Terminal {
                serial: SerialSide::default(),
                ssh: SshSide {
                    host: ssh.host.clone(),
                    port: ssh.port,
                    user: ssh.user.clone(),
                    password: ssh.password.clone(),
                },
                mode: TermMode::Ssh,
                term: Box::new(TermScreen::default()),
            },
            Spec::TcpClient(net) => PageKind::send_receive(SendReceiveMode::TcpClient(net.into())),
            Spec::TcpServer(net) => PageKind::send_receive(SendReceiveMode::TcpServer(net.into())),
            Spec::Udp(net) => PageKind::send_receive(SendReceiveMode::Udp(net.into())),
        }
    }

    pub(crate) fn send_receive(mode: SendReceiveMode) -> Self {
        PageKind::SendReceive {
            mode,
            serial: SerialSide::default(),
            sr: Box::new(SendReceiveState::new()),
        }
    }

    /// 默认标题的词根（旧版页面种类的 title）。
    pub fn title_root(&self) -> &'static str {
        match self {
            PageKind::SendReceive { .. } => "收发",
            PageKind::Terminal { .. } => "终端",
        }
    }
}

impl From<&NetSpec> for NetTarget {
    fn from(net: &NetSpec) -> Self {
        NetTarget {
            host: net.host.clone(),
            port: net.port,
        }
    }
}

/// 终端页的记录：清洗器从勾选那一刻起干净起步（旧版开记录时重建 `_LogScrubber`），
/// 跨包的控制序列状态跟着记录走。
struct TerminalRecord {
    file: RecordFile,
    scrubber: LogScrubber,
}

/// 一个页面会话。核心消息循环之外谁都不碰它。
pub struct PageSession {
    key: PageKey,
    title: String,
    kind: PageKind,
    phase: Phase,
    /// 连接守护任务。关页、换设备、换模式时被掐断，连接随之按主动关闭收尾。
    guard: Option<JoinHandle<()>>,
    /// 这个页面的字节流：收到的全部字节，核心保留最近的一段。
    pub stream: StreamLog,
    /// TCP Server 页的存活客户端（"ip:port"），其他种类是空的。
    clients: Vec<String>,
    /// 屏幕清过没有（清屏接口、换目标重开），核心把清屏通知广播完就摘走。
    screen_cleared: bool,
    /// 上次连接的目标（旧版 `_last_target`）：同目标重连保留画面，换了才清屏重来。
    last_target: Option<String>,
    /// 选中的本地路径（旧版记录文件和数据源共用的那份）：存在核心里，外壳刷新后还在。
    selected_path: Option<String>,
    /// 终端页开着的记录。收发页的记录在 [`SendReceiveState`] 里（接收/发送路径都要写）。
    terminal_record: Option<TerminalRecord>,
    /// 攒着没广播的 AI 输入（票 02）：AI 的 send 真写到连接上了才记，核心
    /// 在回答 send 之前取走广播 [`CoreEvent::AiInput`]。人的写、hex 发送（没有
    /// 原文）、没发出去的（`sent == 0`）都不记。意图（票 ai-operation-modes/02）
    /// 跟着原文一起攒：核心只透传，不解析。
    pending_ai_input: Option<PendingAiInput>,
}

/// 攒着的 AI 输入：原文必带（没有原文根本不记），意图可缺（票 ai-operation-modes/02）。
/// 核心在回答 send 之前取走广播（`take_ai_input`），crate 内可见。
#[derive(Debug)]
pub(crate) struct PendingAiInput {
    pub text: String,
    pub intent: Option<String>,
}

impl PageSession {
    pub fn new(key: PageKey, kind: PageKind, title: String) -> Self {
        PageSession {
            key,
            title,
            kind,
            phase: Phase::Closed { reason: None },
            guard: None,
            stream: StreamLog::new(),
            clients: Vec::new(),
            screen_cleared: false,
            last_target: None,
            selected_path: None,
            terminal_record: None,
            pending_ai_input: None,
        }
    }

    pub fn key(&self) -> PageKey {
        self.key
    }

    /// 这是不是终端页（审批门的归类口径）：终端页的文本按命令归（首词），
    /// 其余按帧整段归。
    pub fn is_terminal(&self) -> bool {
        !matches!(&self.kind, PageKind::SendReceive { .. })
    }

    pub fn title(&self) -> &str {
        &self.title
    }

    pub fn is_open(&self) -> bool {
        matches!(self.phase, Phase::Open { .. })
    }

    /// 终端页 SSH 这侧的凭据（主机、端口、用户）。只有终端页且已在 SSH 模式才给，
    /// 连接开好了之后由核心写进设置（票 21 的 SSH 记忆；密码不进设置）。
    pub fn ssh_credentials(&self) -> Option<(String, u16, String)> {
        match &self.kind {
            PageKind::Terminal {
                mode: TermMode::Ssh,
                ssh,
                ..
            } => Some((ssh.host.clone(), ssh.port, ssh.user.clone())),
            _ => None,
        }
    }

    fn is_busy(&self) -> bool {
        !matches!(self.phase, Phase::Closed { .. })
    }

    /// 连接的三态（[`PageInfo::state`] 的来源）。
    pub fn state(&self) -> PageState {
        match &self.phase {
            Phase::Closed { .. } => PageState::Closed,
            Phase::Connecting => PageState::Connecting,
            Phase::Open { .. } => PageState::Open,
        }
    }

    /// 回到已关闭的原因（串口拔出、远端断开）；主动关闭和开着的时候没有。
    pub fn reason(&self) -> Option<&str> {
        match &self.phase {
            Phase::Closed { reason } => reason.as_deref(),
            _ => None,
        }
    }

    /// `pages` 里这个页面的样子。id 由调用方按位置编好带进来。
    pub fn info(&self, id: String) -> PageInfo {
        let (plugin, conn_type, target, supported, charset, counts) = match &self.kind {
            PageKind::SendReceive { mode, serial, sr } => (
                "send_receive",
                match mode {
                    SendReceiveMode::Serial => "serial",
                    SendReceiveMode::TcpClient(_) => "tcp-client",
                    SendReceiveMode::TcpServer(_) => "tcp-server",
                    SendReceiveMode::Udp(_) => "udp",
                },
                match mode {
                    SendReceiveMode::Serial => serial.device.clone().unwrap_or_default(),
                    SendReceiveMode::TcpClient(net)
                    | SendReceiveMode::TcpServer(net)
                    | SendReceiveMode::Udp(net) => net.display(),
                },
                // send 的发送路径在票 14 落地，screen 随票 13（旧版两页都报全量）。
                vec!["send".to_owned(), "recv".to_owned(), "screen".to_owned()],
                sr.rx_charset().to_owned(),
                Some(sr.counters()),
            ),
            PageKind::Terminal {
                mode, serial, ssh, ..
            } => (
                "terminal",
                match mode {
                    TermMode::Serial => "serial",
                    TermMode::Ssh => "ssh",
                },
                match mode {
                    TermMode::Serial => serial.device.clone().unwrap_or_default(),
                    TermMode::Ssh => ssh.display(),
                },
                // screen 是终端页命令集的一员（旧版两页都报 send/recv/screen）。
                vec!["send".to_owned(), "recv".to_owned(), "screen".to_owned()],
                // 终端页字符集固定 UTF-8（旧版 `_page_info` 的写法）。
                "utf-8".to_owned(),
                None,
            ),
        };
        let (state, reason, connected) = match &self.phase {
            Phase::Closed { reason } => (PageState::Closed, reason.clone(), false),
            Phase::Connecting => (PageState::Connecting, None, false),
            Phase::Open { .. } => (PageState::Open, None, true),
        };
        let (rx_count, tx_count) = counts.unwrap_or((0, 0));
        let send_text = match &self.kind {
            PageKind::SendReceive { sr, .. } => sr.send_edit().to_owned(),
            PageKind::Terminal { .. } => String::new(),
        };
        // 记录与数据源的状态（票 26）：收发页各看各的开关，终端页只有记录。
        let (recording, send_file) = match &self.kind {
            PageKind::SendReceive { sr, .. } => (sr.recording(), sr.send_file()),
            PageKind::Terminal { .. } => (self.terminal_record.is_some(), false),
        };
        // 页面当前生效的串口五参数（票 panel-create-draft/06）：串口模式的页面
        // 才带（连接表单的读回半边）；网络与 SSH 页面是 None。
        let serial_params = match &self.kind {
            PageKind::SendReceive {
                mode: SendReceiveMode::Serial,
                serial,
                ..
            } => Some(serial_params_info(&serial.params)),
            PageKind::Terminal {
                mode: TermMode::Serial,
                serial,
                ..
            } => Some(serial_params_info(&serial.params)),
            _ => None,
        };
        PageInfo {
            id,
            // 稳定 key（票 reorder-stable-identity/01）：会话自己的，随页面信息下发。
            key: self.key.0,
            title: self.title.clone(),
            plugin: plugin.to_owned(),
            connected,
            conn_type: conn_type.to_owned(),
            target,
            charset,
            supported,
            state,
            reason,
            clients: self.clients.clone(),
            rx_count,
            tx_count,
            selected_path: self.selected_path.clone(),
            send_text,
            recording,
            send_file,
            serial_params,
        }
    }

    /// 选中一个本地路径（空串 = 取消选择）。记录文件和数据源共用它。
    pub fn select_path(&mut self, path: String) {
        self.selected_path = if path.is_empty() { None } else { Some(path) };
        if let PageKind::SendReceive { sr, .. } = &mut self.kind {
            sr.set_send_file_path(self.selected_path.clone());
        }
    }

    /// `record`：按勾选/取消开关记录。勾选时路径取页面存着的 `selected_path`；
    /// 没收路径、文件打不开都报错带原因（界面照错误回弹勾选框）。
    pub fn record(&mut self, params: &RecordParams) -> Result<RecordResult, String> {
        if !params.on {
            self.close_recording();
            return Ok(RecordResult {
                recording: false,
                path: self.selected_path.clone(),
                kind: None,
            });
        }
        let path = self
            .selected_path
            .clone()
            .ok_or_else(|| "请先选择记录文件".to_owned())?;
        let kind = params.kind.unwrap_or(RecordKind::Log);
        // 拆分档（2026-12-19 用户口径）：换文件的机制在 RecordFile 里，两页
        // 共用；收发页的界面暂不提供这一档（保留现状），通路照通。
        let limit = params.split.map(|split| split.limit());
        match &mut self.kind {
            PageKind::SendReceive { sr, .. } => sr.start_record(&path, kind, limit)?,
            PageKind::Terminal { .. } => {
                if kind == RecordKind::Data {
                    return Err("终端页记录只能存洗掉控制序列的可读文本".to_owned());
                }
                if self.terminal_record.is_some() {
                    return Err("已在记录中，先停止记录".to_owned());
                }
                self.terminal_record = Some(TerminalRecord {
                    file: RecordFile::open_split(&path, limit)?,
                    // 终端页字符集固定 UTF-8（旧版 `_LogScrubber()` 的默认值）。
                    scrubber: LogScrubber::new("utf-8").expect("终端页字符集固定 UTF-8"),
                });
                return Ok(RecordResult {
                    recording: true,
                    path: Some(path),
                    kind: Some(RecordKind::Log),
                });
            }
        }
        Ok(RecordResult {
            recording: true,
            path: Some(path),
            kind: Some(kind),
        })
    }

    /// 关页或停止记录时的收尾：文件句柄关掉（写入在每条 flush 过，内容是完整的）。
    pub fn close_recording(&mut self) {
        self.terminal_record = None;
        if let PageKind::SendReceive { sr, .. } = &mut self.kind {
            sr.stop_record();
        }
    }

    /// `save_snapshot`（2026-12-19 用户口径「保存当前数据」）：把界面送来的
    /// 现有内容一次性写到文件。文件名与位置界面定（终端日志_年月日_时分秒.txt
    /// 经文件对话框挑），这里只管落盘——新建或覆盖，不追加；空路径报错带原因。
    pub fn save_snapshot(
        &mut self,
        params: &SaveSnapshotParams,
    ) -> Result<SaveSnapshotResult, String> {
        if params.path.is_empty() {
            return Err("请先选择保存位置".to_owned());
        }
        let bytes = params.text.len() as u64;
        std::fs::write(&params.path, params.text.as_bytes())
            .map_err(|error| format!("保存当前数据失败:{error}"))?;
        Ok(SaveSnapshotResult {
            path: params.path.clone(),
            bytes,
        })
    }

    /// `log`：收发页是完整显示日志（含 TX 行）；终端页是当前屏幕加旧版 note 原话。
    pub fn log(&self) -> Result<Value, String> {
        match &self.kind {
            PageKind::SendReceive { sr, .. } => Ok(json!(LogResult {
                text: sr.log_text(),
                note: None,
            })),
            PageKind::Terminal { term, .. } => {
                let (text, _) = term.snapshot();
                Ok(json!(LogResult {
                    text,
                    note: Some(
                        "终端页没有滚动历史日志,以上为当前屏幕;持续留档请在界面勾选「记录」"
                            .to_owned(),
                    ),
                }))
            }
        }
    }

    /// 页面的字符集标签，`recv` 的解码和清洗用它。
    pub fn charset_label(&self) -> &str {
        match &self.kind {
            PageKind::SendReceive { sr, .. } => sr.rx_charset(),
            PageKind::Terminal { .. } => "utf-8",
        }
    }

    /// 页面上的一条类型化命令。按种类分发：给错命令报错，不静默忽略。
    pub fn command(&mut self, command: PageCommand, page_ref: &str) -> Result<Value, String> {
        match command {
            PageCommand::Send { params, source } => self.send(params, source, page_ref),
            PageCommand::UpdateOptions(params) => self.update_options(&params),
            PageCommand::ClearCounters => self.clear_counters(),
            PageCommand::Screen => self.screen(),
            PageCommand::ClearScreen(params) => self.clear_screen(params),
            PageCommand::SetTermSize(params) => self.set_term_size(params),
            PageCommand::Record(params) => self.record(&params).map(|result| json!(result)),
            PageCommand::Log => self.log(),
        }
    }

    /// `update_options`：收发页的选项更新。终端页没有这套选项。
    fn update_options(
        &mut self,
        params: &dbg_core::wire::UpdateOptionsParams,
    ) -> Result<Value, String> {
        let connected = self.is_busy();
        match &mut self.kind {
            PageKind::SendReceive { sr, .. } => {
                sr.set_options(params, connected)?;
                // 旧版的数据源路径与记录路径是同一份：update_options 里给了路径，
                // 页面的选中路径也跟着走（`select_path` 是同一个状态的另一个入口）。
                if let Some(path) = &params.send_file_path {
                    self.selected_path = if path.is_empty() {
                        None
                    } else {
                        Some(path.clone())
                    };
                }
                Ok(Value::Null) // 调用方拿页面信息当回答
            }
            PageKind::Terminal { .. } => Err("终端页没有收发页的选项".to_owned()),
        }
    }

    /// `clear_counters`：RX/TX 计数归零。终端页没有计数，本来就是 0。
    fn clear_counters(&mut self) -> Result<Value, String> {
        match &mut self.kind {
            PageKind::SendReceive { sr, .. } => {
                sr.clear_counters();
                Ok(Value::Null)
            }
            PageKind::Terminal { .. } => Err("终端页没有字节计数".to_owned()),
        }
    }

    /// `screen` 的两半（旧版 `_screen`）：终端页是核心里仿真屏幕的内容；
    /// 收发页是接收日志尾部 40 行。
    fn screen(&self) -> Result<Value, String> {
        match &self.kind {
            PageKind::Terminal { term, .. } => {
                let (text, size) = term.snapshot();
                Ok(json!(ScreenResult { text, size }))
            }
            PageKind::SendReceive { sr, .. } => Ok(json!(ScreenResult {
                text: sr.screen_tail(),
                size: "rx_tail".to_owned(),
            })),
        }
    }

    /// 页面新到了一片数据：收发页把它并进显示日志；终端页没有日志要养。
    /// 游标和字节流在核心那层已经喂过了（暂停不影响它们，旧 `_handle_rx` 的顺序）。
    pub fn receive(&mut self, data: &[u8], peer: Option<&str>) {
        if let PageKind::SendReceive { sr, .. } = &mut self.kind {
            sr.receive(data, peer);
        }
    }

    /// 取走攒下的日志增量：核心统一推给订阅的外壳。
    pub fn drain_appends(&mut self) -> Vec<crate::send_receive::LogAppend> {
        match &mut self.kind {
            PageKind::SendReceive { sr, .. } => sr.drain_appends(),
            PageKind::Terminal { .. } => Vec::new(),
        }
    }

    /// 到点的定时器（合并窗口、自动换行、循环发送）。核心的 select 睡到最早的那个。
    pub fn fire_timers(&mut self, now: tokio::time::Instant) {
        let mut autosend_due = false;
        if let PageKind::SendReceive { sr, .. } = &mut self.kind {
            sr.fire_timers(now);
            autosend_due = sr.take_autosend_due(now);
        }
        if autosend_due {
            // 循环发送走与人工点击同一条发送路径；这一下做不动（连接刚好断了、
            // 内容空了）就悄悄跳过，周期照旧转到被关掉（旧 QTimer 的语义）。
            let _ = self.do_send();
        }
    }

    /// 这个页面下一个要醒的定时器；没有就是 `None`。
    pub fn next_deadline(&self) -> Option<tokio::time::Instant> {
        match &self.kind {
            PageKind::SendReceive { sr, .. } => sr.next_deadline(),
            PageKind::Terminal { .. } => None,
        }
    }

    /// `set_term_size`：终端行列同步（旧版 apply_term_size）。行列写进核心屏幕
    /// 尺寸；连接开着就把行列交给连接守护，SSH 走 08 的 resize 控制操作同步远端
    /// 伪终端（串口没有行列，远端什么都不做）。收发页没有终端屏幕。
    fn set_term_size(&mut self, params: SetTermSizeParams) -> Result<Value, String> {
        let SetTermSizeParams { cols, rows, .. } = params;
        if cols == 0 || rows == 0 {
            return Err("行列必须是正整数".to_owned());
        }
        match &mut self.kind {
            PageKind::Terminal { term, .. } => {
                term.set_size(cols, rows);
                if let Phase::Open { writer } = &self.phase {
                    let _ = writer.send(ConnMsg::Resize { cols, rows });
                }
                Ok(json!(SetTermSizeResult { cols, rows }))
            }
            PageKind::SendReceive { .. } => {
                Err("只有终端页有行列，收发页没有 set_term_size".to_owned())
            }
        }
    }

    /// `clear_screen`：核心屏幕清空（旧版右键菜单「清屏」的接口化）。清屏通知由
    /// 核心广播给已订阅外壳（人和 AI 看到同一份），字节流本身不动。
    /// 收发页没有屏幕。
    fn clear_screen(&mut self, params: ClearScreenParams) -> Result<Value, String> {
        match &mut self.kind {
            PageKind::Terminal { term, .. } => {
                **term = TermScreen::default();
                self.screen_cleared = true;
                Ok(json!(ClearScreenResult {
                    cleared: params.page,
                }))
            }
            PageKind::SendReceive { .. } => {
                Err("只有终端页有屏幕，收发页没有 clear_screen".to_owned())
            }
        }
    }

    /// 页面新到了字节：终端页的屏幕吃同一份字节流，屏幕状态不影响字节流本身
    /// （游标、read_at 补字节照常）。收发页的显示日志在 [`PageSession::receive`]。
    /// 终端页开着记录时，同一片字节经清洗器落盘（旧 `_feed` 的顺序）。
    pub fn note_data(&mut self, data: &[u8]) {
        if let PageKind::Terminal { term, .. } = &mut self.kind {
            term.feed(data);
        }
        if let Some(TerminalRecord { file, mut scrubber }) = self.terminal_record.take() {
            let text = scrubber.feed(data);
            self.terminal_record = if text.is_empty() {
                // 没有可写的文本：记录原样放回（状态机已经吃进的字节在它肚子里）。
                Some(TerminalRecord { file, scrubber })
            } else {
                // 写不进去就停记录（record.rs 的一处收口）：只警告一次，句柄随记录丢掉。
                file.write_text_or_stop(&text)
                    .map(|file| TerminalRecord { file, scrubber })
            };
        }
    }

    /// 核心看一眼：屏幕清过没有，看完摘走。摘完才广播，别的路径不会误报。
    pub fn take_screen_cleared(&mut self) -> bool {
        std::mem::take(&mut self.screen_cleared)
    }

    /// 取走攒着的 AI 输入：核心在回答 send 之前广播 [`CoreEvent::AiInput`]。
    pub fn take_ai_input(&mut self) -> Option<PendingAiInput> {
        self.pending_ai_input.take()
    }

    /// `send` 的两半（旧版 ipc.py `_send`）：
    ///
    /// - 终端页是键入（旧版 send_bytes，M0 原样迁入）：未连接报错、`append_newline`
    ///   只补 `\r`。
    /// - 收发页是「填发送框再点发送」（票 14）：改页面状态（发送框内容、转义、
    ///   回车选项）再走与人工点击同一条发送路径，返回实发字节数（计数差）。
    ///   人在界面上看得见 AI 发了什么（人机共享屏幕）。
    fn send(
        &mut self,
        params: SendParams,
        source: WriteSource,
        page_ref: &str,
    ) -> Result<Value, String> {
        if params.text.is_some() == params.hex.is_some() {
            return Err("text 和 hex 必须二选一".to_owned());
        }
        let open = self.is_open();
        // 终端页是键入；收发页先填发送框和选项（旧 `_send` 的填法）。
        if !matches!(&self.kind, PageKind::SendReceive { .. }) {
            return self.send_terminal(params, source, page_ref);
        }
        if !open {
            return Err("收发页未连接".to_owned());
        }
        let PageKind::SendReceive { sr, .. } = &mut self.kind else {
            unreachable!("上面查过是收发页")
        };
        // hex 把显示格式回填发送框，文本走界面同一套转义解析；
        // append_newline 等同勾上发送框的回车选项。
        match (params.text.as_deref(), params.hex.as_deref()) {
            (Some(text), _) => sr.fill_text(text),
            (None, Some(hex)) if !hex.trim().is_empty() => {
                let data = parse_hex_text(hex)?;
                sr.fill_hex_display(to_hex_display(&data));
            }
            // 空 HEX 当没填（发送框空着点发送，2026-12-20 默认编码 HEX 后是
            // 发送按钮的常路）：这里不回填也不报错，往下走 do_send 按页面
            // 状态发——挂着文件数据源时取文件字节。与空文本同款待遇：文件
            // 分支在 prepare_payload 最先，真没得发时那头照样报「发送内容
            // 为空」。此前空 HEX 在这层就 parse_hex_text 报错，把文件分支
            // 整个短路了（record 501 的红、也是人的发送按钮在默认 HEX 下
            // 挂数据源必红的根）。
            (None, Some(_)) => {}
            (None, None) => unreachable!("顶部查过 text/hex 二选一"),
        }
        sr.set_send_newline(params.append_newline);

        // 与人工点击同一条发送路径（旧 do_send）；实发字节数就是发送前后的计数差
        // （发送成功才记账，写不出去计数不动）。
        let sent = self.do_send()?;
        if let PageKind::SendReceive { sr, .. } = &mut self.kind {
            sr.supplement_tx_line(sent as u64);
        }
        // AI 的 send 真发出去才记（`sent == 0` 是没有收件人或写失败，没落页）。
        if sent > 0 {
            self.note_ai_input(source, params.text.as_deref(), params.intent.as_deref());
        }
        Ok(json!(SendResult {
            sent,
            note: "内容已填入发送框并按界面当前设置发送".to_owned(),
            pending: false,
            request: None,
        }))
    }

    /// `send` 的终端页语义（旧版 ipc.py `_send` 的 send_bytes 路径，M0 原样迁入）：
    /// 等同键入、未连接报错、`append_newline` 只补 `\r`。
    fn send_terminal(
        &mut self,
        params: SendParams,
        source: WriteSource,
        page_ref: &str,
    ) -> Result<Value, String> {
        let Phase::Open { writer } = &self.phase else {
            return Err("终端页未连接".to_owned());
        };
        let mut data = match (params.text.as_deref(), params.hex.as_deref()) {
            (Some(text), _) => text.as_bytes().to_vec(),
            (None, Some(hex)) => parse_hex_text(hex)?,
            (None, None) => unreachable!("顶部查过 text/hex 二选一"),
        };
        // 补一个回车：等同按一次 Enter，只发 \r。伪终端的行规程自己把它转成
        // 换行，补 \r\n 就多出一个空行（旧版 ipc.py 的注释原话：SSH pty 的 icrnl
        // 会把 \r 转成 \n，残留的那个会被下一次交互式读吃掉，极难排查）。
        if params.append_newline {
            data.extend_from_slice(b"\r");
        }
        let sent = data.len();
        // 写不进去说明连接刚好断了，这不是成功，别骗调用方。
        writer
            .send(ConnMsg::Data {
                data: Bytes::from(data),
                peer: None,
            })
            .map_err(|_| format!("{page_ref} 的连接刚好断了，没发出去"))?;
        // AI 键入的原文记账（`note_ai_input`，票 02）；hex 没有原文不记。开着记录
        // 时同一拍把 `[AI] ` 前缀段写进记录文件（票 06）：走日志文件的独立写行，
        // 不进清洗器的字节输入，scrub 状态机照常吃回显，两边互不干扰。
        self.note_ai_input(source, params.text.as_deref(), params.intent.as_deref());
        Ok(json!(SendResult {
            sent,
            note: "字节已按键盘输入写入连接".to_owned(),
            pending: false,
            request: None,
        }))
    }

    /// AI 的 send 真落到页面上才记账（票 ai-input-visibility/02）：攒着原文等核心
    /// 在回答 send 之前取走广播 `ai_input`。hex 发送没有原文、人的 send 不是 AI——
    /// 都不记。收发页 `send` 与终端页 `send_terminal` 两处发送路径共用的记账形状
    /// （评审修复收拢于此）；收发页没有终端记录，前缀段那半边在那里自然空过。
    /// 意图（票 ai-operation-modes/02）跟着原文一起攒，核心只透传。
    fn note_ai_input(&mut self, source: WriteSource, text: Option<&str>, intent: Option<&str>) {
        if source == WriteSource::Ai
            && let Some(text) = text
        {
            self.pending_ai_input = Some(PendingAiInput {
                text: text.to_owned(),
                intent: intent.map(str::to_owned),
            });
            self.write_ai_record_segment(text);
        }
    }

    /// AI 输入段落记录（票 ai-input-visibility/06）：终端页开着记录时，AI 发送的
    /// 文本以 `[AI] ` 前缀单独成行写进记录文件。走日志文件的独立写行，不进清洗器
    /// 的字节输入——清洗状态机照常吃回显字节，两边互不干扰。写不进去照旧停记录。
    ///
    /// 文本载荷落盘前独立洗一遍（评审修复）：AI 发的文本可能带 ANSI/OSC 序列，
    /// 原样落进记录违反「记录的是 scrub 后的可读文本」。这里对这一段单开一次
    /// 全新状态机（洗完即弃），不复用主清洗器——前缀段是注记不是流内容，它
    /// 序列吃到一半的状态不该污染主状态机正在吃的回显。
    fn write_ai_record_segment(&mut self, text: &str) {
        if let Some(TerminalRecord { file, scrubber }) = self.terminal_record.take() {
            let clean = Scrubber::new().scrub(text);
            self.terminal_record = file
                .write_line_or_stop(&format!("[AI] {clean}"))
                .map(|file| TerminalRecord { file, scrubber });
        }
    }

    /// 收发页的发送本体（旧版 do_send）：按当下选项备好字节、写连接、记账回显。
    /// 回写实写字节数；写不出去（连接刚好断了、没有可写的客户端）按 0——
    /// 旧版 `net.write` 返回 0 时数据不吃掉、不记账、也不回显。
    fn do_send(&mut self) -> Result<usize, String> {
        let Phase::Open { writer } = &self.phase else {
            return Err("请先打开连接".to_owned());
        };
        let writer = writer.clone();
        // TCP Server 页一个客户端都没有时没有收件人（旧版此时返回 0）。
        let deliverable = !matches!(
            (&self.kind, self.clients.is_empty()),
            (
                PageKind::SendReceive {
                    mode: SendReceiveMode::TcpServer(_),
                    ..
                },
                true
            )
        );
        // UDP 的发送目标（远程主机栏的值；双地址模型——bind 归连接方式，这个
        // 才是发往哪儿）。没填或格式不对就在这层报错回调用方（旧版「请先填写
        // 远程主机 IP:端口」的接口侧等价），格式预检与 transport parse_peer
        // 同规则，不让错误悄悄死在连接守护的冲刷里。
        let udp_peer = match &self.kind {
            PageKind::SendReceive {
                mode: SendReceiveMode::Udp(_),
                sr,
                ..
            } => match sr.udp_remote() {
                Some(remote) => {
                    check_udp_peer(remote)?;
                    Some(remote.to_owned())
                }
                None => return Err("UDP 发送要先填远程主机（IP:端口）".to_owned()),
            },
            _ => None,
        };
        // TX 行的对端一栏：UDP 是发送目标（上面那项），其余留空。
        let peer = udp_peer.clone().unwrap_or_default();
        let (payload, display) = match &mut self.kind {
            PageKind::SendReceive { sr, .. } => sr.prepare_payload()?,
            PageKind::Terminal { .. } => unreachable!("发送本体只有收发页走"),
        };
        let sent = payload.len();
        let wrote = deliverable
            && writer
                .send(ConnMsg::Data {
                    data: Bytes::from(payload),
                    peer: udp_peer,
                })
                .is_ok();
        if wrote && let PageKind::SendReceive { sr, .. } = &mut self.kind {
            sr.note_sent(sent, &display, &peer);
        }
        Ok(if wrote { sent } else { 0 })
    }

    /// `connect` 的全语义（旧版 ipc.py `_connect`，一步步照搬）：
    /// 收发页按 conn_type 切四型（换型先断旧连接）、填网络目标与串口参数；
    /// 终端页先切 serial/ssh 并填凭据；指定设备时不在列表里就补进去再选，
    /// 换设备或换目标先断旧连接；最后按 `open` 开关连接。
    pub fn connect(&mut self, params: &ConnectParams, core: &CoreHandle) -> Result<bool, String> {
        // conn_type：收发页切四型，终端页切串口/SSH（换型都先断开旧连接）。
        if let Some(conn_type) = &params.conn_type {
            if matches!(self.kind, PageKind::SendReceive { .. }) {
                self.switch_send_receive(conn_type, params)?;
            } else {
                let want = if conn_type.eq_ignore_ascii_case("ssh") {
                    TermMode::Ssh
                } else {
                    TermMode::Serial
                };
                let switching = matches!(
                    &self.kind,
                    PageKind::Terminal { mode, .. } if *mode != want
                );
                if switching {
                    if self.is_busy() {
                        self.disconnect(); // 换模式先断开旧连接
                    }
                    if let PageKind::Terminal { mode, .. } = &mut self.kind {
                        *mode = want;
                    }
                }
            }
        }
        if let PageKind::Terminal {
            mode: TermMode::Ssh,
            ssh,
            ..
        } = &mut self.kind
        {
            if let Some(host) = &params.host {
                ssh.host = host.clone();
            }
            if let Some(port) = params.port {
                ssh.port = port;
            }
            if let Some(user) = &params.user {
                ssh.user = user.clone();
            }
            if let Some(password) = &params.password {
                ssh.password = password.clone();
            }
        }
        // 收发页：网络目标与串口参数（等同人在界面上填写），换型没带的目标从这里补。
        let refilled = self.refill_send_receive(params)?;

        let current = self.current_device();
        let need_switch = params
            .device
            .as_ref()
            .is_some_and(|device| Some(device.as_str()) != current.as_deref());
        // 收发页的目标或参数在这次调用里变了都算换（旧版「换设备或换模式先断旧
        // 连接」；参数只变也重连是票 panel-create-draft/04 的修正，原先只认目标）。
        // 终端页的凭据改动不算换（M0 起的语义，下次打开才生效）。
        let changed = refilled.changed();
        if self.is_open() && (need_switch || changed) {
            self.disconnect(); // 换设备/换目标先断开旧连接
        }
        if need_switch {
            let serial = match &mut self.kind {
                PageKind::SendReceive { serial, .. } | PageKind::Terminal { serial, .. } => serial,
            };
            let device = params.device.as_deref().expect("上面查过有 device");
            serial.select(device);
        }
        let mut waits = false;
        if self.is_busy() != params.open {
            waits = self.toggle(core)?;
        }
        // 连接开关翻完之后连接在不在路上，调用方据此决定马上回答还是等事件。
        Ok(waits)
    }

    /// 收发页的 conn_type 换型（旧版 `_connect` 的切换对收发页这一半）：
    /// 换型先断旧连接，网络三种的目标从 host/port 来（端口必填，等同旧版
    /// 打开前拦非法端口）。
    fn switch_send_receive(&mut self, label: &str, params: &ConnectParams) -> Result<(), String> {
        let want = send_receive_type(label)?;
        let switching = !matches_kind(&self.kind, want);
        if !switching {
            return Ok(());
        }
        // 网络三型的目标端口先校验：缺了或非法就报错，页面状态一个不动。
        if want != SendReceiveType::Serial {
            connect_net_port(params)?;
        }
        if self.is_busy() {
            self.disconnect(); // 换型先断开旧连接
        }
        let PageKind::SendReceive { mode, .. } = &mut self.kind else {
            unreachable!("调用方查过是收发页")
        };
        *mode = want.to_mode(params)?;
        Ok(())
    }

    /// 收发页在同型下补填目标与串口参数：给了 host/port 就换网络目标，
    /// 给了波特率等就换串口参数（等同人在界面上填写）。回来动了哪一半
    /// （[`Refilled`]）——动了且连接开着，调用方先断旧连接（旧版换设备/换模式
    /// 的同一语义）。终端页串口模式同样吃五参数（旧版 open_port 用表单五样
    /// 开连接，terminal.py 同语义，票 panel-create-draft/05）；SSH 模式不收
    /// （凭据有自己的路，照旧「下次打开才生效」，M0 起的语义）。
    fn refill_send_receive(&mut self, params: &ConnectParams) -> Result<Refilled, String> {
        let mut refilled = Refilled::default();
        match &mut self.kind {
            PageKind::SendReceive { mode, serial, .. } => {
                if let SendReceiveMode::TcpClient(net)
                | SendReceiveMode::TcpServer(net)
                | SendReceiveMode::Udp(net) = mode
                {
                    if let Some(host) = &params.host {
                        // 按值比（票 panel-create-draft/04）：同值的幂等 connect（AI 常用
                        // 来「确保连着」）不算「动了」，免得惹出无谓重连。
                        refilled.target |= net.host != *host;
                        net.host = host.clone();
                    }
                    if let Some(port) = params.port {
                        if port == 0 {
                            return Err("端口非法：端口必须是 1..65535 的整数".to_owned());
                        }
                        refilled.target |= net.port != port;
                        net.port = port;
                    }
                }
                refilled.serial_params |= serial.apply_params(params)?;
            }
            PageKind::Terminal { mode, serial, .. } => {
                if matches!(mode, TermMode::Serial) {
                    refilled.serial_params |= serial.apply_params(params)?;
                }
            }
        }
        Ok(refilled)
    }

    /// 当前连的是什么（旧版 `current_device`）：串口设备路径，SSH 是 ssh:// 形状。
    fn current_device(&self) -> Option<String> {
        match &self.kind {
            PageKind::SendReceive { mode, serial, .. } => match mode {
                SendReceiveMode::Serial => serial.device.clone(),
                SendReceiveMode::TcpClient(net)
                | SendReceiveMode::TcpServer(net)
                | SendReceiveMode::Udp(net) => Some(net.display()),
            },
            PageKind::Terminal {
                mode, serial, ssh, ..
            } => match mode {
                TermMode::Serial => serial.device.clone(),
                TermMode::Ssh => Some(ssh.display()),
            },
        }
    }

    /// 等同按一次「打开/关闭连接」按钮（旧版 toggle_port/toggle_conn）。
    /// 返回连接是否还在路上：只有同步建立的四种要等，TCP Client 和关闭都不用等。
    fn toggle(&mut self, core: &CoreHandle) -> Result<bool, String> {
        if self.is_busy() {
            self.disconnect();
            Ok(false)
        } else {
            self.open_connection(core)
        }
    }

    /// 打开这条页面的连接：按种类和配置建 Spec，状态进「连接中」，
    /// 连接守护在后台把它带到「已打开」或带回「已关闭」。
    ///
    /// 返回连接是不是还在路上：TCP Client 是唯一异步建立的（打开立即返回，
    /// 握手成功才转已打开），其余四种打开返回时就已经建立。
    pub fn open_connection(&mut self, core: &CoreHandle) -> Result<bool, String> {
        let spec = self
            .connection_spec()
            .ok_or_else(|| "没有选择串口设备".to_owned())?;
        let waits_establishment = !matches!(spec, Spec::TcpClient(_));
        // 旧版 open_port/open_ssh：只在目标变化时清屏重来，同目标重连保留画面
        // （重连不丢上下文）。判定用页面的连接目标字符串，目标相同的重开不算换。
        if matches!(self.kind, PageKind::Terminal { .. }) {
            let target = self.current_device();
            if self.last_target.as_deref() != target.as_deref() {
                if let PageKind::Terminal { term, .. } = &mut self.kind {
                    **term = TermScreen::default();
                }
                self.screen_cleared = true;
            }
            self.last_target = target;
        }
        self.phase = Phase::Connecting;
        self.guard = Some(spawn_guard(self.key, spec, core.clone()));
        Ok(waits_establishment)
    }

    /// 按种类和当前配置建连接的 Spec。
    fn connection_spec(&self) -> Option<Spec> {
        match &self.kind {
            PageKind::SendReceive { mode, serial, .. } => match mode {
                SendReceiveMode::Serial => serial.spec(),
                SendReceiveMode::TcpClient(net) => Some(Spec::TcpClient(net.net_spec())),
                SendReceiveMode::TcpServer(net) => Some(Spec::TcpServer(net.net_spec())),
                SendReceiveMode::Udp(net) => Some(Spec::Udp(net.net_spec())),
            },
            PageKind::Terminal {
                mode, serial, ssh, ..
            } => match mode {
                TermMode::Serial => serial.spec(),
                TermMode::Ssh => Some(ssh.spec()),
            },
        }
    }

    /// 断开连接：守护任务被掐断，连接按主动关闭收尾（错误不再上报，旧版
    /// `_stopping` 的语义）。收发页把合并中的尾包先落日志再断开
    /// （旧版 `_close_port`/`_close_serial` 的做法）。
    pub fn disconnect(&mut self) {
        if let Some(guard) = self.guard.take() {
            guard.abort();
        }
        if let PageKind::SendReceive { sr, .. } = &mut self.kind {
            sr.flush_burst();
            // 旧 close_port：关连接先取消循环发送，勾也弹回。
            sr.stop_autosend();
        }
        self.phase = Phase::Closed { reason: None };
        self.clients.clear();
    }

    /// 断开 TCP Server 页的客户端：空串 = 全部，断不存在的对端不出错。
    /// 其他种类的连接没有客户端，什么都不发生。
    pub fn disconnect_client(&mut self, peer: &str) {
        let Phase::Open { writer } = &self.phase else {
            return;
        };
        let peer = (!peer.is_empty()).then(|| peer.to_owned());
        let _ = writer.send(ConnMsg::Disconnect { peer });
    }

    pub fn clients(&self) -> &[String] {
        &self.clients
    }

    /// 连接守护报上来的客户端列表变化（旧版 clients_changed(list)）。
    pub fn set_clients(&mut self, clients: Vec<String>) {
        self.clients = clients;
    }

    /// 连接守护报上来：握手成功（或打开即建立），页面转已打开。
    pub fn note_open(&mut self, writer: mpsc::UnboundedSender<ConnMsg>) {
        // 连接刚守到就被人断开了（换设备/关页）：别把页面翻回已打开。
        if self.is_busy() {
            // 旧版 on_ssh_established：连接期间窗口可能已变，建立后把最终行列
            // 同步给远端伪终端（串口没有行列，连接那边什么都不做）。
            if let PageKind::Terminal { term, .. } = &self.kind {
                let (cols, rows) = term.size();
                let _ = writer.send(ConnMsg::Resize { cols, rows });
            }
            self.phase = Phase::Open { writer };
        }
    }

    /// 连接守护报上来：连接废了（串口拔出、远端断开、没接通）。页面带回已关闭并留原因。
    pub fn note_closed(&mut self, reason: String) {
        // 连接断了循环发送自停（旧 on_serial_error → close_port 的弹回）。
        if let PageKind::SendReceive { sr, .. } = &mut self.kind {
            sr.stop_autosend();
        }
        self.phase = Phase::Closed {
            reason: Some(reason),
        };
        self.guard = None;
    }

    /// 外壳的写入帧：把字节交给连接。没连上就不发（旧版界面的发送按钮这时也是灰的）。
    pub fn write(&mut self, data: Bytes) {
        let Phase::Open { writer } = &self.phase else {
            return;
        };
        let _ = writer.send(ConnMsg::Data { data, peer: None });
    }
}

impl Drop for PageSession {
    fn drop(&mut self) {
        // 会话没了，连接和记录文件跟着收尾（关页、空闲退出、实例退出都走这里）。
        self.close_recording();
        if let Some(guard) = self.guard.take() {
            guard.abort();
        }
    }
}

/// 打开一条连接，然后守着它：事件流里的数据事件交给核心，核心要写的字节写进连接。
/// 连接废了（错误事件）或者主动关掉了，就告诉核心一声。
fn spawn_guard(key: PageKey, spec: Spec, core: CoreHandle) -> JoinHandle<()> {
    tokio::spawn(async move {
        // TCP Client 是唯一异步建立的连接：打开先返回，握手成功才告诉核心，
        // 页面的「连接中…」就挂在这一段（旧版 established 信号的实物）。其余
        // 四种打开返回时就已经建立。
        let connecting = matches!(spec, Spec::TcpClient(_));
        let mut connection = match dbg_transport::open(spec).await {
            Ok(connection) => connection,
            Err(error) => {
                tracing::warn!(page = key.0, %error, "页面的连接打不开");
                core.send(ToCore::BoardError {
                    page: key,
                    reason: error.to_string(),
                })
                .await;
                return;
            }
        };

        let (writer, mut writes) = mpsc::unbounded_channel::<ConnMsg>();
        let mut writer = Some(writer);
        // 打开即建立的四种，这一刻就告诉核心。
        if !connecting && let Some(writer) = writer.take() {
            core.send(ToCore::BoardOpen { page: key, writer }).await;
        }

        loop {
            tokio::select! {
                event = connection.event() => match event {
                    // 不会再来事件了：错误早在事件里报过，或者这是主动关闭。
                    None => break,
                    Some(Event::Data { data, peer }) => {
                    // 对端照旧版 net.py 的约定带给页面：TCP Server 和 UDP 带
                    // "ip:port"，TCP Client 和串口没有（日志前缀也就不带对端）。
                    let peer = peer.map(|peer| peer.to_string());
                    core.send(ToCore::BoardData { page: key, data, peer }).await;
                }
                    Some(Event::Established) => {
                        // TCP Client 连上了：「连接中…」到此结束。
                        if let Some(writer) = writer.take() {
                            core.send(ToCore::BoardOpen { page: key, writer }).await;
                        }
                    }
                    // TCP Server 的客户端列表变化进页面状态（旧版 clients_changed）。
                    Some(Event::ClientsChanged { clients }) => {
                        let clients = clients.iter().map(|peer| peer.as_str().to_owned()).collect();
                        core.send(ToCore::BoardClients { page: key, clients }).await;
                    }
                    Some(Event::Error { reason }) => {
                        // 旧版语义：致命错误，主窗口收到就关连接。
                        core.send(ToCore::BoardError { page: key, reason }).await;
                        break;
                    }
                },
                message = writes.recv() => {
                    let Some(message) = message else {
                        // 会话没了（关页/换连接），这条连接也不用守了。
                        break;
                    };
                    match message {
                        ConnMsg::Data { data, peer } => {
                            // 冲一下，保证这一段马上发出去。写失败不在这一步上报：连接废了
                            // 会发错误事件，从上面那个分支走出去，只报一次。UDP 的对端
                            // 由页面按远程主机栏带给（目标格式已在页面这层预检过）。
                            let peer = peer.as_deref().map(Peer::new);
                            let _ = connection.send(&data, peer.as_ref()).await;
                        }
                        ConnMsg::Disconnect { peer } => {
                            let peer = peer.as_deref().map(Peer::new);
                            connection.disconnect_client(peer.as_ref());
                        }
                        ConnMsg::Resize { cols, rows } => {
                            // 行列同步尽力而为（旧版 resize 吞错的语义）：串口没有行列，
                            // 连接那边什么都不做。
                            connection.resize(u32::from(cols), u32::from(rows)).await;
                        }
                    }
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 空的 `connect` 参数，测试各自补要看的字段（`open:false`：纯配置，不碰连接）。
    fn connect_params(patch: impl FnOnce(&mut ConnectParams)) -> ConnectParams {
        let mut params = ConnectParams {
            page: "gui:0".to_owned(),
            open: false,
            device: None,
            conn_type: None,
            host: None,
            port: None,
            user: None,
            password: None,
            baud: None,
            data_bits: None,
            stop_bits: None,
            parity: None,
            flow_control: None,
        };
        patch(&mut params);
        params
    }

    #[test]
    fn serial_params_from_connect_land_in_the_spec_that_gets_opened() {
        let (core, _rx) = crate::core::test_handle();
        let mut session = PageSession::new(
            PageKey(1),
            PageKind::send_receive(SendReceiveMode::Serial),
            "收发".to_owned(),
        );
        let params = connect_params(|p| {
            p.device = Some("/dev/ttyTEST".to_owned());
            p.baud = Some(9600);
            p.data_bits = Some(7);
            p.stop_bits = Some(2);
            p.parity = Some("even".to_owned());
            p.flow_control = Some("rtscts".to_owned());
        });
        session.connect(&params, &core).unwrap();

        let Some(Spec::Serial(serial)) = session.connection_spec() else {
            panic!("串口页的 spec 该是串口");
        };
        assert_eq!(serial.port, "/dev/ttyTEST");
        assert_eq!(serial.baud, 9600);
        assert_eq!(serial.data_bits, DataBits::Seven);
        assert_eq!(serial.stop_bits, StopBits::Two);
        assert_eq!(serial.parity, Parity::Even);
        assert_eq!(serial.flow_control, FlowControl::Hardware);
    }

    /// 只填给的是哪几样：没给的保持原样。
    #[test]
    fn serial_params_fill_only_the_given_fields() {
        let (core, _rx) = crate::core::test_handle();
        let mut session = PageSession::new(
            PageKey(1),
            PageKind::send_receive(SendReceiveMode::Serial),
            "收发".to_owned(),
        );
        session
            .connect(
                &connect_params(|p| {
                    p.device = Some("/dev/ttyTEST".to_owned());
                    p.baud = Some(4800);
                }),
                &core,
            )
            .unwrap();
        let Some(Spec::Serial(serial)) = session.connection_spec() else {
            panic!("串口页的 spec 该是串口");
        };
        assert_eq!(serial.baud, 4800, "给了的换上");
        assert_eq!(serial.data_bits, DataBits::Eight, "没给的保持默认");
        assert_eq!(serial.parity, Parity::None);
    }

    /// 非法值报错且状态一个不动（界面照错误拦下，连接按原参数开）。
    #[test]
    fn illegal_serial_params_are_rejected_and_change_nothing() {
        let (core, _rx) = crate::core::test_handle();
        let mut session = PageSession::new(
            PageKey(1),
            PageKind::send_receive(SendReceiveMode::Serial),
            "收发".to_owned(),
        );
        session
            .connect(
                &connect_params(|p| p.device = Some("/dev/ttyTEST".to_owned())),
                &core,
            )
            .unwrap();
        for patch in [
            |p: &mut ConnectParams| p.baud = Some(0),
            |p: &mut ConnectParams| p.data_bits = Some(9),
            |p: &mut ConnectParams| p.stop_bits = Some(3),
            |p: &mut ConnectParams| p.parity = Some("mark".to_owned()),
            |p: &mut ConnectParams| p.flow_control = Some("dtrdsr".to_owned()),
        ] {
            session
                .connect(&connect_params(patch), &core)
                .expect_err("非法参数该报错");
        }
        // 状态没被动过：spec 还是默认参数。
        let Some(Spec::Serial(serial)) = session.connection_spec() else {
            panic!("串口页的 spec 该是串口");
        };
        assert_eq!(serial.baud, 115_200);
        assert_eq!(serial.data_bits, DataBits::Eight);
    }

    /// 把会话摆进已打开态（不真开连接：单测只看 connect 的断开/重连决策，
    /// `open_connection` 真去开设备是后台守护的事，测试不参合）。
    fn open_session(session: &mut PageSession) {
        let (writer, _writer_rx) = mpsc::unbounded_channel();
        session.phase = Phase::Open { writer };
    }

    /// 已打开的页面只改串口参数（设备不动）:断旧重连（票 panel-create-draft/04）。
    /// 旧实现把「动没动」拿目标串重新推导，串口五参数不在目标里 → 不断开也不
    /// toggle，回答 ok 但新参数要等下次开关才生效（AI 侧静默失败）。
    #[tokio::test]
    async fn connect_changing_only_serial_params_reopens_an_open_page() {
        let (core, _rx) = crate::core::test_handle();
        let mut session = PageSession::new(
            PageKey(1),
            PageKind::send_receive(SendReceiveMode::Serial),
            "收发".to_owned(),
        );
        session
            .connect(
                &connect_params(|p| p.device = Some("/dev/ttyTEST".to_owned())),
                &core,
            )
            .unwrap();
        open_session(&mut session);

        session
            .connect(
                &connect_params(|p| {
                    p.device = Some("/dev/ttyTEST".to_owned());
                    p.baud = Some(9600);
                    p.open = true;
                }),
                &core,
            )
            .unwrap();

        assert!(
            !session.is_open(),
            "只改参数也该断旧连接重连，不该还挂着旧连接"
        );
        let Some(Spec::Serial(serial)) = session.connection_spec() else {
            panic!("串口页的 spec 该是串口");
        };
        assert_eq!(serial.baud, 9600, "重连按新参数建");
    }

    /// 幂等的 connect（同参数再来一遍，「确保连着」的常用法）不许拆开着的连接。
    #[tokio::test]
    async fn connect_with_unchanged_serial_params_leaves_an_open_page_connected() {
        let (core, _rx) = crate::core::test_handle();
        let mut session = PageSession::new(
            PageKey(1),
            PageKind::send_receive(SendReceiveMode::Serial),
            "收发".to_owned(),
        );
        session
            .connect(
                &connect_params(|p| {
                    p.device = Some("/dev/ttyTEST".to_owned());
                    p.baud = Some(115_200);
                }),
                &core,
            )
            .unwrap();
        open_session(&mut session);

        session
            .connect(
                &connect_params(|p| {
                    p.device = Some("/dev/ttyTEST".to_owned());
                    p.baud = Some(115_200);
                    p.open = true;
                }),
                &core,
            )
            .unwrap();

        assert!(session.is_open(), "参数没变不该拆连接重连");
    }

    /// 网络目标按值比较：host/port 同值的幂等 connect（哪怕都给了）不拆连接，
    /// 真变了才重连（票 panel-create-draft/04：host 原先「给了就算变」，全靠
    /// 目标串兜着才没拆；分开回报后必须按值比，否则幂等 connect 无谓重连）。
    #[tokio::test]
    async fn connect_network_target_compares_by_value_not_by_presence() {
        let (core, _rx) = crate::core::test_handle();
        let mut session = PageSession::new(
            PageKey(1),
            PageKind::send_receive(SendReceiveMode::TcpClient(NetTarget {
                host: String::new(),
                port: 0,
            })),
            "收发".to_owned(),
        );
        session
            .connect(
                &connect_params(|p| {
                    p.host = Some("127.0.0.1".to_owned());
                    p.port = Some(1);
                }),
                &core,
            )
            .unwrap();
        open_session(&mut session);

        session
            .connect(
                &connect_params(|p| {
                    p.host = Some("127.0.0.1".to_owned());
                    p.port = Some(1);
                    p.open = true;
                }),
                &core,
            )
            .unwrap();
        assert!(session.is_open(), "host/port 同值的幂等 connect 不该拆连接");

        session
            .connect(
                &connect_params(|p| {
                    p.port = Some(2);
                    p.open = true;
                }),
                &core,
            )
            .unwrap();
        assert!(!session.is_open(), "目标真变了该断旧连接重连");
    }

    /// 终端页串口模式也吃 connect 的五参数（票 panel-create-draft/05：旧版
    /// open_port 用表单五样开连接，新版此前只发设备，参数是摆设）。
    #[tokio::test]
    async fn connect_changing_only_serial_params_reopens_an_open_terminal_page() {
        let (core, _rx) = crate::core::test_handle();
        let mut session = PageSession::new(
            PageKey(1),
            PageKind::from_startup_spec(&Spec::Serial(SerialSpec {
                port: "/dev/ttyTEST".to_owned(),
                baud: 9600,
                data_bits: DataBits::Eight,
                parity: Parity::None,
                stop_bits: StopBits::One,
                flow_control: FlowControl::None,
            })),
            "终端".to_owned(),
        );
        open_session(&mut session);

        session
            .connect(
                &connect_params(|p| {
                    p.device = Some("/dev/ttyTEST".to_owned());
                    p.baud = Some(115_200);
                    p.open = true;
                }),
                &core,
            )
            .unwrap();

        assert!(
            !session.is_open(),
            "终端页只改参数也该断旧连接重连，不该还挂着旧连接"
        );
        let Some(Spec::Serial(serial)) = session.connection_spec() else {
            panic!("串口模式的终端页 spec 该是串口");
        };
        assert_eq!(serial.baud, 115_200, "重连按新参数建");
    }

    /// 终端页 SSH 模式不收串口参数（凭据有自己的路，照旧「下次打开才生效」）。
    #[tokio::test]
    async fn connect_serial_params_on_an_ssh_terminal_page_change_nothing() {
        let (core, _rx) = crate::core::test_handle();
        let mut session = PageSession::new(
            PageKey(1),
            PageKind::from_startup_spec(&Spec::Ssh(SshSpec {
                host: "127.0.0.1".to_owned(),
                port: 22,
                user: "root".to_owned(),
                password: String::new(),
            })),
            "终端".to_owned(),
        );
        open_session(&mut session);

        session
            .connect(
                &connect_params(|p| {
                    p.baud = Some(9600);
                    p.open = true;
                }),
                &core,
            )
            .unwrap();

        assert!(session.is_open(), "SSH 页不受串口参数影响，不该被拆连接");
    }
}
