//! 本地接口服务：外壳（界面、MCP 服务）经这里连到核心。
//!
//! 一个 WebSocket 入口 `/ws`。访问规则（ADR 0003）：
//!
//! - 只监听 IPv4 回环地址（ADR 0003：只绑 127.0.0.1），别处一律拒绑。
//! - 每个连接都带令牌，放在地址的查询串里：`/ws?token=<令牌>`。令牌每次启动随机生成，
//!   界面那份放在自动打开的地址的 `#` 片段里。
//! - 握手时校验 `Host` 和 `Origin`，规则在 [`dbg_core::access`]。

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::path::PathBuf;

use crate::ui::UiAssets;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use axum::Router;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response as HttpResponse};
use axum::routing::get;
use dbg_core::access::{check_handshake, token_matches};
use dbg_core::wire::{Frame, Request, Response, Theme};
use dbg_transport::Spec;
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};

use crate::core::{CoreHandle, RunningCore, ShellId, ShellKind, ToCore, ToShell};
use axum::serve::ListenerExt;

/// 起一个实例时给的条件。
pub struct Options {
    /// 监听地址。只能是 IPv4 回环地址。
    pub listen: SocketAddr,
    /// 启动时就开好的页面，每个连什么由它的 [`Spec`] 定，页号按顺序从 1 分。
    pub pages: Vec<Spec>,
    /// 实例发现文件放哪个目录（[`crate::discovery`]）。不给就用默认的；测试一律给临时目录。
    pub instance_dir: Option<PathBuf>,
    /// 实例的名字（票 single-instance）：`serve --instance <名字>` 给的，
    /// `None` 是默认实例，钉死 `instance.json`。命名实例落 `instance-<名字>.json`。
    pub instance_name: Option<String>,
    /// 设置文件在哪（[`crate::settings`]）。不给就用平台默认；测试一律给临时目录。
    pub settings_path: Option<PathBuf>,
    /// 内嵌的界面，在本地接口自己的地址上提供。没有构建产物就是空的。
    pub ui: UiAssets,
    /// 进程定下的主题偏好（票 23）。serve 进程拥有环境：入口读
    /// `DEBUG_ASSISTANT_THEME`（dbg_core::wire::Theme::from_env_value 的解析），
    /// 从这里交给核心，`theme` 方法再给外壳——浏览器读不到进程环境变量。
    pub theme: Theme,
}

/// 一个跑起来的实例：核心加本地接口。
pub struct Instance {
    addr: SocketAddr,
    token: String,
    core: RunningCore,
    /// 实例自己退出（空闲退出或 `exit` 方法）并完成收尾的另一头。
    exited: Option<oneshot::Receiver<()>>,
}

impl Instance {
    /// 本地接口监听的地址。
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    /// 每次启动随机生成的令牌。
    pub fn token(&self) -> &str {
        &self.token
    }

    /// 给人打开的地址，令牌在 `#` 片段里，不会随页面请求发出去。
    pub fn url(&self) -> String {
        format!("http://{}/#{}", self.addr, self.token)
    }

    /// 等实例自己退出并完成收尾（空闲退出或 `exit` 方法）：接口停了、
    /// 发现文件删了、各页面的连接关了。
    pub async fn wait_exit(&mut self) {
        if let Some(exited) = self.exited.take() {
            let _ = exited.await;
        }
    }

    /// 关掉实例（Ctrl+C 走的就是这条）：核心停，各页面的连接随之收尾，
    /// 接口停止监听，发现文件删掉。和空闲退出、`exit` 方法是同一条收尾路。
    pub async fn shutdown(mut self) {
        self.core.abort();
        self.wait_exit().await;
    }
}

impl Drop for Instance {
    fn drop(&mut self) {
        // 测试失败时实例可能没被正常关掉，不能把任务留在运行时里。
        self.core.abort();
    }
}

/// 起一个实例。
pub async fn serve(options: Options) -> anyhow::Result<Instance> {
    anyhow::ensure!(
        is_ipv4_loopback(options.listen.ip()),
        "本地接口只能监听 IPv4 回环地址，收到的是 {}",
        options.listen
    );
    let listener = TcpListener::bind(options.listen).await?;
    let addr = listener.local_addr()?;

    let settings_path = options
        .settings_path
        .clone()
        .or_else(crate::settings::default_path);
    let settings = match &settings_path {
        Some(path) => crate::settings::load(path),
        None => {
            tracing::warn!(
                "设置文件的位置定不下来（XDG_CONFIG_HOME 和 HOME 都没有），从默认值开始"
            );
            dbg_core::settings::Settings::default()
        }
    };
    let mut core = RunningCore::start(options.pages, settings, settings_path, options.theme);

    let token = new_token();
    let instance_dir = match &options.instance_dir {
        Some(dir) => Some(dir.clone()),
        None => match crate::discovery::default_dir() {
            Ok(dir) => Some(dir),
            Err(error) => {
                tracing::warn!(%error, "实例发现文件写不了，debug-port mcp 找不到这个实例");
                None
            }
        },
    };
    let discovery_file = match instance_dir {
        Some(dir) => {
            let name = options.instance_name.as_deref();
            match crate::discovery::claim(
                &dir,
                name,
                &crate::discovery::InstanceInfo {
                    pid: std::process::id(),
                    id: crate::discovery::new_id(),
                    addr,
                    token: token.clone(),
                    name: name.map(str::to_owned),
                },
            ) {
                Ok(file) => Some(file),
                // 单实例守卫拒了（同目录同一目标文件已有活实例，报错文案里带
                // 现有实例的 gui_url，票 single-instance）：核心已经起了，先收掉
                // 再把错误交出去。
                Err(error) => {
                    core.abort();
                    return Err(error.into());
                }
            }
        }
        None => None,
    };
    let state = Arc::new(InterfaceState {
        core: core.handle(),
        ui: options.ui,
        token: token.clone(),
        next_shell: AtomicU64::new(1),
    });
    let app = Router::new()
        .route("/ws", get(ws_upgrade))
        // 其余路径都是界面。
        .fallback(ui_page)
        .with_state(state);

    let (shutdown, shutdown_rx) = oneshot::channel();
    let server = tokio::spawn(async move {
        // 本地接口是小消息高频的通道（流帧、事件、回答）：关掉 Nagle，
        // 别让回答粘在没确认的前一帧后面等 40 毫秒的延迟 ACK。
        let listener = listener.tap_io(|stream| {
            let _ = stream.set_nodelay(true);
        });
        let serve = axum::serve(listener, app).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        if let Err(error) = serve.await {
            tracing::error!(%error, "本地接口服务出错");
        }
    });

    // 监督任务：核心退出（空闲退出、exit 方法叫的，或者被人关掉的）都从这条
    // 路收尾——停接口、删发现文件，收尾齐了喊一声。
    let (exited, exited_rx) = oneshot::channel();
    let core_task = core.hand_over_task();
    tokio::spawn(async move {
        let _ = core_task.await;
        let _ = shutdown.send(());
        let mut server = server;
        let _ = (&mut server).await;
        if let Some(file) = discovery_file {
            let _ = std::fs::remove_file(file);
        }
        let _ = exited.send(());
    });

    Ok(Instance {
        addr,
        token,
        core,
        exited: Some(exited_rx),
    })
}

/// 只有 127.0.0.1 这样的 IPv4 回环地址算数。`::1` 也是回环，但 ADR 0003 定的是只绑 127.0.0.1。
fn is_ipv4_loopback(ip: IpAddr) -> bool {
    ip.is_loopback() && ip.is_ipv4()
}

/// 32 字节随机数，写成 64 个十六进制字符。
fn new_token() -> String {
    let mut bytes = [0u8; 32];
    rand::fill(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

struct InterfaceState {
    core: CoreHandle,
    ui: UiAssets,
    token: String,
    /// 给外壳编号用。
    next_shell: AtomicU64,
}

async fn ws_upgrade(
    State(state): State<Arc<InterfaceState>>,
    headers: HeaderMap,
    Query(query): Query<HashMap<String, String>>,
    ws: WebSocketUpgrade,
) -> HttpResponse {
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok());
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok());
    if let Err(reason) = check_handshake(host, origin) {
        return rejected(StatusCode::FORBIDDEN, reason.to_string());
    }

    let token = query.get("token").map(String::as_str).unwrap_or_default();
    if !token_matches(&state.token, token) {
        return rejected(StatusCode::UNAUTHORIZED, "令牌不对".to_owned());
    }

    // 外壳的种类（票 ai-input-visibility/02）：Origin 是浏览器 WebSocket 必带的
    // 头，带了（check_handshake 已校验是本工具自己的来源）就是界面外壳；不带的是
    // MCP 服务这类非浏览器外壳，它的「写」按 AI 对待。
    let kind = if origin.is_some() {
        ShellKind::Ui
    } else {
        ShellKind::Ai
    };

    ws.on_upgrade(move |socket| shell_session(socket, state, kind))
}

async fn ui_page(State(state): State<Arc<InterfaceState>>, uri: axum::http::Uri) -> HttpResponse {
    crate::ui::respond(state.ui, uri.path())
}

fn rejected(status: StatusCode, reason: String) -> HttpResponse {
    (status, format!("debug-port 拒绝连接：{reason}")).into_response()
}

/// 一个外壳从握完手到断开的全程。`kind` 是握手时定下的外壳种类（票 02）。
async fn shell_session(socket: WebSocket, state: Arc<InterfaceState>, kind: ShellKind) {
    let (mut sink, mut stream) = socket.split();

    let (out, mut out_rx) = mpsc::unbounded_channel::<ToShell>();
    let shell = ShellId(state.next_shell.fetch_add(1, Ordering::Relaxed));
    state
        .core
        .send(ToCore::ShellJoined {
            shell,
            out: out.clone(),
            kind,
        })
        .await;

    // 核心送来的帧、事件和回答都从 `out` 走，往套接字写的只有这一处。
    let to_shell = async {
        while let Some(message) = out_rx.recv().await {
            let message = match message {
                ToShell::Frame(frame) => Message::binary(frame.encode()),
                ToShell::Event(event) => {
                    Message::text(serde_json::to_string(&event).expect("事件一定能转成 JSON"))
                }
                ToShell::Text(text) => Message::text(text),
            };
            if sink.send(message).await.is_err() {
                break;
            }
        }
    };

    let from_shell = async {
        while let Some(message) = stream.next().await {
            let message = match message {
                Ok(message) => message,
                Err(error) => {
                    tracing::debug!(%error, "外壳的连接出了错");
                    break;
                }
            };
            match message {
                Message::Binary(bytes) => match Frame::decode(bytes) {
                    Ok(Frame::Write { page, data }) => {
                        state.core.send(ToCore::ShellInput { page, data }).await;
                    }
                    // 流帧和清屏帧只有核心会发，外壳发来的就当没看见。
                    Ok(Frame::Stream { .. }) | Ok(Frame::Clear { .. }) => {}
                    Err(error) => tracing::warn!(%error, "外壳发来一帧解不开的字节"),
                },
                Message::Text(text) => {
                    let response = match serde_json::from_str::<Request>(&text) {
                        Ok(request) => state.core.request(shell, request).await,
                        Err(error) => {
                            Response::error(None, format!("请求不是合法的 JSON：{error}"))
                        }
                    };
                    let _ = out.send(ToShell::Text(
                        serde_json::to_string(&response).expect("回答一定能转成 JSON"),
                    ));
                }
                Message::Close(_) => break,
                _ => {}
            }
        }
    };

    tokio::select! {
        _ = to_shell => {},
        _ = from_shell => {},
    }
    state.core.send(ToCore::ShellLeft { shell }).await;
}
