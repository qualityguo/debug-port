//! MCP：stdio 服务，13 个工具的全集（send/recv/transport 五件/screen/log_export/
//! gui_new_page/gui_close_page/gui_restart/wait_for/send_and_wait——自 M0 的
//! `send`+`recv` 两个长成现在的样子；本句是双轴评审后改写的自我描述，M0 原话
//! 不再对得上，如实披露）。
//!
//! 三块主体：工具面（经本地接口连到活实例，本文件）、等待引擎（[`wait`] 模块：
//! [`clock::Clock`] + OSC 3008 帧状态机驱动的 wait_for/send_and_wait）、自愈
//! （`autostart` 的自动拉起 + 看门狗，`gui_restart` 手动兜底）。
//!
//! 协议出错（参数不对、页面不存在、实例不在）都回成带原因的错误，agent 看得到为什么。

use std::collections::HashMap;
use std::sync::Arc;
pub mod autostart;
use std::path::{Path, PathBuf};

use anyhow::Result;
use dbg_core::osc::{FrameMemory, Pattern, WaitMachine};
use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::wrapper::{Json, Parameters};
use rmcp::model::{ServerCapabilities, ServerConfig};
use rmcp::transport::stdio;
use rmcp::{ErrorData as McpError, ServerHandler, ServiceExt, tool, tool_handler, tool_router};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub mod clock;
pub use clock::{Clock, FakeClock};

/// 实例不在时替它回答的那句，各个工具共用。如实说：自动拉起是「尝试」——
/// 无显示环境（SSH 远程）会跳过、开关关着也不拉，详情都在自动拉起日志里
/// （双轴评审第 8 条：原话「已在后台进行」在跳过场景下不真实）。
/// 开关名与日志文件名从 `autostart` 取（票 03：改名只动一处，文案跟着走）。
/// 绑定指名（票 single-instance）：默认实例与命名实例各有各的说辞。
fn no_instance_note(name: Option<&str>) -> String {
    let which = match name {
        Some(name) => format!("指名的实例「{name}」"),
        None => "默认实例".to_owned(),
    };
    format!(
        "调试助手没有在运行：没有找到{which}的发现文件。已尝试后台自动拉起（无显示环境如 SSH 远程、\
         或开关 {} 关着时会跳过，详情见 {}），稍等重试；或先运行 debug-port 起一个\
         （命名实例加 --instance <名字>）。",
        autostart::SWITCH_ENV,
        autostart::LOG_FILE_NAME
    )
}

/// 连接层失败（实例进程没了、接口断了）翻成给 agent 的错误：指名连的语义下
/// 不自动换实例（票 single-instance），如实报「实例没起来了」并指路，让外壳
/// 转述给人，而不是把写操作落到别的实例上。
fn instance_gone_error(name: Option<&str>, reason: &str) -> McpError {
    let which = match name {
        Some(name) => format!("指名的实例「{name}」"),
        None => "绑定的默认实例".to_owned(),
    };
    McpError::internal_error(
        format!(
            "{which}连不上了（可能已退出）：{reason}。MCP 不会自动换实例；\
             请确认它在运行或重新起一个（默认实例：debug-port serve；\
             命名实例：加 --instance <名字>，MCP 侧环境变量 DEBUG_PORT_INSTANCE 指名）"
        ),
        None,
    )
}

/// pattern 编译 + 失败翻成给 agent 的参数错误（wait_for / send_and_wait 共用，
/// 评审第 9 条去重；实现与说辞在 `wait` 模块）。
use wait::{FRAME_ENTRY_PROMISE, compile_pattern};

pub mod wait;

/// `gui_restart` 拉起后等实例回到发现文件的上限（旧版 10 秒）与轮询步距。
const RESTART_READY_TIMEOUT: f64 = 10.0;
const RESTART_POLL: f64 = 0.5;

#[derive(Clone)]
pub struct DebugPortMcp {
    tool_router: ToolRouter<Self>,
    /// 实例发现文件的目录（`gui_restart` 的收尾判定和重新拉起都用它）。
    instance_dir: PathBuf,
    /// 绑定的实例名字（票 single-instance）：启动时定死，`None` 是默认实例
    /// （钉死 `instance.json`），命名实例是 `Some`。之后所有连接都只对准这
    /// 一个目标文件，连不上就报错，绝不换实例（重绑机制已退役）。
    instance_name: Option<String>,
    /// 连着的那一个实例：客户端和给人打开的网址一并读、一并换（懒连接要在
    /// `&self` 里换掉它们，靠 `RwLock` 的内部可变性）。没有实例时客户端是
    /// 空的，工具一调就报错；绑定目标启动时定死，绝不换实例（票 single-instance）。
    conn: std::sync::Arc<tokio::sync::RwLock<Connection>>,
    /// 等待循环的时钟：真钟生产用，假钟给协议层测试拨表。
    clock: Clock,
    /// 每个页面一份帧 uuid 记忆（旧版 `_FRAME_SEEN`），跨等待调用防旧帧重复认领。
    frames: std::sync::Arc<tokio::sync::Mutex<HashMap<String, FrameMemory>>>,
    /// `gui_restart` 用的重新拉起编排（票 30 的守卫顺序、锁、拉起动作全在里面）。
    /// 生产用真拉起，测试注入假拉起（零真子进程）。
    restart: Option<autostart::Config>,
    /// 看门狗的放弃标志（票 31 接循环本体）：`gui_restart` 手动介入时复位。
    watchdog: std::sync::Arc<std::sync::Mutex<autostart::WatchdogState>>,
}

/// [`DebugPortMcp`] 当前连着的实例：客户端和它给人打开的网址。
#[derive(Default)]
struct Connection {
    client: Option<std::sync::Arc<dbg_app::client::LocalClient>>,
    /// 给人打开的网址（令牌在 `#` 片段里），`transport_list` 带给 agent。
    gui_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct SendArgs {
    /// 连接 id：必须是界面页面，如 "gui:0"（见 pages）。
    pub conn_id: String,
    /// 要发送的文本。
    pub text: Option<String>,
    /// 要发送的十六进制，如 "0x1B 5B" 或 "AA BB"。
    pub hex: Option<String>,
    /// 末尾补一个回车，等同按一次 Enter；text 末尾已带回车时不补。
    pub append_newline: Option<bool>,
    /// 本次动作的意图（票 ai-operation-modes/02）：自由文本，外壳显示给人和
    /// 审批框。开始新动作前申报；缺省只收非致命提示，发送照常。
    pub intent: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct RecvArgs {
    /// 连接 id：必须是界面页面，如 "gui:0"（见 pages）。
    pub conn_id: String,
    /// 最多取这么多字节，不给按 8192。
    pub max_bytes: Option<usize>,
    /// 没有新数据时最多等这么久（秒），不给按 1。
    pub timeout: Option<f64>,
    /// 只看不取，游标不动。
    pub peek: Option<bool>,
    /// 把控制序列洗成可读文本。
    pub clean: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct TransportListArgs {}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct TransportOpenArgs {
    /// 仅支持 'gui'——纯 GUI 模式，不存在无头连接。
    #[serde(default = "default_gui_kind")]
    pub kind: Option<String>,
    /// 'gui:0' 这类页面 id（transport_list 里查）。
    pub page: Option<String>,
    /// 可选，把该页切到指定串口设备（如 /dev/ttyUSB0）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub device: Option<String>,
    /// 可选，终端页切换连接模式 'serial'/'ssh'。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub conn_type: Option<String>,
    /// conn_type='ssh' 时填入界面 SSH 栏；host/user 省略时用界面记住的上次值。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    /// 密码密文显示、不落盘；优先从 board_info.json 读，不要在对话里明文传。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
}

fn default_gui_kind() -> Option<String> {
    Some("gui".to_owned())
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct TransportCloseArgs {
    /// 连接 id：必须是界面页面，如 "gui:0"（见 transport_list）。
    pub conn_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct TransportStatusArgs {
    /// 连接 id：必须是界面页面，如 "gui:0"（见 transport_list）。
    pub conn_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct ScreenArgs {
    /// 连接 id：必须是界面页面，如 "gui:0"（见 transport_list）。
    pub conn_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct LogExportArgs {
    /// 连接 id：必须是界面页面，如 "gui:0"（见 transport_list）。
    pub conn_id: String,
    /// 导出到的本地文件路径。
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct GuiNewPageArgs {
    /// 页面种类：'terminal' 终端 / 'send_receive' 收发；省略时新建收发页。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plugin: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct GuiClosePageArgs {
    /// 'gui:0' 这类页面 id（transport_list 里查）。
    pub page: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct GuiRestartArgs {}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct WaitForArgs {
    /// 连接 id：必须是界面页面，如 "gui:0"（见 pages）。
    pub conn_id: String,
    /// 等着出现的 pattern：默认按正则（多行模式）编译，is_regex=false 当字面量子串。
    pub pattern: String,
    /// 最多等这么久（秒），不给按 30。
    pub timeout: Option<f64>,
    /// false 时 pattern 当字面量子串；不给按 true。
    pub is_regex: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct SendAndWaitArgs {
    /// 连接 id：必须是界面页面，如 "gui:0"（见 pages）。
    pub conn_id: String,
    /// 结束判据：省略时帧边界或 idle 停稳说了算。
    pub pattern: Option<String>,
    /// 要发送的文本。
    pub text: Option<String>,
    /// 要发送的十六进制，如 "0x1B 5B" 或 "AA BB"。
    pub hex: Option<String>,
    /// 末尾补一个回车，不给按 true（等同按一次 Enter）；text 末尾已带回车时不补。
    pub append_newline: Option<bool>,
    /// 最多等这么久（秒），不给按 30。
    pub timeout: Option<f64>,
    /// 输出停稳判据（秒，无 shell 集成时 pattern 缺席的结束判据），不给按 2。
    pub idle: Option<f64>,
    /// false 时 pattern 当字面量子串；不给按 true。
    pub is_regex: Option<bool>,
    /// 本次动作的意图（票 ai-operation-modes/02）：自由文本，外壳显示给人和
    /// 审批框。缺省不报错（`send` 的意图 hint 在本工具不重复给）。
    pub intent: Option<String>,
}

/// 界面页面的 id（'gui:0' 这类）。裸 `String` 收成新类型（票 32 评审缓办的
/// Primitive Obsession）：构造即校验，"MCP 只认 gui: 前缀"这条规则只活在
/// [`GuiPageId::parse`] 一处。线上保持普通字符串：13 个工具的参数结构仍是
/// `String`（serde/schemars 的 wire 形状不动），进了工具层才收成新类型。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GuiPageId(String);

impl GuiPageId {
    /// 校验并返回 `gui:` 页面 id：MCP 只认界面上的页面。
    pub(crate) fn parse(conn_id: &str) -> Result<Self, McpError> {
        if conn_id.starts_with("gui:") {
            Ok(Self(conn_id.to_owned()))
        } else {
            Err(McpError::invalid_params(
                format!(
                    "MCP 已是纯 GUI 模式：连接 id 必须是界面页面（如 'gui:0'），收到：{conn_id:?}"
                ),
                None,
            ))
        }
    }

    pub(crate) fn as_str(&self) -> &str {
        &self.0
    }

    pub(crate) fn into_inner(self) -> String {
        self.0
    }
}

/// MCP 服务的实现。
impl std::fmt::Debug for DebugPortMcp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // 锁被人拿着时如实说「看不准」，Debug 只是给人看的，不阻塞。
        let bound = self
            .conn
            .try_read()
            .map(|conn| conn.client.is_some())
            .unwrap_or(false);
        f.debug_struct("DebugPortMcp")
            .field("连着实例", &bound)
            .finish()
    }
}

#[tool_router]
impl DebugPortMcp {
    /// 连到默认实例（发现文件 `instance.json`，票 single-instance）；一个都
    /// 没有时工具仍然能列出来，调用会报错。
    pub async fn connect(instance_dir: &Path) -> Result<Self> {
        Self::connect_instance_with_restart(instance_dir, None, Self::real_clock(), None).await
    }

    /// 连到指名的实例（发现文件 `instance-<名字>.json`，票 single-instance）。
    /// 绑定目标启动时定死：之后绝不重扫换实例，连不上就报「实例没起来」。
    pub async fn connect_instance(instance_dir: &Path, name: Option<&str>) -> Result<Self> {
        Self::connect_instance_with_restart(instance_dir, name, Self::real_clock(), None).await
    }

    /// 同 [`Self::connect`]，但等待循环的时钟由调用方给：协议层测试注入假钟。
    pub async fn connect_with(instance_dir: &Path, clock: Clock) -> Result<Self> {
        Self::connect_instance_with_restart(instance_dir, None, clock, None).await
    }

    /// 同 [`Self::connect_with`]，但 `gui_restart` 的重新拉起编排由调用方给：
    /// 测试注入假拉起，不起真子进程。
    pub async fn connect_with_restart(
        instance_dir: &Path,
        clock: Clock,
        restart: Option<autostart::Config>,
    ) -> Result<Self> {
        Self::connect_instance_with_restart(instance_dir, None, clock, restart).await
    }

    /// 绑定的本体：目录、名字、时钟、拉起编排全由调用方给。
    pub async fn connect_instance_with_restart(
        instance_dir: &Path,
        instance_name: Option<&str>,
        clock: Clock,
        restart: Option<autostart::Config>,
    ) -> Result<Self> {
        // 指名连（票 single-instance）：只看绑定的那一个发现文件，连得上就连，
        // 连不上先空着——工具一调就报「实例没起来」，不扫目录、不换实例。
        let connection = match dbg_app::discovery::read_instance(instance_dir, instance_name) {
            Some(instance) => {
                let url = instance.url();
                match dbg_app::client::LocalClient::connect(instance.addr, &instance.token).await {
                    Ok(client) => Connection {
                        client: Some(std::sync::Arc::new(client)),
                        gui_url: Some(url),
                    },
                    Err(error) => {
                        tracing::warn!(%error, "实例在，但连不上它的本地接口");
                        Connection::default()
                    }
                }
            }
            None => Connection::default(),
        };
        Ok(Self {
            tool_router: Self::tool_router(),
            instance_dir: instance_dir.to_path_buf(),
            instance_name: instance_name.map(str::to_owned),
            conn: std::sync::Arc::new(tokio::sync::RwLock::new(connection)),
            clock,
            frames: std::sync::Arc::new(tokio::sync::Mutex::new(HashMap::new())),
            restart,
            watchdog: std::sync::Arc::new(std::sync::Mutex::new(
                autostart::WatchdogState::default(),
            )),
        })
    }

    /// 真时钟：connect 系列的缺省（测试才注入假钟）。
    fn real_clock() -> Clock {
        Clock::Real(std::time::Instant::now())
    }

    /// 看门狗状态的句柄：票 31 的循环本体在别处持有同一份，测试也从这里拿。
    pub fn watchdog(&self) -> std::sync::Arc<std::sync::Mutex<autostart::WatchdogState>> {
        self.watchdog.clone()
    }

    /// 现在连着的客户端（克隆一份句柄出来用，不占着锁）。
    async fn current_client(&self) -> Option<std::sync::Arc<dbg_app::client::LocalClient>> {
        self.conn.read().await.client.clone()
    }

    /// 拿到可用的客户端：先看绑着的，没绑着就懒连接一次绑定的目标文件
    /// （票 single-instance：实例可能在 MCP 服务起来之后才出现；懒连接只对准
    /// 这一个目标，绝不重扫目录换实例）。目标文件也不在时报「实例没起来」。
    async fn ensure_client(
        &self,
    ) -> Result<std::sync::Arc<dbg_app::client::LocalClient>, McpError> {
        if let Some(client) = self.current_client().await {
            return Ok(client);
        }
        let name = self.instance_name.as_deref();
        if let Some(instance) = dbg_app::discovery::read_instance(&self.instance_dir, name) {
            if let Some(client) = self.bind(&instance).await {
                return Ok(client);
            }
            // 活文件却连不上：连接在路上断等，报「实例没起来」如旧。
            return Err(McpError::internal_error(no_instance_note(name), None));
        }
        // 文件不在，或在但主人死了（票 sigterm-leftover-instance/01 的现场：
        // kill -9 或崩溃后残留发现文件——read_instance 对死文件返回 None，
        // 懒重连从此只会报「实例没起来」，看门狗放弃后无人摘文件、无人拉起，
        // 只能人工删。死文件在这里自愈：摘掉、触发一次拉起、复位放弃标志，
        // 「杀实例 → 再调工具」能自己爬起来。
        if dbg_app::discovery::read_stale(&self.instance_dir, name).is_some() {
            let _ =
                std::fs::remove_file(dbg_app::discovery::instance_path(&self.instance_dir, name));
            tracing::info!("发现文件里的实例已经死了：摘掉过期文件，尝试重新拉起");
            self.watchdog.lock().expect("看门狗状态锁").reset();
            if let Some(config) = self.restart.clone() {
                autostart::maybe_autostart(&config);
                // 拉起是异步的，给一小段就绪窗：本地 serve 起得快，这一把调用
                // 多半能自己接上；真起不来，下一把工具调用还会再试。
                let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(2);
                while tokio::time::Instant::now() < deadline {
                    tokio::time::sleep(std::time::Duration::from_millis(250)).await;
                    if let Some(fresh) = dbg_app::discovery::read_instance(&self.instance_dir, name)
                        && let Some(client) = self.bind(&fresh).await
                    {
                        return Ok(client);
                    }
                }
            }
        }
        Err(McpError::internal_error(no_instance_note(name), None))
    }

    /// 连上并绑住一个实例（懒连接与自愈重连共用一份接线）。
    async fn bind(
        &self,
        instance: &dbg_app::discovery::InstanceInfo,
    ) -> Option<std::sync::Arc<dbg_app::client::LocalClient>> {
        let client = dbg_app::client::LocalClient::connect(instance.addr, &instance.token)
            .await
            .ok()?;
        let client = std::sync::Arc::new(client);
        *self.conn.write().await = Connection {
            client: Some(client.clone()),
            gui_url: Some(instance.url()),
        };
        Some(client)
    }

    /// 连接层失败的结构判别：比错误码不比文案（票 03）。`LocalClient` 连不上
    /// 实例、连接断了或等不到回答时替核心回的那句（[`dbg_app::client::core_gone`]）
    /// 带着码；业务错误（页面不存在、参数错——核心正常返回的 Response）没有码。
    fn is_connection_lost(response: &dbg_core::wire::Response) -> bool {
        dbg_app::client::is_core_gone(response)
    }

    /// 客户端的 `RecvError`（send/recv 共用的连接层/业务二分）翻成给 agent 的
    /// 错误：连接层失败报「实例没起来」（不重试、不换实例，票 single-instance），
    /// 业务失败原样回来。
    fn client_error(&self, error: dbg_app::client::RecvError) -> McpError {
        match error {
            dbg_app::client::RecvError::CoreGone(reason) => {
                instance_gone_error(self.instance_name.as_deref(), &reason)
            }
            dbg_app::client::RecvError::Reason(reason) => McpError::internal_error(reason, None),
        }
    }

    async fn call(&self, method: &str, params: Value) -> Result<Value, McpError> {
        let client = self.ensure_client().await?;
        let method = method.to_owned();
        let response = client.call(&method, params).await;
        if Self::is_connection_lost(&response) {
            // 绑定的实例没了：把连接清掉（下次调用对同一目标文件懒重连），
            // 错误如实报「实例没起来」，不换实例。
            *self.conn.write().await = Connection::default();
            return Err(instance_gone_error(
                self.instance_name.as_deref(),
                response
                    .error
                    .unwrap_or_else(|| "核心没说原因".to_owned())
                    .as_str(),
            ));
        }
        Self::classify_response(response).map_err(|reason| McpError::internal_error(reason, None))
    }

    /// 类型化的发送（票 ai-write-waiting）：走客户端的窗口分批问，写命中审批
    /// 门时一直等到裁决才回来，不再被单次调用超时误诊成实例退出。业务失败
    /// 原样回来；连接层失败报「实例没起来」，不重绑（票 single-instance）。
    async fn typed_send(
        &self,
        params: dbg_core::wire::SendParams,
    ) -> Result<dbg_core::wire::SendResult, McpError> {
        let client = self.ensure_client().await?;
        client
            .send(params)
            .await
            .map_err(|error| self.client_error(error))
    }

    /// 核心的 Response 翻成结果或业务失败原因（连接层失败在上面已按码分走）。
    fn classify_response(response: dbg_core::wire::Response) -> Result<Value, String> {
        match response {
            dbg_core::wire::Response {
                ok: true,
                result: Some(result),
                ..
            } => Ok(result),
            dbg_core::wire::Response { error, .. } => {
                Err(error.unwrap_or_else(|| "核心没说原因".to_owned()))
            }
        }
    }

    /// 页面是不是终端页：从核心 `pages` 里查该页的 `plugin`。查不到（实例刚
    /// 换、页面刚关）按不是终端页算——拆分 hint 是尽力而为的软提示，不值得
    /// 为它多一轮报错。
    async fn is_terminal_page(&self, page: &str) -> bool {
        let Ok(listed) = self.call("pages", json!({})).await else {
            return false;
        };
        listed
            .get("pages")
            .and_then(Value::as_array)
            .is_some_and(|pages| {
                pages.iter().any(|info| {
                    info.get("id").and_then(Value::as_str) == Some(page)
                        && info.get("plugin").and_then(Value::as_str) == Some("terminal")
                })
            })
    }

    #[tool(description = SEND_DOC)]
    async fn send(&self, Parameters(args): Parameters<SendArgs>) -> Result<Json<Value>, McpError> {
        let page = GuiPageId::parse(&args.conn_id)?;
        let mut params = dbg_core::wire::SendParams {
            page: page.as_str().to_owned(),
            text: args.text.clone(),
            hex: args.hex.clone(),
            append_newline: args.append_newline.unwrap_or(false),
            intent: args.intent.clone(),
            timeout: None,
            resume: None,
        };
        let newline_normalized = normalize_trailing_newline(&mut params);
        let sent = self.typed_send(params).await?;
        let mut result = serde_json::to_value(sent).expect("SendResult 一定能转成 JSON");
        // 非致命 hint 都走返回值里的 `hint`（不拒绝、不改动内容）：拆分软约束
        // （票 01/spec 决定 2）与意图申报（票 ai-operation-modes/02）同一模式。
        // 拆分检测放在本层：核心只管把字节发出去，不该懂 shell 语法；hex 是
        // 字节不是命令行，收发页不是 shell，都不提示。意图缺省的提示不分页面、
        // 不分 text/hex——两条都中时合成一条。
        let mut hints: Vec<&str> = Vec::new();
        if wants_split_hint(args.text.as_deref()) && self.is_terminal_page(page.as_str()).await {
            hints.push(SEND_SPLIT_HINT);
        }
        if args.intent.is_none() {
            hints.push(SEND_INTENT_HINT);
        }
        if newline_normalized {
            hints.push(SEND_NEWLINE_HINT);
        }
        if !hints.is_empty() {
            result["hint"] = json!(hints.join("；"));
        }
        Ok(Json(result))
    }

    #[tool(description = RECV_DOC)]
    async fn recv(&self, Parameters(args): Parameters<RecvArgs>) -> Result<Json<Value>, McpError> {
        let page = GuiPageId::parse(&args.conn_id)?;
        let params = dbg_core::wire::RecvParams {
            page: page.as_str().to_owned(),
            max_bytes: args.max_bytes.unwrap_or(8192),
            timeout: args.timeout.unwrap_or(1.0),
            peek: args.peek.unwrap_or(false),
            clean: args.clean.unwrap_or(false),
        };
        // 连接层失败报「实例没起来」，不重绑（票 single-instance）；类型化的
        // 返回值照旧。
        let client = self.ensure_client().await?;
        let mut result = client
            .recv(params)
            .await
            .map_err(|error| self.client_error(error))?;
        result.conn_id = page.into_inner();
        Ok(Json(
            serde_json::to_value(result).expect("结果一定能转成 JSON"),
        ))
    }

    #[tool(description = TRANSPORT_LIST_DOC)]
    async fn transport_list(
        &self,
        Parameters(_args): Parameters<TransportListArgs>,
    ) -> Result<Json<Value>, McpError> {
        // 页面：实例在就列，不在就空（旧 transport_list 在 GUI 未运行时也能回答）。
        // 票 single-instance：重扫挑实例的机制退役；这里只对绑定的目标文件做
        // 一次懒连接（实例可能在 MCP 起来后才出现），绝不换实例。绑定的实例
        // 死了也如实列空（连接在下面 call 里判明后清掉），不让枚举工具整个报错。
        let _ = self.ensure_client().await;
        let bound = self.current_client().await.is_some();
        let gui_pages = if bound {
            match self.call("pages", json!({})).await {
                Ok(result) => result.get("pages").cloned().unwrap_or_else(|| json!([])),
                Err(_) => json!([]),
            }
        } else {
            json!([])
        };
        let running = gui_pages.as_array().is_some_and(|pages| !pages.is_empty());
        // 串口：枚举本机设备，形状照旧（device/description，hwid 新版没有就不编）。
        let serial_ports = if bound {
            match self.call("list_serial_ports", json!({})).await {
                Ok(result) => {
                    let ports = result.get("ports").cloned().unwrap_or_else(|| json!([]));
                    ports
                        .as_array()
                        .map(|ports| {
                            Value::Array(
                                ports
                                    .iter()
                                    .map(|port| {
                                        json!({
                                            "device": port.get("port").cloned().unwrap_or(Value::Null),
                                            "description": port
                                                .get("description")
                                                .cloned()
                                                .unwrap_or(Value::Null),
                                        })
                                    })
                                    .collect(),
                            )
                        })
                        .unwrap_or_else(|| json!([]))
                }
                Err(_) => json!([]),
            }
        } else {
            json!([])
        };
        // 板子：从当前目录向上找 board_info.json；解析坏了按旧版吞掉列空。
        let (board_info_file, boards) = board_summary();
        let gui_note = if running {
            "GUI 运行中,操作 gui: 页面(人和 AI 共享屏幕)"
        } else {
            "调试助手 GUI 未运行:连接类操作会报错;服务入口已自动拉起 GUI,稍等重试"
        };
        Ok(Json(json!({
            "gui_pages": gui_pages,
            "gui_note": gui_note,
            // 输出时再读 gui_url：上面的懒连接可能已经绑上目标实例。
            "gui_url": self.conn.read().await.gui_url,
            "serial_ports": serial_ports,
            "board_info_file": board_info_file,
            "boards": boards,
        })))
    }

    #[tool(description = TRANSPORT_OPEN_DOC)]
    async fn transport_open(
        &self,
        Parameters(args): Parameters<TransportOpenArgs>,
    ) -> Result<Json<Value>, McpError> {
        let kind = args.kind.unwrap_or_else(|| "gui".to_owned());
        if kind != "gui" {
            return Err(McpError::invalid_params(
                format!("仅支持 kind='gui'(纯 GUI 模式,没有无头连接),收到: {kind:?}"),
                None,
            ));
        }
        let Some(page) = args.page else {
            return Err(McpError::invalid_params(
                "需要 page 参数(如 'gui:0',见 transport_list 的 gui_pages)".to_owned(),
                None,
            ));
        };
        let mut info = self
            .call(
                "connect",
                json!({
                    "page": page,
                    "open": true,
                    "device": args.device,
                    "conn_type": args.conn_type,
                    "host": args.host,
                    "port": args.port,
                    "user": args.user,
                    "password": args.password,
                }),
            )
            .await?;
        info["hint"] = json!(
            "send/recv/wait_for/screen/log_export 都用这个 gui: id;用户在界面上能看到你的每一步操作"
        );
        Ok(Json(info))
    }

    #[tool(description = TRANSPORT_CLOSE_DOC)]
    async fn transport_close(
        &self,
        Parameters(args): Parameters<TransportCloseArgs>,
    ) -> Result<Json<Value>, McpError> {
        let page = GuiPageId::parse(&args.conn_id)?;
        let info = self
            .call("connect", json!({ "page": page.as_str(), "open": false }))
            .await?;
        Ok(Json(json!({
            "closed": args.conn_id,
            "connected": info.get("connected").cloned().unwrap_or(Value::Null),
        })))
    }

    #[tool(description = TRANSPORT_STATUS_DOC)]
    async fn transport_status(
        &self,
        Parameters(args): Parameters<TransportStatusArgs>,
    ) -> Result<Json<Value>, McpError> {
        let page = GuiPageId::parse(&args.conn_id)?;
        let pages = self
            .call("pages", json!({}))
            .await?
            .get("pages")
            .cloned()
            .unwrap_or_else(|| json!([]));
        let list = pages.as_array().expect("pages 一定是数组");
        for info in list {
            if info.get("id").and_then(Value::as_str) == Some(page.as_str()) {
                return Ok(Json(info.clone()));
            }
        }
        Err(McpError::internal_error(
            format!("GUI 页面不存在: {}(现有 {} 个)", page.as_str(), list.len()),
            None,
        ))
    }

    #[tool(description = SCREEN_DOC)]
    async fn screen(
        &self,
        Parameters(args): Parameters<ScreenArgs>,
    ) -> Result<Json<Value>, McpError> {
        let page = GuiPageId::parse(&args.conn_id)?;
        let mut result = self
            .call("screen", json!({ "page": page.as_str() }))
            .await?;
        result["conn_id"] = json!(args.conn_id);
        Ok(Json(result))
    }

    #[tool(description = LOG_EXPORT_DOC)]
    async fn log_export(
        &self,
        Parameters(args): Parameters<LogExportArgs>,
    ) -> Result<Json<Value>, McpError> {
        let page = GuiPageId::parse(&args.conn_id)?;
        let result = self.call("log", json!({ "page": page.as_str() })).await?;
        let text = result.get("text").and_then(Value::as_str).unwrap_or("");
        if let Err(error) = std::fs::write(&args.path, text) {
            return Err(McpError::internal_error(format!("写入失败: {error}"), None));
        }
        let mut out = json!({
            "exported": args.path,
            "conn_id": args.conn_id,
            "chars": text.chars().count(),
        });
        if let Some(note) = result.get("note") {
            out["note"] = note.clone();
        }
        Ok(Json(out))
    }

    #[tool(description = GUI_NEW_PAGE_DOC)]
    async fn gui_new_page(
        &self,
        Parameters(args): Parameters<GuiNewPageArgs>,
    ) -> Result<Json<Value>, McpError> {
        let result = self
            .call("new_page", json!({ "plugin": args.plugin }))
            .await?;
        Ok(Json(result))
    }

    #[tool(description = GUI_CLOSE_PAGE_DOC)]
    async fn gui_close_page(
        &self,
        Parameters(args): Parameters<GuiClosePageArgs>,
    ) -> Result<Json<Value>, McpError> {
        let page = GuiPageId::parse(&args.page)?;
        let mut info = self
            .call("close_page", json!({ "page": page.as_str() }))
            .await?;
        info["note"] = json!("其余页面的 gui: 序号已前移,请重新 transport_list 获取最新页面映射");
        Ok(Json(info))
    }

    #[tool(description = GUI_RESTART_DOC)]
    async fn gui_restart(
        &self,
        Parameters(_args): Parameters<GuiRestartArgs>,
    ) -> Result<Json<Value>, McpError> {
        // 收尾：照票 18 `exit` 的同一条路（连接断开、记录文件写完整、发现文件删
        // 掉），不另写第二套收尾。实例不在就跳过，直接进重新拉起。
        if let Some(client) = self.current_client().await {
            client.call("exit", json!({})).await;
            // 收尾之后连接作废；重新拉起的目标还是同一个（名字不变，见下）。
            *self.conn.write().await = Connection::default();
        }
        // 手动介入：复位看门狗的放弃标志，恢复自动自愈（附录 B.7 第 6 条）。
        self.watchdog.lock().expect("看门狗锁没坏").reset();
        // 重新拉起：走票 30 的自动拉起路径（守卫顺序、拉起锁、等就绪都在里面），
        // `serve` 模式的核心，不开浏览器。编排可注入，测试用假拉起。
        // 票 single-instance：重启的是当前绑定的实例，拉起命令带原名字。
        let config = self.restart.clone().unwrap_or_else(|| {
            let mut config = autostart::production_config(
                self.instance_dir.clone(),
                autostart::log_dir_from_env(),
            );
            config.instance_name = self.instance_name.clone();
            config
        });
        let log = config.log_dir.join(autostart::LOG_FILE_NAME);
        autostart::maybe_autostart(&config);
        // 等绑定的那个实例回到发现文件（旧版等套接字 10 秒、每 0.5 秒查一次）。
        // 等待形状与 autostart::wait_for_ready 同一个（评审第 9 条：一处轮询骨架）。
        let instance_dir = self.instance_dir.clone();
        let instance_name = self.instance_name.clone();
        if self
            .clock
            .wait_for(RESTART_READY_TIMEOUT, RESTART_POLL, move || {
                dbg_app::discovery::is_instance_alive(&instance_dir, instance_name.as_deref())
            })
            .await
        {
            return Ok(Json(json!({ "gui": true, "log": log.to_string_lossy() })));
        }
        Ok(Json(json!({
            "gui": false,
            "log": log.to_string_lossy(),
            "note": "10s 内未见 GUI 套接字,详情查看 log;无显示环境(SSH 远程)无法拉起",
        })))
    }

    #[tool(description = WAIT_FOR_DOC)]
    async fn wait_for(
        &self,
        Parameters(args): Parameters<WaitForArgs>,
    ) -> Result<Json<Value>, McpError> {
        let page = GuiPageId::parse(&args.conn_id)?;
        let timeout = args.timeout.unwrap_or(30.0);
        let pattern = compile_pattern(&args.pattern, args.is_regex.unwrap_or(true))?;
        let machine = WaitMachine::new(pattern, None, false, self.clock.now(), timeout)
            .map_err(|reason| McpError::invalid_params(reason, None))?;
        self.run_wait(page, machine).await.map(Json)
    }

    #[tool(description = SEND_AND_WAIT_DOC)]
    async fn send_and_wait(
        &self,
        Parameters(args): Parameters<SendAndWaitArgs>,
    ) -> Result<Json<Value>, McpError> {
        let page = GuiPageId::parse(&args.conn_id)?;
        let timeout = args.timeout.unwrap_or(30.0);
        let idle = args.idle.unwrap_or(2.0);
        // 发送前排空残留字节并把其中帧 uuid 记入记忆：否则上一条被 pattern 提前
        // 返回、帧还开着的命令，其残留起始标记会被本轮误认领（照旧版）。
        // 记忆的锁在 recv_raw 之后才拿（先读后记的形状照旧；重绑退役后不再有
        // 换实例清记忆的路径，票 single-instance）。
        let id = page.as_str().to_owned();
        if let Ok(leftover) = self.recv_raw(&id, 0.0).await {
            let mut frames = self.frame_memory(&id).await;
            let memory = frames.get_mut(&id).expect(FRAME_ENTRY_PROMISE);
            memory.memorize_in_text(&leftover);
        }
        // 发送半边复用票 27 的 send 路径（人看得见输入），不另写发送逻辑；
        // 类型化发送等在审批裁决上（票 ai-write-waiting）。末尾回车归一化：
        // text 自带回车就不再补（send_and_wait 的补发是默认开的，叠加会变
        // 两次 Enter）。
        let mut send_params = dbg_core::wire::SendParams {
            page: page.as_str().to_owned(),
            text: args.text,
            hex: args.hex,
            append_newline: args.append_newline.unwrap_or(true),
            intent: args.intent,
            timeout: None,
            resume: None,
        };
        normalize_trailing_newline(&mut send_params);
        self.typed_send(send_params).await?;
        let now = self.clock.now();
        let machine = match &args.pattern {
            Some(pattern) => {
                let pattern = compile_pattern(pattern, args.is_regex.unwrap_or(true))?;
                WaitMachine::new(pattern, Some(idle), false, now, timeout)
            }
            // 永不匹配：帧边界（帧结束即命中）或 idle 停稳说了算。
            None => WaitMachine::new(Pattern::Never, Some(idle), true, now, timeout),
        }
        .map_err(|reason| McpError::invalid_params(reason, None))?;
        self.run_wait(page, machine).await.map(Json)
    }
}

const SEND_DOC: &str = "发送数据，内容会反映到界面：终端页等同键盘逐字输入（收发页填进发送框再点发送，输入框与 TX 日志都可见）。\n\n开始新动作前用 intent 申报一句话意图（人在界面上能看到「AI 正在做什么」）；缺省只收非致命提示，发送照常。\n\n写默认经人审批：send 会阻塞到人批准才执行（超时无人批视同拒绝）；被拒或超时返回错误文案，别原样重发，先向人说明用意。危险命令（rm -rf、reboot、整盘 dd 等）会带红警示等人点框，一样的流程。\n\n优先拆成多条命令分条发送（每条回显好读、好定位）；仅在必须保留管道 | 或短路 && 语义时才连写。终端页发含 &&/; 的文本时，返回值会带非致命 hint 提醒拆分，发送照常执行。\n\nhex 接受 'AA BB'/'0xAA' 格式，发送控制字符（如 Ctrl+C）用 hex='03'。append_newline=true 时末尾补一个 \\r，等同按一次 Enter（pty 行 discipline 转成单个换行；不会产生多余空行，交互式密码/read 提示场景安全）。text 末尾已带回车时不再补发（避免叠加成两次 Enter，返回值带 hint 说明）；确要多次回车，显式传 append_newline=false 并把回车写进 text。";

const RECV_DOC: &str = "读取页面新到的数据（游标语义：只返回上次没读过的，不重复；与用户看到的界面同源）。\n\ntimeout>0 时最多等这么久；peek=true 只看不动游标。clean=true 时把 ANSI/OSC 控制序列洗成可读文本（状态跨调用连续，请始终用同模式读取同一页面；peek+clean 为逐次近似）。hex 字段始终是原始字节。文本按页面字符集增量解码，跨片的半个多字节字符会拼起来。";
const TRANSPORT_LIST_DOC: &str = "枚举调试助手界面页面（gui: 前缀 id）、可用串口设备和 board_info.json 里的板子。\n\n所有操作都以界面页面为单位：对 gui: 页面用 send/recv/screen 即可像人一样操作界面，人和 AI 共享同一份屏幕。串口/板子列表用于选择页面里要打开的设备。\n\ngui_url 是这个实例给人打开的网页地址（令牌在 # 片段里）：用户想围观界面时把这个地址给他，或提一句用 debug-open（读发现文件开浏览器）。";
const TRANSPORT_OPEN_DOC: &str = "选中并打开界面页面的连接（等同人按\"打开连接\"按钮），返回页面信息。\n\n- kind: 仅支持 'gui'——纯 GUI 模式，不存在无头连接\n- page: 'gui:0' 这类页面 id（transport_list 里查）\n- device: 可选，把该页切到指定串口设备（如 /dev/ttyUSB0）。已连接且设备不同时先断旧再换新\n- conn_type: 可选，终端页切换连接模式 'serial'/'ssh'\n- host/port/user/password: conn_type='ssh' 时填入界面 SSH 栏；host/user 省略时用界面记住的上次值，密码密文显示、不落盘\n之后 send/recv/screen/log_export 都用这个 gui: id，AI 输入在界面上可见。";
const TRANSPORT_CLOSE_DOC: &str =
    "断开界面页面的连接（等同用户按关闭按钮），页面本身保留；要连标签页一起删除用 gui_close_page。";
const TRANSPORT_STATUS_DOC: &str = "查看界面页面状态：页面种类、连接类型（serial/ssh/tcp-*/udp）、连接状态、目标设备（target，终端页 SSH 模式为 ssh://user@host:port）、字符集、支持的操作。";
const SCREEN_DOC: &str = "看界面页面的当前屏幕：终端页返回仿真的屏幕内容（人眼所见，已去 ANSI 颜色/控制序列），收发页返回接收日志尾部。\n\n适合全屏程序（vim/htop/menu）和查看\"看不见光标在哪\"的场景；滚动的命令输出优先用 recv。";
const LOG_EXPORT_DOC: &str = "把界面页面的日志导出到指定路径留档，作为调试证据。\n\n收发页导出完整收发日志（含 AI 与人发送的 TX 记录）；终端页没有滚动历史，导出当前屏幕内容。";
const GUI_NEW_PAGE_DOC: &str = "在调试助手界面新建一个页面（界面上多一个标签，等同人点加号选种类），返回新页面信息。\n\nplugin: 'terminal' 终端 / 'send_receive' 收发；省略时新建收发页。新标签追加到末尾，具体 gui: 序号以返回值为准。之后用 transport_open(page=新 id, ...) 打开连接再收发。";
const GUI_CLOSE_PAGE_DOC: &str = "删除调试助手界面的一个页面（等同人点该页标签上的 ×），页面连同其连接一并销毁。\n\n- page: 'gui:0' 这类页面 id（transport_list 里查）；连接未断开时自动先断开，不弹确认\n- 与 transport_close（只断开连接、保留页面）不同，本工具直接删掉页面；关闭后其余页面的 gui: 序号会前移，请重新 transport_list 刷新映射";
const GUI_RESTART_DOC: &str = "重启调试助手 GUI（GUI 掉线、自动重拉已放弃时的手动手段）。\n\n- 先把当前实例收尾再重新拉起：收尾与退出同一条路（连接断开、记录文件写完整、发现文件删掉）；拉起走自动拉起路径——serve 模式的核心，不开浏览器\n- 手动介入会复位看门狗的放弃标志，恢复自动自愈\n- 拉起过程细节见返回的 log 路径（gui-autostart.log）；10 秒内实例没回到发现文件就如实报 gui=false";
const WAIT_FOR_DOC: &str = "等界面页面的输出里出现 pattern（只在游标之后的新数据里找，历史绝不重复匹配），命中后消费全部新数据并返回。\n\n- pattern 默认按正则（多行模式 re.M 语义）编译；is_regex=false 当字面量子串。常用 pattern: shell 提示符 r'[$#] $'、登录 r'login:'、关键词 'READY'\n- 有 OSC 3008 shell 集成的设备：命令帧边界是权威结束——帧结束立即返回（matched 随 pattern 是否出现在帧输出，带 exit 退出码），不再傻等超时；帧未结束时 pattern 命中提前返回并带提示（输出可能不完整）\n- 无集成（串口连接的调试机等）自动回退老路径：pattern 匹配或超时\n- matched=false 时带 recent_tail（末尾 1500 字符）便于判断调试机状态";
const SEND_AND_WAIT_DOC: &str = "在界面页面上发一条命令并等它执行完（最常用）：发送走界面（人看得见），再等命令结束。\n\n- 开始新动作前用 intent 申报一句话意图（人在界面上能看到「AI 正在做什么」）；缺省照常执行\n- 优先拆成多条命令分条发送（每条一问一答，输出好读、结束判据各自独立）；仅在必须保留管道 | 或短路 && 语义时才连写\n- 有 OSC 3008 shell 集成：以命令帧边界为权威结束，返回 exit 退出码与去噪后的完整输出（frame=true），pattern 可省略，天然免疫回显/残留误匹配\n- 无集成（串口连接的调试机等）自动回退：pattern 匹配，或 idle 输出停稳判据（pattern 省略时输出停稳 idle 秒即认为结束，适合输出长度未知的命令）\n- pattern 缺省时 idle 也可省略（按 2s）；pattern 与 idle 都不给则报错\n- 命令本身要发 \\n 时，传 append_newline=False 并把 \\n 写进 text\n- append_newline=true（默认）在末尾补一个回车：终端页发 \\r 等同按一次 Enter（不会像 \\r\\n 那样经 pty icrnl 变成两个换行），收发页补 \\r\\n；text 末尾已带回车时不再补发（避免叠加成两次 Enter），要多次回车就传 append_newline=False\n- matched=false 时带 recent_tail（末尾 1500 字符）便于判断调试机状态";

/// `send` 返回值里的拆分提示（票 01/spec 决定 2 的软约束行为半边）：非致命，
/// 不拒绝、不改动内容；只对终端页的文本发送（收发页不是 shell，hex 是字节）。
const SEND_SPLIT_HINT: &str = "命令含 &&/;，若语义允许建议拆成多条发送";

/// `send` 返回值里的意图提示（票 ai-operation-modes/02）：缺 `intent` 只收
/// 非致命提示，发送照常——软规矩立在工具说明里，这里只是忘了时提一句。
const SEND_INTENT_HINT: &str =
    "未申报 intent（意图）：开始新动作前建议在 intent 里用一句话说明本次在干什么";

/// `send` 返回值里的回车归一化提示：text 末尾已带回车时不补 append_newline，
/// 行为变了就告诉调用方（发送照常，只是没补）。
const SEND_NEWLINE_HINT: &str = "text 末尾已带回车，append_newline 未再补发（避免两次 Enter）；确要多次回车请传 append_newline=false 并把回车写进 text";

/// text 是不是已以回车/换行收尾。
fn ends_with_newline(text: Option<&str>) -> bool {
    text.is_some_and(|text| text.ends_with('\r') || text.ends_with('\n'))
}

/// 末尾回车归一化（评审定稿）：`append_newline` 与 text 自带的尾部回车叠加
/// 会变成两次 Enter——调用方的意图是「这条写以一个回车结束」，不是「按两次
/// 回车」；多余的 Enter 落到设备上是真实按键（密码提示、串口菜单会被再戳
/// 一下），归核心层管不住（它只管把字节发出去），归在这层归一。命中返回
/// true，调用方据此附 hint。真要多次回车：显式传 `append_newline=false`，
/// 回车原样写进 text。
fn normalize_trailing_newline(params: &mut dbg_core::wire::SendParams) -> bool {
    if params.append_newline && ends_with_newline(params.text.as_deref()) {
        params.append_newline = false;
        return true;
    }
    false
}

/// `send` 要不要给拆分 hint：文本发送且含 `&&` 或 `;`。hex 发送不提示。
fn wants_split_hint(text: Option<&str>) -> bool {
    text.is_some_and(|text| text.contains("&&") || text.contains(';'))
}

/// 从当前目录向上找 board_info.json，列成给 AI 挑设备用的摘要；解析坏了按旧
/// `transport_list` 的写法吞掉列空。
fn board_summary() -> (Value, Value) {
    let cwd = std::env::current_dir().unwrap_or_default();
    let Some(path) = dbg_core::board_info::find_board_file(&cwd) else {
        return (Value::Null, json!([]));
    };
    let boards = match dbg_core::board_info::load_boards(&path) {
        Ok(boards) => boards,
        Err(_) => return (json!(path.to_string_lossy()), json!([])),
    };
    let summaries: Value = json!(
        boards
            .iter()
            .map(dbg_core::board_info::summarize)
            .collect::<Vec<_>>()
    );
    (json!(path.to_string_lossy()), summaries)
}

#[tool_handler(router = self.tool_router)]
impl ServerHandler for DebugPortMcp {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
    }
}

/// 绑定的实例名字（票 single-instance）：环境变量 `DEBUG_PORT_INSTANCE` 给了
/// 非空值就指名连 `instance-<名字>.json`，没给（或空串）就连默认实例。
fn instance_name_from_env() -> Option<String> {
    parse_instance_name(std::env::var("DEBUG_PORT_INSTANCE").ok())
}

/// 指名解析的纯函数半截（测试缝）：非空值才指名。
fn parse_instance_name(raw: Option<String>) -> Option<String> {
    raw.filter(|name| !name.is_empty())
}

/// 起服务，经 stdio 和 MCP 客户端说话，直到对方断开。
pub async fn run_stdio() -> Result<()> {
    let dir = dbg_app::discovery::default_dir()?;
    // 绑定目标启动时定死，之后连不上只报错，绝不换实例。
    let instance_name = instance_name_from_env();
    // 自动拉起照旧版走后台线程：先起服务应答，核心在旁边慢慢起来。
    // 守卫顺序、锁和等就绪都在里面；任何失败只记 gui-autostart.log。
    // 拉起的子进程交给看门狗的回收器，掉线重拉前好收尸。
    let log_dir = autostart::log_dir_from_env();
    let reaper = Arc::new(autostart::Reaper::default());
    let mut config = autostart::production_config(dir.clone(), log_dir.clone());
    config.instance_name = instance_name.clone();
    config.launch = autostart::watchdog_launcher(reaper.clone());
    if let Err(error) = std::thread::Builder::new()
        .name("gui-autostart".to_owned())
        .spawn({
            let config = config.clone();
            move || {
                let _ = autostart::maybe_autostart(&config);
            }
        })
    {
        tracing::warn!(%error, "自动拉起线程起不来，跳过");
    }
    // 看门狗：实例掉线自动重拉，连败 3 次放弃；gui_restart 复位的正是服务里
    // 这份 WatchdogState（watchdog() 句柄两边共用），放弃标志复位即恢复自愈。
    let service = DebugPortMcp::connect_instance_with_restart(
        &dir,
        instance_name.as_deref(),
        Clock::Real(std::time::Instant::now()),
        Some(config.clone()),
    )
    .await?;
    autostart::spawn_watchdog(config, service.watchdog(), reaper);
    let running = service.serve(stdio()).await?;
    running.waiting().await?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 实例名环境变量给了非空值才指名_空串算默认() {
        // 评审补的钉子：指名入口的语义就一条——非空值才指名，空串/缺席归默认。
        // 解析折成纯函数，不碰进程级 env（并行测试下动 env 既脏又不安全）。
        assert_eq!(
            parse_instance_name(Some("lab".to_owned())).as_deref(),
            Some("lab")
        );
        assert_eq!(parse_instance_name(Some(String::new())), None);
        assert_eq!(parse_instance_name(None), None);
    }

    #[test]
    fn 连接层失败按错误码判别_不看文案() {
        // 同一句「实例不在」的文案、但没有错误码：这是业务错误，不该当成
        // 实例没了（文案哨兵退场的理由：业务错误恰好长一样时会误判）。
        let business = dbg_core::wire::Response::error(
            None,
            dbg_app::client::core_gone().error.unwrap_or_default(),
        );
        assert!(!DebugPortMcp::is_connection_lost(&business));
        // 码在，文案随便换成什么都判连接层失败：比的是结构标志不是句子。
        let mut lost = dbg_core::wire::Response::error(None, "随便什么话");
        lost.code = Some(dbg_core::wire::CODE_CORE_GONE.to_owned());
        assert!(DebugPortMcp::is_connection_lost(&lost));
        // 核心侧 core_gone() 自己带的回答要被判为连接层失败。
        assert!(DebugPortMcp::is_connection_lost(
            &dbg_app::client::core_gone()
        ));
    }

    #[test]
    fn no_instance文案的开关名与日志路径来自autostart模块() {
        let note = no_instance_note(None);
        assert!(
            note.contains(autostart::SWITCH_ENV),
            "开关名要从 autostart 取：{note}"
        );
        assert!(
            note.contains(autostart::LOG_FILE_NAME),
            "日志路径要从 autostart 取：{note}"
        );
        // 常量本身钉住真实值：改名只动 autostart 一处，文案跟着走。
        assert_eq!(autostart::SWITCH_ENV, "DBGMCP_AUTOSTART_GUI");
        assert_eq!(autostart::LOG_FILE_NAME, "gui-autostart.log");
        // 指名连（票 single-instance）：命名实例的文案要能自述是谁没起来。
        let named = no_instance_note(Some("lab"));
        assert!(named.contains("lab"), "{named}");
    }

    #[test]
    fn 实例没了的报错不回退_如实指路() {
        let error = instance_gone_error(Some("lab"), "连接断了");
        let message = error.message;
        assert!(message.contains("lab"), "{message}");
        assert!(message.contains("不会自动换实例"), "{message}");
        assert!(message.contains("--instance"), "{message}");
    }

    /// 临时实例目录，每条测试自己的。
    fn instance_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "debug-port-mcp-unit-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// 起一个实例，空闲退出关掉——本文件测的是绑定，不是生命周期。
    async fn start_instance_in(dir: &Path) -> dbg_app::Instance {
        std::fs::write(dir.join("settings.json"), r#"{ "idle_exit_seconds": 0 }"#).unwrap();
        dbg_app::serve(dbg_app::Options {
            listen: "127.0.0.1:0".parse().unwrap(),
            instance_dir: Some(dir.to_path_buf()),
            instance_name: None,
            settings_path: Some(dir.join("settings.json")),
            theme: dbg_core::wire::Theme::System,
            ui: Default::default(),
            pages: Vec::new(),
        })
        .await
        .unwrap()
    }

    #[tokio::test]
    async fn 默认绑定只连_instance_json_绝不扫别的实例() {
        let dir = instance_dir();
        let instance = start_instance_in(&dir).await;
        // 同目录再放一个「活着的」命名实例，指向没人听的假地址：
        // 旧的重绑机制会扫到它，指名连（票 single-instance）不该看它一眼。
        dbg_app::discovery::write(
            &dir,
            Some("decoy"),
            &dbg_app::discovery::InstanceInfo {
                pid: std::process::id(),
                id: "decoy".to_owned(),
                addr: "127.0.0.1:1".parse().unwrap(),
                token: "decoy".to_owned(),
                name: Some("decoy".to_owned()),
            },
        )
        .unwrap();

        let service = DebugPortMcp::connect_instance_with_restart(
            &dir,
            None,
            Clock::Real(std::time::Instant::now()),
            None,
        )
        .await
        .unwrap();
        let result = service
            .call("pages", serde_json::json!({}))
            .await
            .expect("绑定的默认实例要连上并成功");
        assert!(result.get("pages").is_some());
        assert_eq!(
            service.conn.read().await.gui_url,
            Some(instance.url()),
            "绑的是默认实例（instance.json），不是目录里第一个活着的"
        );
        instance.shutdown().await;
    }

    #[tokio::test]
    async fn 绑定的实例没了_报实例没起来_不回退到别的实例() {
        let dir = instance_dir();
        let instance = start_instance_in(&dir).await;
        let name = "lab";
        dbg_app::discovery::write(
            &dir,
            Some(name),
            &dbg_app::discovery::InstanceInfo {
                pid: std::process::id(),
                id: "decoy".to_owned(),
                addr: "127.0.0.1:1".parse().unwrap(),
                token: "decoy".to_owned(),
                name: Some(name.to_owned()),
            },
        )
        .unwrap();
        let service = DebugPortMcp::connect_instance_with_restart(
            &dir,
            Some(name),
            Clock::Real(std::time::Instant::now()),
            None,
        )
        .await
        .unwrap();

        // 绑定的命名实例文件被拿走（实例退出会删文件，这里模拟删掉），
        // 同目录默认实例还活着：指名连报「实例没起来」，绝不回退到默认实例。
        let _ = std::fs::remove_file(dbg_app::discovery::instance_path(&dir, Some(name)));
        let error = service
            .call("pages", serde_json::json!({}))
            .await
            .expect_err("目标文件没了要报错");
        let message = error.message;
        assert!(message.contains(name), "报错要自述是谁没起来：{message}");
        assert!(message.contains("没有在运行"), "{message}");
        assert!(
            service.conn.read().await.gui_url.is_none(),
            "没连上就不该有 gui_url"
        );
        instance.shutdown().await;
    }

    /// 一个确认已死的 pid：起个立即退出的子进程并收尸，pid 就空了。
    fn dead_pid() -> u32 {
        let mut child = std::process::Command::new("true")
            .spawn()
            .expect("起得出 true");
        child.wait().expect("收得了尸");
        child.id()
    }

    #[tokio::test]
    async fn 懒重连对死文件自愈_摘过期文件_复位放弃标志() {
        // 票 sigterm-leftover-instance/01 的现场：kill -9 后残留的死 pid 发现
        // 文件，看门狗此前已放弃。没有拉起编排（restart=None）时摘文件+复位，
        // 人工起新实例的路能接上。
        let dir = instance_dir();
        dbg_app::discovery::write(
            &dir,
            None,
            &dbg_app::discovery::InstanceInfo {
                pid: dead_pid(),
                id: "stale".to_owned(),
                addr: "127.0.0.1:1".parse().unwrap(),
                token: "stale".to_owned(),
                name: None,
            },
        )
        .unwrap();
        let service = DebugPortMcp::connect_instance_with_restart(
            &dir,
            None,
            Clock::Real(std::time::Instant::now()),
            None,
        )
        .await
        .unwrap();
        service.watchdog().lock().unwrap().gave_up = true;

        let error = match service.ensure_client().await {
            Err(error) => error,
            Ok(_) => panic!("死文件连不上，要报实例没起来"),
        };
        assert!(error.message.contains(autostart::SWITCH_ENV), "{error:?}");
        assert!(
            dbg_app::discovery::read_instance(&dir, None).is_none(),
            "过期的发现文件该被摘掉"
        );
        assert!(
            !service.watchdog().lock().unwrap().gave_up,
            "放弃标志复位：人工起新实例后看门狗能接上"
        );
    }

    #[tokio::test]
    async fn 懒重连对死文件自愈_触发拉起后接上新实例() {
        let dir = instance_dir();
        let instance = start_instance_in(&dir).await;
        // 活实例的发现信息存下，文件换成死 pid 的残留（kill -9 的现场）。
        let alive = dbg_app::discovery::read_instance(&dir, None).expect("实例信息在");
        dbg_app::discovery::write(
            &dir,
            None,
            &dbg_app::discovery::InstanceInfo {
                pid: dead_pid(),
                id: "stale".to_owned(),
                addr: "127.0.0.1:1".parse().unwrap(),
                token: "stale".to_owned(),
                name: None,
            },
        )
        .unwrap();
        // 假拉起：把活实例的信息写回文件（等同拉起了一个真能连的实例）。
        let write_dir = dir.clone();
        let write_info = alive.clone();
        let restart = autostart::Config {
            instance_dir: dir.clone(),
            instance_name: None,
            log_dir: dir.join("logs"),
            env: std::sync::Arc::new(|key: &str| {
                (key == autostart::SWITCH_ENV || key == "DISPLAY").then(|| "1".to_owned())
            }),
            now: std::sync::Arc::new(|| {
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_secs_f64()
            }),
            sleep: std::sync::Arc::new(|_| {}),
            launch: std::sync::Arc::new(move |_command: &[String], _log: &std::path::Path| {
                dbg_app::discovery::write(&write_dir, None, &write_info).unwrap();
                Ok(424242)
            }),
        };
        let service = DebugPortMcp::connect_instance_with_restart(
            &dir,
            None,
            Clock::Real(std::time::Instant::now()),
            Some(restart),
        )
        .await
        .unwrap();
        service.watchdog().lock().unwrap().gave_up = true;

        let client = service.ensure_client().await.expect("自愈后要接上实例");
        let pages = client.call("pages", serde_json::json!({})).await;
        assert!(pages.ok, "接上的就是活着的那一个实例");
        assert!(
            !service.watchdog().lock().unwrap().gave_up,
            "看门狗的放弃标志该被复位"
        );
        instance.shutdown().await;
    }
}
