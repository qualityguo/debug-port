//! 本地接口的客户端：外壳用它连实例、调方法。MCP 服务和集成测试都用这一份。
//!
//! 界面不走这里，它在浏览器里用自己的 WebSocket。

use std::collections::VecDeque;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use dbg_core::wire::{
    CoreEvent, Frame, RecvParams, RecvResult, Request, Response, SendParams, SendResult,
};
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
/// `recv` 单次问核心最多等这么久：等在核心那边，外壳分批问，
/// 每批都留出调用超时的余地。
const ASK_WINDOW: Duration = Duration::from_secs(25);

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

    /// 等核心推来的下一个事件（页面的显示日志增量）。等到的回答没有调用在等，
    /// 丢掉；等到的流帧进队列，留给 [`LocalClient::next_frame`]。
    pub async fn next_event(&self) -> anyhow::Result<CoreEvent> {
        loop {
            let message = self
                .stream
                .lock()
                .await
                .next()
                .await
                .ok_or_else(|| anyhow::anyhow!("本地接口断了，等不到事件"))?
                .map_err(|error| anyhow::anyhow!("本地接口的连接出了错：{error}"))?;
            match message {
                WsMessage::Text(text) => {
                    if let Ok(event) = serde_json::from_str::<CoreEvent>(&text) {
                        return Ok(event);
                    }
                    // 别的文本帧是没有调用在等的回答：丢掉。
                }
                WsMessage::Binary(bytes) => {
                    if let Ok(frame) = Frame::decode(bytes) {
                        self.queued.lock().unwrap().push_back(frame);
                    }
                }
                _ => {}
            }
        }
    }

    /// 发送（票 ai-write-waiting）。命中审批门时等在核心那边：按窗口分批问
    /// （`recv` 同一套形状，每问都给调用超时留出余地），窗口到点核心答「还在
    /// 等审批」，拿单号续问接着等，直到裁决（批/拒/审批超时/总闸）才回来。
    /// 连接层失败与业务失败的出路同 [`Self::recv`]。
    pub async fn send(&self, mut params: SendParams) -> Result<SendResult, RecvError> {
        let mut resume = None;
        loop {
            params.timeout = Some(ASK_WINDOW.as_secs_f64());
            params.resume = resume;
            let value = serde_json::to_value(&params).expect("参数一定能转成 JSON");
            let response = self.call("send", value).await;
            if is_core_gone(&response) {
                return Err(RecvError::CoreGone(
                    response.error.unwrap_or_else(|| "核心没说原因".to_owned()),
                ));
            }
            if !response.ok {
                return Err(RecvError::Reason(
                    response.error.unwrap_or_else(|| "核心没说原因".to_owned()),
                ));
            }
            let result = response.result.expect("成功的回答带着结果");
            let result: SendResult = serde_json::from_value(result)
                .map_err(|error| RecvError::Reason(format!("核心的 send 回答看不懂：{error}")))?;
            if !result.pending {
                return Ok(result);
            }
            resume = result.request;
        }
    }

    /// 读页面新到的数据（游标语义）。没有新数据时最多等 `timeout` 秒，等到为止。
    ///
    /// 等在核心那边：新数据一到马上回答，不再轮询。回答在等待窗口里分批要，
    /// 每批留出调用超时的余地。核心拒绝了（页面不存在之类）回来的是原因，不
    /// panic：调用方多半是 MCP 服务，panic 了这次调用就永远没有回答。
    pub async fn recv(&self, params: RecvParams) -> Result<RecvResult, RecvError> {
        let deadline =
            tokio::time::Instant::now() + Duration::from_secs_f64(params.timeout.max(0.0));
        loop {
            let mut ask = params.clone();
            let remaining = deadline
                .saturating_duration_since(tokio::time::Instant::now())
                .min(ASK_WINDOW);
            ask.timeout = remaining.as_secs_f64();
            let value = serde_json::to_value(&ask).expect("参数一定能转成 JSON");
            let result = match self.call("recv", value).await {
                Response {
                    ok: true,
                    result: Some(result),
                    ..
                } => result,
                // 连接层失败按错误码判别，不比文案（票 03）。
                response if is_core_gone(&response) => {
                    return Err(RecvError::CoreGone(
                        response.error.unwrap_or_else(|| "核心没说原因".to_owned()),
                    ));
                }
                Response { error, .. } => {
                    return Err(RecvError::Reason(
                        error.unwrap_or_else(|| "核心没说原因".to_owned()),
                    ));
                }
            };
            let result: RecvResult = serde_json::from_value(result)
                .map_err(|error| RecvError::Reason(format!("核心的 recv 回答看不懂：{error}")))?;
            if result.bytes > 0 || tokio::time::Instant::now() >= deadline {
                return Ok(result);
            }
        }
    }
}

/// 连接层失败的错误码（[`crate::wire::CODE_CORE_GONE`]）的再出口：客户端比码
/// 不比文案（票 03）。边界一句话（评审写破）：`code` 是外壳合成回答的判别
/// 标志，核心的 wire 回答恒不带码——带码的回答必出自壳内伪造（`core_gone`）。
pub fn is_core_gone(response: &Response) -> bool {
    response.code.as_deref() == Some(dbg_core::wire::CODE_CORE_GONE)
}

/// 连不上或者等不到回答时替核心给的回答。带结构标志（错误码），调用方比码
/// 判别，不比文案。
pub fn core_gone() -> Response {
    let mut response = Response::error(
        None,
        "本地接口没有回答，实例可能已经退出。请重新运行 debug-port。",
    );
    response.code = Some(dbg_core::wire::CODE_CORE_GONE.to_owned());
    response
}

/// `recv` 失败的两条出路（票 03 的枚举适配器）：连接层失败意味着实例没了，
/// 业务失败是核心的正常回答，重试无意义。
#[derive(Debug, Clone, PartialEq)]
pub enum RecvError {
    /// 连接层失败（实例不在、连接断），原因照旧带给 agent。
    CoreGone(String),
    /// 核心正常回答的错误（页面不存在之类）。
    Reason(String),
}

impl RecvError {
    /// 给 agent 的原因（两种失败都带话）。
    pub fn reason(&self) -> &str {
        match self {
            RecvError::CoreGone(reason) | RecvError::Reason(reason) => reason,
        }
    }
}
