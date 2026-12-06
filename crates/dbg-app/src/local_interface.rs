//! 本地接口服务：外壳（界面、MCP 服务）经这里连到核心。
//!
//! 一个 WebSocket 入口 `/ws`。访问规则（ADR 0003）：
//!
//! - 只监听回环地址，别处一律拒绑。
//! - 每个连接都带令牌，放在地址的查询串里：`/ws?token=<令牌>`。令牌每次启动随机生成，
//!   界面那份放在自动打开的地址的 `#` 片段里。
//! - 握手时校验 `Host` 和 `Origin`，规则在 [`dbg_core::access`]。

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use axum::Router;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::{IntoResponse, Response as HttpResponse};
use axum::routing::get;
use dbg_core::access::{check_handshake, token_matches};
use dbg_core::wire::{Frame, PageId, Request, Response};
use dbg_transport::{SerialSpec, SshSpec};
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot};
use tokio::task::JoinHandle;

use crate::core::{CoreHandle, ShellId, ToCore, ToShell};

/// 起一个实例时给的条件。
pub struct Options {
    /// 监听地址。只能是回环地址。
    pub listen: SocketAddr,
    /// 启动时就开好的页面，页号按顺序从 1 分。
    pub pages: Vec<PageOptions>,
}

/// 一个启动时就开好的页面，连什么由它定。
pub enum PageOptions {
    Serial(SerialSpec),
    Ssh(SshSpec),
}

/// 一个跑起来的实例：核心加本地接口。
pub struct Instance {
    addr: SocketAddr,
    token: String,
    shutdown: Option<oneshot::Sender<()>>,
    server: JoinHandle<()>,
    core: JoinHandle<()>,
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

    /// 关掉实例：接口停止监听，各页面的连接随之收尾。
    pub async fn shutdown(mut self) {
        if let Some(shutdown) = self.shutdown.take() {
            let _ = shutdown.send(());
        }
        let _ = (&mut self.server).await;
        self.core.abort();
    }
}

impl Drop for Instance {
    fn drop(&mut self) {
        // 测试失败时实例可能没被正常关掉，不能把任务留在运行时里。
        self.server.abort();
        self.core.abort();
    }
}

/// 起一个实例。
pub async fn serve(options: Options) -> anyhow::Result<Instance> {
    anyhow::ensure!(
        options.listen.ip().is_loopback(),
        "本地接口只能监听回环地址，收到的是 {}",
        options.listen
    );
    let listener = TcpListener::bind(options.listen).await?;
    let addr = listener.local_addr()?;

    let pages = options
        .pages
        .into_iter()
        .enumerate()
        .map(|(index, page)| {
            let spec = match page {
                PageOptions::Serial(spec) => dbg_transport::Spec::Serial(spec),
                PageOptions::Ssh(spec) => dbg_transport::Spec::Ssh(spec),
            };
            (PageId(index as u32 + 1), spec)
        })
        .collect();
    let (core, core_task) = crate::core::Core::start(pages);

    let token = new_token();
    let state = Arc::new(InterfaceState {
        core,
        token: token.clone(),
        next_shell: AtomicU64::new(1),
    });
    let app = Router::new()
        .route("/ws", get(ws_upgrade))
        .with_state(state);

    let (shutdown, shutdown_rx) = oneshot::channel();
    let server = tokio::spawn(async move {
        let serve = axum::serve(listener, app).with_graceful_shutdown(async move {
            let _ = shutdown_rx.await;
        });
        if let Err(error) = serve.await {
            tracing::error!(%error, "本地接口服务出错");
        }
    });

    Ok(Instance {
        addr,
        token,
        shutdown: Some(shutdown),
        server,
        core: core_task,
    })
}

/// 32 字节随机数，写成 64 个十六进制字符。
fn new_token() -> String {
    let mut bytes = [0u8; 32];
    rand::fill(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

struct InterfaceState {
    core: CoreHandle,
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

    ws.on_upgrade(move |socket| shell_session(socket, state))
}

fn rejected(status: StatusCode, reason: String) -> HttpResponse {
    (status, format!("debug-port 拒绝连接：{reason}")).into_response()
}

/// 一个外壳从握完手到断开的全程。
async fn shell_session(socket: WebSocket, state: Arc<InterfaceState>) {
    let (mut sink, mut stream) = socket.split();

    let (out, mut out_rx) = mpsc::unbounded_channel::<ToShell>();
    let shell = ShellId(state.next_shell.fetch_add(1, Ordering::Relaxed));
    state
        .core
        .send(ToCore::ShellJoined {
            shell,
            out: out.clone(),
        })
        .await;

    // 核心送来的帧和回答都从 `out` 走，往套接字写的只有这一处。
    let to_shell = async {
        while let Some(message) = out_rx.recv().await {
            let message = match message {
                ToShell::Stream(frame) => Message::binary(frame.encode()),
                ToShell::Text(text) => Message::text(text),
            };
            if sink.send(message).await.is_err() {
                break;
            }
        }
    };

    let from_shell = async {
        while let Some(Ok(message)) = stream.next().await {
            match message {
                Message::Binary(bytes) => match Frame::decode(bytes) {
                    Ok(Frame::Write { page, data }) => {
                        state.core.send(ToCore::ShellInput { page, data }).await;
                    }
                    // 流帧只有核心会发，外壳发来的就当没看见。
                    Ok(Frame::Stream { .. }) => {}
                    Err(error) => tracing::warn!(%error, "外壳发来一帧解不开的字节"),
                },
                Message::Text(text) => {
                    let response = match serde_json::from_str::<Request>(&text) {
                        Ok(request) => state.core.request(request).await,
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
