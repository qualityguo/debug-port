//! 本地接口上跑的消息。界面、MCP 服务和核心三方面共用这一份定义。
//!
//! 三条通道：
//!
//! - **二进制帧**：页面的字节流和外壳写回的输入，量大，不走 JSON。见 [`Frame`]。
//! - **JSON 信封**：外壳调用核心的方法，核心回答。见 [`Request`] 和 [`Response`]。
//! - **JSON 事件**：核心主动推给外壳的增量（页面显示日志），不是回答。
//!   见 [`CoreEvent`]。

mod envelope;
mod events;
mod frame;
mod methods;

pub use envelope::{CODE_CORE_GONE, Request, Response};
pub use events::CoreEvent;
pub use frame::{Frame, FrameError, PageId};
pub use methods::{
    AddressesResult, AiWriteAllowedResult, ApprovalChoice, ClearCountersParams,
    ClearCountersResult, ClearExemptionsParams, ClearExemptionsResult, ClearScreenParams,
    ClearScreenResult, ClosePageParams, ClosePageResult, ConnectParams, ConnectResult, DirEntry,
    DisconnectClientParams, DisconnectClientResult, ExemptionsResult, ListDirParams, ListDirResult,
    LogParams, LogResult, NewPageParams, NewPageResult, PageInfo, PageRef, PageState, PagesResult,
    PendingApprovalInfo, PendingApprovalsResult, ReadAtParams, ReadAtResult, RecordKind,
    RecordParams, RecordResult, RecordSplit, RecvParams, RecvResult, ReorderPagesParams,
    ReorderPagesResult, ResolveApprovalParams, ResolveApprovalResult, SaveSnapshotParams,
    SaveSnapshotResult, ScreenParams, ScreenResult, SelectPathParams, SelectPathResult,
    SendChecksum, SendParams, SendResult, SerialParamsInfo, SerialPortInfo, SerialPortsResult,
    SetAiWriteAllowedParams, SetSettingsParams, SetTermSizeParams, SetTermSizeResult,
    SettingsResult, Theme, ThemeResult, UpdateOptionsParams, UpdateOptionsResult,
};
