//! 本地接口的客户端：外壳用它连实例、调方法。MCP 服务和集成测试都用这一份。
//!
//! 界面不走这里，它在浏览器里用自己的 WebSocket。

use std::collections::VecDeque;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use dbg_core::wire::{Frame, RecvParams, RecvResult, Request, Response};
use futures_util::lock::Mutex;
use futures_util::stream::{SplitSink, SplitStream};
use futures_util::{SinkExt, StreamExt};
use tokio::net::TcpStream;
use tokio_tungstenite::tungstenite::Message as WsMessage;
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use tokio_tungstenite::{MaybeTlsStream, WebSocketStream};

/// 握手最多等这么久。
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// 一次方法调用最多等核心这么久。
const CALL_TIMEOUT: Duration = Duration::from_secs(30);
/// 等 `recv` 时隔多久问核心一次。
const POLL: Duration = Duration::from_millis(20);

type Ws = WebSocketStream<MaybeTlsStream<TcpStream>>;

/// 连到一个实例的外壳。
pub struct LocalClient {
    sink: Mutex<SplitSink<Ws, WsMessage>>,
    stream: Mutex<SplitStream<Ws>>,
    /// 等回答时先到的帧（流帧、清屏帧），留给 [`LocalClient::next_frame`]。
    queued: std::sync::Mutex<VecDeque<Frame>>,
    next_id: AtomicU64,
}

impl LocalClient {
    /// 握手：令牌放在查询串里，不带来源（不是浏览器）。
    pub async fn connect(addr: SocketAddr, token: &str) -> anyhow::Result<Self> {
        let request = format!("ws://{addr}/ws?token={token}")
            .into_client_request()
            .map_err(|error| anyhow::anyhow!("本地接口的地址不对：{error}"))?;
        let connected =
            tokio::time::timeout(CONNECT_TIMEOUT, tokio_tungstenite::connect_async(request))
                .await
                .map_err(|_| {
                    anyhow::anyhow!(
                        "连不上本地接口 {addr}，等了 {} 毫秒",
                        CONNECT_TIMEOUT.as_millis()
                    )
                })?
                .map_err(|error| anyhow::anyhow!("本地接口拒绝了连接：{error}"))?;
        let (socket, _response) = connected;
        let (sink, stream) = socket.split();
        Ok(LocalClient {
            sink: Mutex::new(sink),
            stream: Mutex::new(stream),
            queued: std::sync::Mutex::new(VecDeque::new()),
            next_id: AtomicU64::new(1),
        })
    }

    /// 调一个方法，等它的回答。回答之前到的帧不会丢，见 [`LocalClient::next_frame`]。
    pub async fn call(&self, method: &str, params: serde_json::Value) -> Response {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let request = Request {
            id: Some(id),
            method: method.to_owned(),
            params,
        };
        let text = serde_json::to_string(&request).expect("请求一定能转成 JSON");
        if {
            let mut sink = self.sink.lock().await;
            sink.send(WsMessage::text(text)).await
        }
        .is_err()
        {
            return core_gone();
        }

        let deadline = tokio::time::Instant::now() + CALL_TIMEOUT;
        loop {
            let message =
                match tokio::time::timeout_at(deadline, self.stream.lock().await.next()).await {
                    Ok(Some(Ok(message))) => message,
                    _ => return core_gone(),
                };
            match message {
                WsMessage::Text(text) => {
                    let response: Response = match serde_json::from_str(&text) {
                        Ok(response) => response,
                        Err(_) => continue,
                    };
                    if response.id == Some(id) {
                        return response;
                    }
                }
                WsMessage::Binary(bytes) => {
                    // 核心推来的帧都攒着，[`LocalClient::next_frame`] 慢慢取。
                    if let Ok(frame) = Frame::decode(bytes) {
                        self.queued.lock().unwrap().push_back(frame);
                    }
                }
                _ => {}
            }
        }
    }

    /// 回答之前已经到了的一帧；没有就返回 `None`。
    pub fn next_frame(&self) -> Option<Frame> {
        self.queued.lock().unwrap().pop_front()
    }

    /// 读页面新到的数据（游标语义）。没有新数据时最多等 `timeout` 秒，等到为止。
    ///
    /// 等的动作在这一头做：核心收到 `recv` 手头没有就马上回空的。
    /// 核心拒绝了（页面不存在之类）回来的是原因，不 panic：调用方多半是 MCP 服务，panic 了这次调用就永远没有回答。
    pub async fn recv(&self, params: RecvParams) -> Result<RecvResult, String> {
        let deadline =
            tokio::time::Instant::now() + Duration::from_secs_f64(params.timeout.max(0.0));
        loop {
            let mut ask = params.clone();
            ask.timeout = 0.0;
            let value = serde_json::to_value(&ask).expect("参数一定能转成 JSON");
            let result = match self.call("recv", value).await {
                Response {
                    ok: true,
                    result: Some(result),
                    ..
                } => result,
                Response { error, .. } => {
                    return Err(error.unwrap_or_else(|| "核心没说原因".to_owned()));
                }
            };
            let result: RecvResult = serde_json::from_value(result)
                .map_err(|error| format!("核心的 recv 回答看不懂：{error}"))?;
            if result.bytes > 0 || tokio::time::Instant::now() >= deadline {
                return Ok(result);
            }
            tokio::time::sleep(POLL).await;
        }
    }
}

/// 连不上或者等不到回答时替核心给的回答。
pub fn core_gone() -> Response {
    Response::error(
        None,
        "本地接口没有回答，实例可能已经退出。请重新运行 debug-port。",
    )
}
