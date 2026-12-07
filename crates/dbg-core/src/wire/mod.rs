//! 本地接口上跑的消息。界面、MCP 服务和核心三方面共用这一份定义。
//!
//! 两条通道，各占一种 WebSocket 消息：
//!
//! - **二进制帧**：页面的字节流和外壳写回的输入，量大，不走 JSON。见 [`Frame`]。
//! - **文本帧**：JSON 信封，外壳调用核心的方法，核心回答。见 [`Request`] 和 [`Response`]。

mod envelope;
mod frame;
mod methods;

pub use envelope::{Request, Response};
pub use frame::{Frame, FrameError, PageId};
pub use methods::{
    ClearScreenParams, ClearScreenResult, ClosePageParams, ClosePageResult, ConnectParams,
    ConnectResult, DisconnectClientParams, DisconnectClientResult, NewPageParams, NewPageResult,
    PageInfo, PageRef, PageState, PagesResult, ReadAtParams, ReadAtResult, RecvParams, RecvResult,
    ScreenParams, ScreenResult, SendParams, SendResult, SetTermSizeParams, SetTermSizeResult,
};
