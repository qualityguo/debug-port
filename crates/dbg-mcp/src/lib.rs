//! MCP：stdio 服务，13 个工具的全集（send/recv/transport 五件/screen/log_export/
//! gui_new_page/gui_close_page/gui_restart/wait_for/send_and_wait——自 M0 的
//! `send`+`recv` 两个长成现在的样子；本句是双轴评审后改写的自我描述，M0 原话
//! 不再对得上，如实披露）。
//!
//! 三块主体：工具面（经本地接口连到活实例）、等待引擎（[`clock::Clock`] +
//! OSC 3008 帧状态机驱动的 wait_for/send_and_wait）、自愈（`autostart` 的
//! 自动拉起 + 看门狗，`gui_restart` 手动兜底）。
//!
//! 协议出错（参数不对、页面不存在、实例不在）都回成带原因的错误，agent 看得到为什么。

use std::collections::HashMap;
use std::sync::Arc;
pub mod autostart;
use std::path::{Path, PathBuf};

use anyhow::Result;
use dbg_core::osc::{FrameMemory, Pattern, WaitMachine, WaitOutcome};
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
/// 无显示环境（SSH 远程）会跳过、开关关着也不拉，详情都在 gui-autostart.log
/// （双轴评审第 8 条：原话「已在后台进行」在跳过场景下不真实）。
const NO_INSTANCE: &str = "调试助手没有在运行：没有找到活着的实例。已尝试后台自动拉起（无显示环境如 SSH 远程、或开关 DBGMCP_AUTOSTART_GUI 关着时会跳过，详情见 gui-autostart.log），稍等重试；或先运行 debug-port 起一个。";

/// 等待循环每轮 recv 的时限（秒），也是拨表的步距（旧版 0.5s recv + 0.05s 睡）。
const POLL_SLICE: f64 = 0.1;

/// `frame_memory` 里查本页那条的固定说辞（两处调用共用，评审第 9 条去重）。
const FRAME_ENTRY_PROMISE: &str = "frame_memory 已把本页的记下";

/// pattern 编译 + 失败翻成给 agent 的参数错误（wait_for / send_and_wait 共用，
/// 评审第 9 条去重）。
fn compile_pattern(pattern: &str, is_regex: bool) -> Result<dbg_core::osc::Pattern, McpError> {
    dbg_core::osc::Pattern::compile(pattern, is_regex)
        .map_err(|error| McpError::invalid_params(format!("pattern 编译失败: {error}"), None))
}

/// `gui_restart` 拉起后等实例回到发现文件的上限（旧版 10 秒）与轮询步距。
const RESTART_READY_TIMEOUT: f64 = 10.0;
const RESTART_POLL: f64 = 0.5;

#[derive(Clone)]
pub struct DebugPortMcp {
    tool_router: ToolRouter<Self>,
    /// 实例发现文件的目录（`gui_restart` 的收尾判定和重新拉起都用它）。
    instance_dir: PathBuf,
    /// 连着的那一个实例。没有实例时是空的，工具一调就报错。
    client: Option<std::sync::Arc<dbg_app::client::LocalClient>>,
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

#[derive(Debug, Clone, Serialize, Deserialize, JsonSchema)]
pub struct SendArgs {
    /// 连接 id：必须是界面页面，如 "gui:0"（见 pages）。
    pub conn_id: String,
    /// 要发送的文本。
    pub text: Option<String>,
    /// 要发送的十六进制，如 "0x1B 5B" 或 "AA BB"。
    pub hex: Option<String>,
    /// 末尾补一个回车，等同按一次 Enter。
    pub append_newline: Option<bool>,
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
    /// 末尾补一个回车，不给按 true（等同按一次 Enter）。
    pub append_newline: Option<bool>,
    /// 最多等这么久（秒），不给按 30。
    pub timeout: Option<f64>,
    /// 输出停稳判据（秒，无 shell 集成时 pattern 缺席的结束判据），不给按 2。
    pub idle: Option<f64>,
    /// false 时 pattern 当字面量子串；不给按 true。
    pub is_regex: Option<bool>,
}

/// MCP 服务的实现。
impl std::fmt::Debug for DebugPortMcp {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DebugPortMcp")
            .field("连着实例", &self.client.is_some())
            .finish()
    }
}

#[tool_router]
impl DebugPortMcp {
    /// 连到第一个活着的实例；一个都没有时工具仍然能列出来，调用会报错。
    pub async fn connect(instance_dir: &Path) -> Result<Self> {
        Self::connect_with(instance_dir, Clock::Real(std::time::Instant::now())).await
    }

    /// 同 [`Self::connect`]，但等待循环的时钟由调用方给：协议层测试注入假钟。
    pub async fn connect_with(instance_dir: &Path, clock: Clock) -> Result<Self> {
        Self::connect_with_restart(instance_dir, clock, None).await
    }

    /// 同 [`Self::connect_with`]，但 `gui_restart` 的重新拉起编排由调用方给：
    /// 测试注入假拉起，不起真子进程。
    pub async fn connect_with_restart(
        instance_dir: &Path,
        clock: Clock,
        restart: Option<autostart::Config>,
    ) -> Result<Self> {
        let found = dbg_app::discovery::find_alive(instance_dir);
        let client = match found.first() {
            Some(instance) => {
                match dbg_app::client::LocalClient::connect(instance.addr, &instance.token).await {
                    Ok(client) => Some(std::sync::Arc::new(client)),
                    Err(error) => {
                        tracing::warn!(%error, "实例在，但连不上它的本地接口");
                        None
                    }
                }
            }
            None => None,
        };
        Ok(Self {
            tool_router: Self::tool_router(),
            instance_dir: instance_dir.to_path_buf(),
            client,
            clock,
            frames: std::sync::Arc::new(tokio::sync::Mutex::new(HashMap::new())),
            restart,
            watchdog: std::sync::Arc::new(std::sync::Mutex::new(
                autostart::WatchdogState::default(),
            )),
        })
    }

    /// 看门狗状态的句柄：票 31 的循环本体在别处持有同一份，测试也从这里拿。
    pub fn watchdog(&self) -> std::sync::Arc<std::sync::Mutex<autostart::WatchdogState>> {
        self.watchdog.clone()
    }

    /// 校验并返回 `gui:` 页面 id：MCP 只认界面上的页面。
    fn page(conn_id: &str) -> Result<String, McpError> {
        if conn_id.starts_with("gui:") {
            Ok(conn_id.to_owned())
        } else {
            Err(McpError::invalid_params(
                format!(
                    "MCP 已是纯 GUI 模式：连接 id 必须是界面页面（如 'gui:0'），收到：{conn_id:?}"
                ),
                None,
            ))
        }
    }

    async fn call(&self, method: &str, params: Value) -> Result<Value, McpError> {
        let client = self
            .client
            .as_ref()
            .ok_or_else(|| McpError::internal_error(NO_INSTANCE, None))?;
        let response = client.call(method, params).await;
        match response {
            dbg_core::wire::Response {
                ok: true,
                result: Some(result),
                ..
            } => Ok(result),
            dbg_core::wire::Response { error, .. } => Err(McpError::internal_error(
                error.unwrap_or_else(|| "核心没说原因".to_owned()),
                None,
            )),
        }
    }

    #[tool(description = SEND_DOC)]
    async fn send(&self, Parameters(args): Parameters<SendArgs>) -> Result<Json<Value>, McpError> {
        let page = Self::page(&args.conn_id)?;
        let result = self
            .call(
                "send",
                serde_json::json!({
                    "page": page,
                    "text": args.text,
                    "hex": args.hex,
                    "append_newline": args.append_newline.unwrap_or(false),
                }),
            )
            .await?;
        Ok(Json(result))
    }

    #[tool(description = RECV_DOC)]
    async fn recv(&self, Parameters(args): Parameters<RecvArgs>) -> Result<Json<Value>, McpError> {
        let page = Self::page(&args.conn_id)?;
        let client = self
            .client
            .as_ref()
            .ok_or_else(|| McpError::internal_error(NO_INSTANCE, None))?;
        let mut result = client
            .recv(dbg_core::wire::RecvParams {
                page: page.clone(),
                max_bytes: args.max_bytes.unwrap_or(8192),
                timeout: args.timeout.unwrap_or(1.0),
                peek: args.peek.unwrap_or(false),
                clean: args.clean.unwrap_or(false),
            })
            .await
            .map_err(|reason| McpError::internal_error(reason, None))?;
        result.conn_id = page;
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
        let gui_pages = if self.client.is_some() {
            self.call("pages", json!({}))
                .await?
                .get("pages")
                .cloned()
                .unwrap_or_else(|| json!([]))
        } else {
            json!([])
        };
        let running = gui_pages.as_array().is_some_and(|pages| !pages.is_empty());
        // 串口：枚举本机设备，形状照旧（device/description，hwid 新版没有就不编）。
        let serial_ports = if self.client.is_some() {
            let result = self.call("list_serial_ports", json!({})).await?;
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
        let page = Self::page(&args.conn_id)?;
        let info = self
            .call("connect", json!({ "page": page, "open": false }))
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
        let page = Self::page(&args.conn_id)?;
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
            format!("GUI 页面不存在: {page}(现有 {} 个)", list.len()),
            None,
        ))
    }

    #[tool(description = SCREEN_DOC)]
    async fn screen(
        &self,
        Parameters(args): Parameters<ScreenArgs>,
    ) -> Result<Json<Value>, McpError> {
        let page = Self::page(&args.conn_id)?;
        let mut result = self.call("screen", json!({ "page": page })).await?;
        result["conn_id"] = json!(args.conn_id);
        Ok(Json(result))
    }

    #[tool(description = LOG_EXPORT_DOC)]
    async fn log_export(
        &self,
        Parameters(args): Parameters<LogExportArgs>,
    ) -> Result<Json<Value>, McpError> {
        let page = Self::page(&args.conn_id)?;
        let result = self.call("log", json!({ "page": page })).await?;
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
        let page = Self::page(&args.page)?;
        let mut info = self.call("close_page", json!({ "page": page })).await?;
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
        if self.client.is_some() {
            self.call("exit", json!({})).await?;
        }
        // 手动介入：复位看门狗的放弃标志，恢复自动自愈（附录 B.7 第 6 条）。
        self.watchdog.lock().expect("看门狗锁没坏").reset();
        // 重新拉起：走票 30 的自动拉起路径（守卫顺序、拉起锁、等就绪都在里面），
        // `serve` 模式的核心，不开浏览器。编排可注入，测试用假拉起。
        let config = self.restart.clone().unwrap_or_else(|| {
            autostart::production_config(self.instance_dir.clone(), autostart::log_dir_from_env())
        });
        let log = config.log_dir.join("gui-autostart.log");
        autostart::maybe_autostart(&config);
        // 等实例回到发现文件（旧版等套接字 10 秒、每 0.5 秒查一次）。
        // 等待形状与 autostart::wait_for_ready 同一个（评审第 9 条：一处轮询骨架）。
        if self
            .clock
            .wait_for(RESTART_READY_TIMEOUT, RESTART_POLL, || {
                !dbg_app::discovery::find_alive(&self.instance_dir).is_empty()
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
        let page = Self::page(&args.conn_id)?;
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
        let page = Self::page(&args.conn_id)?;
        let timeout = args.timeout.unwrap_or(30.0);
        let idle = args.idle.unwrap_or(2.0);
        // 发送前排空残留字节并把其中帧 uuid 记入记忆：否则上一条被 pattern 提前
        // 返回、帧还开着的命令，其残留起始标记会被本轮误认领（照旧版）。
        {
            let mut frames = self.frame_memory(&page).await;
            let memory = frames.get_mut(&page).expect(FRAME_ENTRY_PROMISE);
            if let Ok(leftover) = self.recv_raw(&page, 0.0).await {
                memory.memorize_in_text(&leftover);
            }
        }
        // 发送半边复用票 27 的 send 路径（人看得见输入），不另写发送逻辑。
        self.call(
            "send",
            json!({
                "page": page,
                "text": args.text,
                "hex": args.hex,
                "append_newline": args.append_newline.unwrap_or(true),
            }),
        )
        .await?;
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

    /// 这个页面的帧记忆（旧版 `_FRAME_SEEN` 每连接一份）。
    async fn frame_memory(
        &self,
        page: &str,
    ) -> tokio::sync::MutexGuard<'_, HashMap<String, FrameMemory>> {
        let mut map = self.frames.lock().await;
        map.entry(page.to_owned()).or_default();
        map
    }

    /// 原始增量读一段（不清洗：状态机要的是带 OSC 标记的原文）。
    async fn recv_raw(&self, page: &str, timeout: f64) -> Result<String, McpError> {
        let client = self
            .client
            .as_ref()
            .ok_or_else(|| McpError::internal_error(NO_INSTANCE, None))?;
        let result = client
            .recv(dbg_core::wire::RecvParams {
                page: page.to_owned(),
                max_bytes: 65536,
                timeout,
                peek: false,
                clean: false,
            })
            .await
            .map_err(|reason| McpError::internal_error(reason, None))?;
        Ok(result.text)
    }

    /// 等待循环（旧版 `_gui_wait` 的骨架）：轮询 recv，把新文本喂给状态机。
    /// 时刻一律问时钟——真钟生产真睡，假钟测试拨表推进，判定不靠真实延时。
    async fn run_wait(&self, page: String, mut machine: WaitMachine) -> Result<Value, McpError> {
        let mut frames = self.frame_memory(&page).await;
        let memory = frames.get_mut(&page).expect(FRAME_ENTRY_PROMISE);
        loop {
            let slice_start = self.clock.now();
            // 最后一轮 recv 的时限卡在超时点上，不越过它干等。
            let text = self.recv_raw(&page, POLL_SLICE).await?;
            let now = self.clock.now();
            if let Some(outcome) = machine.feed(&text, now, memory) {
                return Ok(wait_result(outcome, &page));
            }
            self.clock.wait_until(slice_start + POLL_SLICE).await;
        }
    }
}

/// 等待结局 → 给 agent 的 JSON（字段形状照旧版 `_gui_wait` / `_frame_result`）。
fn wait_result(outcome: WaitOutcome, page: &str) -> Value {
    match outcome {
        WaitOutcome::FrameDone(result) => {
            let mut out = json!({
                "matched": result.matched,
                "frame": true,
                "exit": result.exit,
                "conn_id": page,
                "text": result.text,
                "bytes": result.bytes,
            });
            if let Some(matched) = result.matched_text {
                out["match"] = json!(matched);
            }
            if let Some(reason) = result.reason {
                out["reason"] = json!(reason);
            }
            out
        }
        WaitOutcome::PatternHit {
            matched,
            text,
            note,
        } => {
            let mut out = json!({
                "matched": true,
                "match": matched,
                "conn_id": page,
                "text": text,
                "bytes": text.len(),
            });
            if let Some(note) = note {
                out["note"] = json!(note);
            }
            out
        }
        WaitOutcome::IdleSettled { text, reason } => json!({
            "matched": false,
            "reason": reason,
            "conn_id": page,
            "text": text,
            "bytes": text.len(),
        }),
        WaitOutcome::Timeout {
            reason,
            recent_tail,
            note,
        } => {
            let mut out = json!({
                "matched": false,
                "conn_id": page,
                "reason": reason,
                "recent_tail": recent_tail,
            });
            if let Some(note) = note {
                out["note"] = json!(note);
            }
            out
        }
    }
}

const SEND_DOC: &str = "发送数据，内容会反映到界面：终端页等同键盘逐字输入（收发页填进发送框再点发送，输入框与 TX 日志都可见）。\n\nhex 接受 'AA BB'/'0xAA' 格式，发送控制字符（如 Ctrl+C）用 hex='03'。append_newline=true 时末尾补一个 \\r，等同按一次 Enter（pty 行 discipline 转成单个换行；不会产生多余空行，交互式密码/read 提示场景安全）。";
const RECV_DOC: &str = "读取页面新到的数据（游标语义：只返回上次没读过的，不重复；与用户看到的界面同源）。\n\ntimeout>0 时最多等这么久；peek=true 只看不动游标。clean=true 时把 ANSI/OSC 控制序列洗成可读文本（状态跨调用连续，请始终用同模式读取同一页面；peek+clean 为逐次近似）。hex 字段始终是原始字节。文本按页面字符集增量解码，跨片的半个多字节字符会拼起来。";
const TRANSPORT_LIST_DOC: &str = "枚举调试助手界面页面（gui: 前缀 id）、可用串口设备和 board_info.json 里的板子。\n\n所有操作都以界面页面为单位：对 gui: 页面用 send/recv/screen 即可像人一样操作界面，人和 AI 共享同一份屏幕。串口/板子列表用于选择页面里要打开的设备。";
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
const SEND_AND_WAIT_DOC: &str = "在界面页面上发一条命令并等它执行完（最常用）：发送走界面（人看得见），再等命令结束。\n\n- 有 OSC 3008 shell 集成：以命令帧边界为权威结束，返回 exit 退出码与去噪后的完整输出（frame=true），pattern 可省略，天然免疫回显/残留误匹配\n- 无集成（串口连接的调试机等）自动回退：pattern 匹配，或 idle 输出停稳判据（pattern 省略时输出停稳 idle 秒即认为结束，适合输出长度未知的命令）\n- pattern 缺省时 idle 也可省略（按 2s）；pattern 与 idle 都不给则报错\n- 命令本身要发 \\n 时，传 append_newline=False 并把 \\n 写进 text\n- append_newline=true（默认）在末尾补一个回车：终端页发 \\r 等同按一次 Enter（不会像 \\r\\n 那样经 pty icrnl 变成两个换行），收发页补 \\r\\n\n- matched=false 时带 recent_tail（末尾 1500 字符）便于判断调试机状态";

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

/// 起服务，经 stdio 和 MCP 客户端说话，直到对方断开。
pub async fn run_stdio() -> Result<()> {
    let dir = dbg_app::discovery::default_dir()?;
    // 自动拉起照旧版走后台线程：先起服务应答，核心在旁边慢慢起来。
    // 守卫顺序、锁和等就绪都在里面；任何失败只记 gui-autostart.log。
    // 拉起的子进程交给看门狗的回收器，掉线重拉前好收尸。
    let log_dir = autostart::log_dir_from_env();
    let reaper = Arc::new(autostart::Reaper::default());
    let mut config = autostart::production_config(dir.clone(), log_dir.clone());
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
    let service = DebugPortMcp::connect_with_restart(
        &dir,
        Clock::Real(std::time::Instant::now()),
        Some(config.clone()),
    )
    .await?;
    autostart::spawn_watchdog(config, service.watchdog(), reaper);
    let running = service.serve(stdio()).await?;
    running.waiting().await?;
    Ok(())
}
