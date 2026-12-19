//! 本地接口几个方法的参数和结果。字段名和含义沿用旧版 `ipc.py`，界面和 MCP 服务都靠这一份类型。

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use crate::settings::Settings;

/// 一行的 `id`，形如 `gui:0`。
pub type PageRef = String;

/// 页面的连接状态：已关闭、连接中、已打开。
///
/// 三态里只有 TCP Client 的「连接中」能被人看见（打开立即返回，握手成功才转已打开）；
/// 其余四种打开返回时就已建立。「连接中」也不是 TCP Client 专属的内部状态，
/// 任何连接正在打开的路上都算。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum PageState {
    /// 没有连接，或连接废了。带原因时 [`PageInfo::reason`] 有值。
    #[default]
    Closed,
    /// 连接正在打开的路上。
    Connecting,
    /// 连接已建立，页面可以收发。
    Open,
}

/// 一个页面在 `pages` 里的样子。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PageInfo {
    /// 页面的 id，别的方法用它指页面。
    pub id: PageRef,
    /// 页面的稳定 key：创建时从 1 依次分，会话存活期间不变——排序、断开重连
    /// 都不改号（票 reorder-stable-identity/01）。外壳按它认领页面身份；位置
    /// 引用 [`PageInfo::id`] 的语义不动（仍是当前位置+1）。不落盘：重启后按
    /// keys/titles 重建页面（ADR 0002），新会话拿新 key。
    #[serde(default)]
    pub key: u32,
    pub title: String,
    /// 页面种类：`send_receive`（收发页）或 `terminal`（终端页）。
    pub plugin: String,
    pub connected: bool,
    /// `serial`、`ssh`、`tcp-client`、`tcp-server` 或 `udp`。
    pub conn_type: String,
    /// 连的是什么：串口设备路径，或 `主机:端口`。
    pub target: String,
    pub charset: String,
    /// 这个页面支持的方法。
    pub supported: Vec<String>,
    /// 连接的三态。
    #[serde(default)]
    pub state: PageState,
    /// 回到已关闭的原因（串口拔出、远端断开）。主动关闭没有原因。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// TCP Server 页的存活客户端（"ip:port"），其他种类是空的。
    #[serde(default)]
    pub clients: Vec<String>,
    /// RX/TX 字节计数。收发页有；终端页一直是 0（旧版终端页没有字节计数）。
    /// TypeScript 那头当 number：JSON 计数本来就是数，bigint 过不了 JSON.stringify。
    #[serde(default)]
    #[ts(type = "number")]
    pub rx_count: u64,
    #[serde(default)]
    #[ts(type = "number")]
    pub tx_count: u64,
    /// 页面选中的本地路径（记录文件和数据源共用一份）。存在核心里，刷新网页后还在。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub selected_path: Option<String>,
    /// 收发页发送框的内容（人机共享屏幕的读回半边）：send 命令填的是它，
    /// 循环发送按它发，界面（M4）的发送框绑定它。终端页没有发送框，一直是空串。
    #[serde(default)]
    pub send_text: String,
    /// 核心在记录（收发页或终端页的记录开着）。外壳刷新后照它渲染「记录」
    /// 勾选框（票 26：句柄在核心，外壳刷新不知道就得说谎）。
    #[serde(default)]
    pub recording: bool,
    /// 文件数据源开着（收发页；终端页没有发送框，恒 false）。
    #[serde(default)]
    pub send_file: bool,
    /// 页面当前生效的串口五参数（票 panel-create-draft/06）：连接表单的读回
    /// 半边，界面挂载播种、AI 改完参数的核实都靠它。串口模式的页面才带
    /// （收发页与终端页的串口连接）；网络与 SSH 页面是 `null`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub serial_params: Option<SerialParamsInfo>,
}

/// 页面当前生效的串口五参数。标签与 `connect` 收的同一套（校验
/// `none`/`odd`/`even`，流控 `none`/`rtscts`/`xonxoff`）：读回的值可以
/// 原样喂回 `connect`。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SerialParamsInfo {
    pub baud: u32,
    /// 数据位 5/6/7/8。
    pub data_bits: u8,
    /// 停止位 1 或 2。
    pub stop_bits: u8,
    pub parity: String,
    pub flow_control: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PagesResult {
    pub pages: Vec<PageInfo>,
}

/// `send` 的参数：`text` 和 `hex` 二选一。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SendParams {
    pub page: PageRef,
    pub text: Option<String>,
    pub hex: Option<String>,
    /// 末尾补一个回车：等同按一次 Enter，只发 `\r`。
    #[serde(default)]
    pub append_newline: bool,
    /// AI 申报的意图（票 ai-operation-modes/02）：自由文本，核心只透传不解析，
    /// 随 `ai_input` 事件下发。缺省合法——提示归 MCP 层管。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub intent: Option<String>,
    /// 单窗窗口秒数（票 ai-write-waiting）：写命中审批门扣着时，窗口到点人还没
    /// 批先回一句「还在等审批」（`SendResult::pending`），调用方拿单号续问接着
    /// 等。缺省一直等到裁决（人的界面写、旧调用方都是这条）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub timeout: Option<f64>,
    /// 续问的审批单号：带号续问不重新过审批门，挂到那张单上继续等，也不广播
    /// 新的待批事件。缺省（无号）按新写走完整判定链。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub resume: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SendResult {
    pub sent: usize,
    pub note: String,
    /// 还在等审批：窗口到点了人还没批（票 ai-write-waiting）。此时 `sent` 恒 0，
    /// `request` 带审批单号供续问。缺省 false——落板的回答不带号。
    #[serde(default)]
    pub pending: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub request: Option<u64>,
}

/// 发送的校验方式（旧版发送设置里的自动校验下拉框）。
///
/// `Off` 是没勾自动校验；`Custom` 是勾了校验但选「自定义」，不追加
/// （旧版 `checksum_bytes` 对自定义原样返回）。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum SendChecksum {
    #[default]
    Off,
    /// 累加和（SUM8），尾部补一个字节。
    Sum8,
    /// 异或，尾部补一个字节。
    Xor,
    /// CRC16 Modbus，低字节在前，尾部补两个字节。
    Crc16Modbus,
    /// 自定义：勾了校验但不追加。
    Custom,
}

impl SendChecksum {
    /// [`dbg_core::hex::checksum_bytes`] 按旧版下拉框的原文分发，枚举对回原文。
    /// `Off` 不追加，不给名字（调用方先排除）。
    pub fn method_name(self) -> Option<&'static str> {
        match self {
            SendChecksum::Off => None,
            SendChecksum::Sum8 => Some("累加和(SUM8)"),
            SendChecksum::Xor => Some("异或(XOR)"),
            SendChecksum::Crc16Modbus => Some("CRC16(Modbus)"),
            SendChecksum::Custom => Some("自定义"),
        }
    }
}

/// `recv` 的参数。游标语义：只返回这个读者上次没读过的。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RecvParams {
    pub page: PageRef,
    /// 最多取这么多字节。
    #[serde(default = "default_max_bytes")]
    pub max_bytes: usize,
    /// 没有新数据时最多等这么多秒。
    #[serde(default = "default_timeout")]
    pub timeout: f64,
    /// 只看不取，游标不动。
    #[serde(default)]
    pub peek: bool,
    /// 把控制序列洗成可读文本。M0 还不支持，给了会报错。
    #[serde(default)]
    pub clean: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RecvResult {
    /// 原始字节按页面的字符集解码，解不开的换成替换字符。
    pub text: String,
    /// 原始字节的十六进制，大写，空格隔开。
    pub hex: String,
    pub bytes: usize,
    /// 取完之后还剩多少没读。
    pub pending: usize,
    pub conn_id: PageRef,
}

fn default_max_bytes() -> usize {
    8192
}

fn default_timeout() -> f64 {
    1.0
}

/// `connect` 的参数：连接开关（旧版 ipc.py `_connect` 的全语义）。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ConnectParams {
    pub page: PageRef,
    /// 打开还是关闭连接，默认打开。
    #[serde(default = "default_true")]
    pub open: bool,
    /// 指定设备（串口设备路径）。不在页面的设备列表里就补进去再选。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    /// 切连接方式：终端页 `serial`/`ssh`，收发页 `serial`/`tcp_client`/`tcp_server`/`udp`
    /// （下划线连字符都认；页面信息里报的是 `tcp-client`/`tcp-server`）。
    /// 换型先断旧连接。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conn_type: Option<String>,
    /// SSH 凭据与网络目标，给了就填进页面。只填给的是哪几样。
    /// 网络三型的目标端口必填，0 不算端口。UDP 下 host/port 是**本机 bind
    /// 地址**（绑定成功即建立，发往哪儿归 `update_options` 的 udp_remote）；
    /// TCP Client 是远端，TCP Server 是本机监听地址。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
    /// 串口参数，给了就填进页面再开（收发页与终端页的串口连接都按它建立）。
    /// 只填给的是哪几样；波特率 0 非法。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub baud: Option<u32>,
    /// 数据位 5/6/7/8。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub data_bits: Option<u8>,
    /// 停止位 1/2。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stop_bits: Option<u8>,
    /// 校验：`none`/`odd`/`even`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parity: Option<String>,
    /// 流控：`none`/`rtscts`（RTS-CTS，硬件）/`xonxoff`（XON-XOFF，软件）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flow_control: Option<String>,
}

fn default_true() -> bool {
    true
}

/// `connect` 的回答：切完之后的页面信息，`id` 照参数里的写法带回。
pub type ConnectResult = PageInfo;

/// `new_page` 的参数：不给 `plugin` 字段就开默认种类（收发页；字段名是历史命名，
/// 旧版按第一个页面种类取默认）。
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewPageParams {
    /// 页面种类的 key：`send_receive` 或 `terminal`。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
}

/// `new_page` 的回答：新页面的信息，外加给 AI 的提示（旧版 ipc.py 原话）。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct NewPageResult {
    #[ts(flatten)]
    #[serde(flatten)]
    pub page: PageInfo,
    pub hint: String,
}

/// `close_page` 的参数。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ClosePageParams {
    pub page: PageRef,
}

/// `close_page` 的回答（旧版 `_close_page` 的返回）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ClosePageResult {
    /// 被关的页面 id，照参数里的写法。
    pub closed: PageRef,
    /// 被关页面的标题。
    pub title: String,
    /// 关的时候连着没有。连接随关页自动断开。
    pub had_connection: bool,
    /// 关完还剩几个页面。
    pub remaining: usize,
}

/// `reorder_pages` 的参数：把一个页面挪到目标位置（旧版标签拖动排序的语义，
/// 页面随标签移动）。`to` 是挪过去之后应该在的位置，0 是最前。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReorderPagesParams {
    pub page: PageRef,
    pub to: usize,
}

/// `reorder_pages` 的回答：挪完之后的页面清单。引用按位置编（`gui:N`），
/// 挪动之后整体重算，外壳整表照收。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReorderPagesResult {
    pub pages: Vec<PageInfo>,
}

/// `read_at` 的参数：从页面的字节流里按偏移取一段。
///
/// 外壳从流帧的偏移里发现缺口（帧丢了）就从这里补，不静默丢字节。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReadAtParams {
    pub page: PageRef,
    /// 从字节流的这个位置读。
    pub offset: u64,
    /// 最多取这么多字节。
    #[serde(default = "default_max_bytes")]
    pub max_bytes: usize,
}

/// `read_at` 的回答。`offset` 是实际开读的位置：请求的位置早于核心留着的开头时，
/// 从留着的开头读——更早的字节已经不在了，得如实告诉读者。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ReadAtResult {
    pub offset: u64,
    /// 原始字节按页面的字符集解码，解不开的换成替换字符。
    pub text: String,
    /// 原始字节的十六进制，大写，空格隔开。
    pub hex: String,
    pub bytes: usize,
}

/// `disconnect_client` 的参数：断开 TCP Server 页的客户端。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DisconnectClientParams {
    pub page: PageRef,
    /// 要断的对端，`"ip:port"`。空串 = 全部（旧版 ipc.py 的约定）。
    /// 断不存在的对端什么都不发生。
    #[serde(default)]
    pub peer: String,
}

/// `disconnect_client` 的回答：断开那一刻页面上还挂着的客户端。
/// 列表变化经 `pages` 看，断开是异步收尾。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DisconnectClientResult {
    pub clients: Vec<String>,
}

/// `list_serial_ports` 的回答：本机的串口设备，设备名加可得的描述。
/// 没有串口的机器是空列表（旧版把 pyserial `comports()` 的结果直接填进下拉框）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SerialPortsResult {
    pub ports: Vec<SerialPortInfo>,
}

/// 本机串口列表里的一条：设备名和可得的描述。USB 设备的描述取 product，
/// 缺了退到 manufacturer；都给不出的（板上串口、PCI 之类）是 null——
/// 「设备  描述」的格式化是页面（M4）的事，这层只把信息带上。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SerialPortInfo {
    pub port: String,
    pub description: Option<String>,
}

/// `list_addresses` 的回答：本机的 IPv4 地址，去重，回环地址排最后
/// （旧版 `net.py` 的 `local_addresses`，TCP Server 选监听地址用）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AddressesResult {
    pub addresses: Vec<String>,
}

/// `get_settings` 的回答：全量设置。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SettingsResult {
    pub settings: Settings,
}

/// `set_settings` 的参数：全量写回。界面先读全量，改好再写回全量；
/// 未知字段在读的时候已经丢了，写回的文件以这版模型为准。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetSettingsParams {
    pub settings: Settings,
}

/// `set_ai_write_allowed` 的参数：全局「AI 写」开关的新值（票 ai-input-visibility/04）。
/// 界面外壳（状态栏按钮，票 05）和 MCP 都可调。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetAiWriteAllowedParams {
    pub allowed: bool,
}

/// `get_ai_write_allowed`/`set_ai_write_allowed` 的回答：开关的现状。外壳连上时
/// 用 get 查一次初值，之后靠 `ai_write_changed` 事件跟着走（票 05）。开关存核心、
/// 不进设置文件，重启复位「允许」。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AiWriteAllowedResult {
    pub allowed: bool,
}

/// 一张挂着的审批单（票 ai-operation-modes/01）：`approval_pending` 事件与
/// `list_pending_approvals` 回答共用的形状。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PendingApprovalInfo {
    /// 审批单号。
    #[ts(type = "number")]
    pub request: u64,
    /// 页号（= 位置 + 1）。
    pub page: super::frame::PageId,
    /// 写的原文（文本原样；hex 是带空格的 HEX 展示）。
    pub text: String,
    /// 这次写是不是 hex 发送（框上标注「HEX」）。
    pub is_hex: bool,
    /// 同类豁免的归类标签。
    pub class: String,
    /// 黑名单警示行（命中才有）。只警示不拦截。
    pub danger: Option<String>,
    /// AI 申报的意图（票 ai-operation-modes/02）：send 的 `intent` 原样透传，
    /// 框上让「盲批」变「知情批」；缺省缺席。
    pub intent: Option<String>,
}

/// `list_pending_approvals` 的回答：现在还挂着的审批单。外壳连上（或刷新）时
/// 补查一次，之后靠 `approval_pending`/`approval_resolved` 事件跟着走。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PendingApprovalsResult {
    pub requests: Vec<PendingApprovalInfo>,
}

/// 审批框上的三选（票 01）：`放行一次` 只放当前这条；`本会话此类免问` 把
/// 归类标签记进会话白名单（内存态，重启清空）再放行；`拒绝` 落拒并给 AI
/// 指路文案。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "kebab-case")]
pub enum ApprovalChoice {
    AllowOnce,
    AllowClass,
    Deny,
}

/// `resolve_approval` 的参数：单号加三选。授权面只在界面外壳——MCP 工具面
/// 不给（AI 不可自升）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ResolveApprovalParams {
    #[ts(type = "number")]
    pub request: u64,
    pub choice: ApprovalChoice,
}

/// `resolve_approval` 的回答：这张单最后批了没有。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ResolveApprovalResult {
    pub approved: bool,
}

/// `list_exemptions` 的回答：本会话免问白名单里的归类标签（内存态，重启清空）。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ExemptionsResult {
    pub classes: Vec<String>,
}

/// `clear_exemptions` 的参数：`class` 给了只清那一条，没给全清。
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ClearExemptionsParams {
    #[ts(optional)]
    pub class: Option<String>,
}

/// `clear_exemptions` 的回答：清掉了几条。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ClearExemptionsResult {
    pub cleared: usize,
}

/// `screen` 的参数：读一个页面当下的画面。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ScreenParams {
    pub page: PageRef,
}

/// `screen` 的回答。终端页是核心里仿真屏幕的内容（每行去尾空白、去尾空行），
/// `size` 是 `列x行`；收发页是接收日志的尾部 40 行，`size` 是 `rx_tail`。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ScreenResult {
    pub text: String,
    pub size: String,
}

/// `update_options` 的参数：收发页的选项更新（旧版左侧设置栏里归核心的几项）。
///
/// 字段全可选，只改给了的那几样；没给的保持原样。
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct UpdateOptionsParams {
    pub page: PageRef,
    /// 接收区按 HEX 显示：整帧一行 `DE AD 01`。日志模式开时这项不参与显示。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hex: Option<bool>,
    /// 日志模式：每帧带时间戳、方向、字符集（网络连接带对端）占一整行。默认开。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub log_mode: Option<bool>,
    /// 自动换行：数据静默超过间隔补一个换行。只在日志模式关时生效。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wrap: Option<bool>,
    /// 自动换行间隔毫秒。合法范围 10..=3,600,000；给了但出界按非法处理，回默认 200。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wrap_interval_ms: Option<u32>,
    /// 暂停显示：显示、计数、记录全停。游标照常喂，字节流照常推，`recv` 照常读。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub paused: Option<bool>,
    /// 收发分区显示（票 config-popup/04，唯一新增选项）：数据日志并排拆
    /// 「收」「发」两栏。核心只存这个值——日志条目的方向标记本来就在行前缀里
    /// （`RX`/`TX`），外壳按它过滤显示；关 = 单栏混合（默认）。缺省与出键
    /// （旧外壳）都落关。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rx_tx_split: Option<bool>,
    /// 接收字符集：`gbk` 或 `utf-8`。切换后已有内容保持原样，新字节用新字符集解码。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rx_charset: Option<String>,
    /// 发送字符集：`gbk` 或 `utf-8`。发送路径（票 14）用它编码发出的文本。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tx_charset: Option<String>,
    /// 解析转义：ASCII 发送时把 `\n`、`\xHH` 等解析成对应字节（04 的 parse_escapes）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub send_escape: Option<bool>,
    /// 发送按 HEX（false = ASCII，旧版发送区的单选钮）。send 命令按参数类型定模式，
    /// 这一项是人经界面（M4）改的。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub send_hex: Option<bool>,
    /// 自动回车：发送末尾补 `\r\n`（收发页语义；终端页的 Enter 是 `\r`，见 send）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub send_newline: Option<bool>,
    /// 发送框内容。人打字由界面（M4）经这里同步进核心，send 命令也写它；
    /// 循环发送按它当下的内容发。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub send_text: Option<String>,
    /// 循环发送。没连接时开启被拒绝（旧版弹回勾选框，接口这层返回错误）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub autosend: Option<bool>,
    /// 循环周期毫秒。合法范围 10..=3,600,000；给了但出界按非法处理，回默认 3000
    /// （附录 C 第 4 条的行为修正，旧版回 200）。周期在开启那一刻定死（旧 QTimer）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub autosend_interval_ms: Option<u32>,
    /// 文件数据源：发送内容取文件原始字节。没选路径时开启被拒绝；关掉连路径
    /// 一起清（旧 on_send_file_toggled(False) 的语义）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub send_file_source: Option<bool>,
    /// 数据源文件路径，由界面（M4）选好后交给核心读。空串 = 取消选择：
    /// 路径清掉，数据源回到未勾选。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub send_file_path: Option<String>,
    /// 自动校验方式（旧版发送设置的自动校验）。`off` 不追加；`custom` 勾了但不追加；
    /// 其余按所选方式在尾部补校验字节。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub send_checksum: Option<SendChecksum>,
    /// UDP 的发送目标（远程主机栏的值，`ip:port`）。本机收口的 bind 地址归
    /// `connect` 的 host/port（UDP 的 host/port 是 bind，见 ConnectParams），
    /// 这一项只管发往哪儿；send 路径拿它当对端，没填时 UDP 的 send 报错。
    /// 空串 = 清掉。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub udp_remote: Option<String>,
}

/// `update_options` 的回答：改完之后的页面信息，`id` 照参数里的写法带回。
pub type UpdateOptionsResult = PageInfo;

/// `clear_counters` 的参数：把页面的 RX/TX 计数归零。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ClearCountersParams {
    pub page: PageRef,
}

/// `clear_counters` 的回答：归零后的页面信息（两个计数都是 0）。
pub type ClearCountersResult = PageInfo;
/// `clear_screen` 的参数：清空终端页的核心屏幕。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ClearScreenParams {
    pub page: PageRef,
}

/// `clear_screen` 的回答。已订阅外壳会同步收到一条清屏帧（[`Frame::Clear`]），
/// 人和 AI 看到同一份；字节流本身不动。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ClearScreenResult {
    /// 被清的页面 id，照参数里的写法。
    pub cleared: PageRef,
}

/// `set_term_size` 的参数：终端行列同步。行列写进核心屏幕的尺寸；SSH 连接再经
/// resize 控制操作同步远端伪终端（串口没有行列，远端无事可做）。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetTermSizeParams {
    pub page: PageRef,
    pub cols: u16,
    pub rows: u16,
}

/// `set_term_size` 的回答：应用之后的行列。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SetTermSizeResult {
    pub cols: u16,
    pub rows: u16,
}

/// `list_dir` 的参数：列一个目录的条目，供界面做自己的文件选择对话框。
/// 不给路径就从家目录开始。
#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ListDirParams {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
}

/// 目录里的一项。`path` 是拼好的完整路径，界面拿去再列下一层或当选中结果。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

/// `list_dir` 的回答。`path` 是实际列出的目录（绝对路径）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ListDirResult {
    pub path: String,
    pub entries: Vec<DirEntry>,
}

/// `select_path` 的参数：把选中的本地路径存进页面。空串 = 取消选择。
///
/// 记录文件和数据源共用这一份路径状态；文件本身由核心读写（ADR 0005）。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SelectPathParams {
    pub page: PageRef,
    pub path: String,
}

/// `select_path` 的回答：选完之后的页面信息（`selected_path` 里是存下的路径）。
pub type SelectPathResult = PageInfo;

/// 记录文件的两种类型（旧版 `on_record_toggled` 的「数据文件 / 日志文件」）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum RecordKind {
    /// 数据文件：只存原始数据，每帧一行。
    Data,
    /// 日志文件：每行带时间戳、方向、字符集（网络连接带对端）。
    Log,
}

/// `record` 的参数：勾选或取消「记录」。勾选时路径取页面存着的 `selected_path`。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RecordParams {
    pub page: PageRef,
    pub on: bool,
    /// 记录类型，默认日志文件。终端页的记录总是洗掉控制序列的可读文本。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<RecordKind>,
    /// 按大小拆分（2026-12-19 用户口径：终端页实时保存的「按大小拆分」档），
    /// 缺省不拆分。写满限额就换下一个文件：在扩展名前插 `-001` 起的编号，
    /// 编号取不存在的最小那个。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub split: Option<RecordSplit>,
}

/// `record` 的拆分档（终端页实时保存的下拉选项，2026-12-19 用户口径）。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum RecordSplit {
    /// 写满 10 MiB 换下一个文件。
    Mb10,
    /// 写满 50 MiB 换下一个文件。
    Mb50,
}

impl RecordSplit {
    /// 这一档的单文件限额（字节）。
    pub fn limit(self) -> u64 {
        const MIB: u64 = 1024 * 1024;
        match self {
            RecordSplit::Mb10 => 10 * MIB,
            RecordSplit::Mb50 => 50 * MIB,
        }
    }
}

/// `save_snapshot` 的参数（2026-12-19 用户口径「保存当前数据」）：把界面送来的
/// 现有内容一次性写到文件——文件名界面生成（终端日志_年月日_时分秒.txt），
/// 位置经文件对话框挑，内容是界面上已有的那份（新建或覆盖，不追加）。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SaveSnapshotParams {
    pub page: PageRef,
    pub path: String,
    /// 要落盘的全文（界面终端缓冲的并排文本）。
    pub text: String,
}

/// `save_snapshot` 的回答：写的是哪个文件、落了多少字节。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SaveSnapshotResult {
    pub path: String,
    pub bytes: u64,
}

/// `record` 的回答：记录开没开、写的是哪个文件、哪种类型。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RecordResult {
    pub recording: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<RecordKind>,
}

/// `log` 的参数。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LogParams {
    pub page: PageRef,
}

/// `log` 的回答。收发页是完整显示日志（含 TX 行）；终端页是当前屏幕，
/// `note` 是旧版原话（终端页没有滚动历史日志）。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LogResult {
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// 主题（票 23）：`system` 跟随系统深浅色，`light`/`dark` 是进程级的强制。
///
/// 强制来自 `DEBUG_ASSISTANT_THEME`（旧名沿用，spec 行为 131），serve 进程启动时
/// 读、经 `theme` 方法给外壳——浏览器读不到进程环境变量。它是进程强制不是持久
/// 偏好：不写设置文件，设置模型里没有这个键。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    /// 跟随系统（界面用 `prefers-color-scheme` 实时跟着换）。
    #[default]
    System,
    /// 强制浅色。
    Light,
    /// 强制深色。
    Dark,
}

impl Theme {
    /// 环境变量取值的解析：认 `dark`/`light`（大小写不敏感，首尾空白容忍），
    /// 未设或认不出都跟随系统——写错环境变量不该让界面黑掉，serve 那边照
    /// 非空的原值打警。解析规则钉在这里（`crates/dbg-core/tests/theme.rs`），
    /// 进程环境不进库，测试不用碰全局状态。
    pub fn from_env_value(value: Option<&str>) -> Self {
        match value.map(str::trim) {
            Some(raw) if raw.eq_ignore_ascii_case("dark") => Theme::Dark,
            Some(raw) if raw.eq_ignore_ascii_case("light") => Theme::Light,
            _ => Theme::System,
        }
    }
}

/// `theme` 的回答：核心进程定下的主题偏好。`system` 时外壳自己跟系统。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ThemeResult {
    pub theme: Theme,
}
