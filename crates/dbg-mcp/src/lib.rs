//! MCP：stdio 服务。M0 只有 `send`、`recv` 两个工具，经本地接口连到已经运行的实例；
//! 自动拉起和看门狗在 M5。
//!
//! 协议出错（参数不对、页面不存在、实例不在）都回成带原因的错误，agent 看得到为什么。

use std::path::Path;

use anyhow::Result;
use rmcp::handler::server::router::tool::ToolRouter;
use rmcp::handler::server::wrapper::{Json, Parameters};
use rmcp::model::{ServerCapabilities, ServerConfig};
use rmcp::transport::stdio;
use rmcp::{ErrorData as McpError, ServerHandler, ServiceExt, tool, tool_handler, tool_router};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// 实例不在时替它回答的那句，各个工具共用。
const NO_INSTANCE: &str = "调试助手没有在运行：没有找到活着的实例。先运行 debug-port 起一个，再调用工具。（M0 还没有自动拉起，M5 再加。）";

#[derive(Clone)]
pub struct DebugPortMcp {
    tool_router: ToolRouter<Self>,
    /// 连着的那一个实例。没有实例时是空的，工具一调就报错。
    client: Option<std::sync::Arc<dbg_app::client::LocalClient>>,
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
            client,
        })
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
}

const SEND_DOC: &str = "发送数据，内容会反映到界面：终端页等同键盘逐字输入。\n\ntext 支持 \\r\\n\\t 转义（与界面发送框一致）；hex 接受 'AA BB'/'0xAA' 格式，发送控制字符（如 Ctrl+C）用 hex='03'。append_newline=true 时末尾补一个回车：终端页发 \\r（等同按一次 Enter，pty 行 discipline 转成单个换行；不会产生多余空行，交互式密码/read 提示场景安全）。";
const RECV_DOC: &str = "读取页面新到的数据（游标语义：只返回上次没读过的，不重复）。\n\ntimeout>0 时最多等这么久；peek=true 只看不动游标。clean=true 把 ANSI/OSC 控制序列洗成可读文本。hex 字段始终是原始字节。";

#[tool_handler(router = self.tool_router)]
impl ServerHandler for DebugPortMcp {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
    }
}

/// 起服务，经 stdio 和 MCP 客户端说话，直到对方断开。
pub async fn run_stdio() -> Result<()> {
    let dir = dbg_app::discovery::default_dir()?;
    let service = DebugPortMcp::connect(&dir).await?.serve(stdio()).await?;
    service.waiting().await?;
    Ok(())
}
