//! 文本帧的 JSON 信封。一条 WebSocket 文本消息就是一条。
//!
//! 形状沿用旧版 `ipc.py`，方法名和语义不变：
//!
//! ```text
//! {"id":1,"method":"pages"}            → {"id":1,"ok":true,"result":{...}}
//! {"method":"send","params":{...}}     → {"ok":false,"error":"..."}
//! ```

use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

/// 外壳对核心的一次调用。`id` 由外壳定，核心原样带回，外壳靠它对上请求。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Request {
    /// TypeScript 那头当 number：JSON 里的 id 本来就是数，JSON.stringify 不认 bigint。
    #[ts(type = "number | null")]
    pub id: Option<u64>,
    pub method: String,
    /// 没给时是 `null`，各方法按空对象对待。
    #[serde(default)]
    pub params: Value,
}

/// 核心对一次调用的回答：`result` 和 `error` 只带其中一个。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct Response {
    #[ts(type = "number | null")]
    pub id: Option<u64>,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// 机器判别用的错误码（票 03）：连接层失败这类回答带 [`CODE_CORE_GONE`]，
    /// 客户端比码不比文案；核心正常回答的业务错误不带码，wire 形状不变
    /// （核心从不设它，只有壳内替核心回答时用）。边界一句话（评审写破）：
    /// `code` 是外壳伪造回答的判别标志——核心的 wire 回答恒不带码，见到码
    /// 即知回答是壳内合成的（票 03/05 的跨票张力另见票 03 Comments）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub code: Option<String>,
}

/// 连接层失败的错误码：客户端据此结构判别「实例是不是没了」（重绑机制已
/// 由票 single-instance 退役，判别仍用于报「实例没起来」），不再比对中文
/// 文案（spec 决定 3，票 03）。
pub const CODE_CORE_GONE: &str = "core-gone";

impl Response {
    pub fn ok(id: Option<u64>, result: Value) -> Self {
        Response {
            id,
            ok: true,
            result: Some(result),
            error: None,
            code: None,
        }
    }

    pub fn error(id: Option<u64>, error: impl Into<String>) -> Self {
        Response {
            id,
            ok: false,
            result: None,
            error: Some(error.into()),
            code: None,
        }
    }
}
