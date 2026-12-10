//! 核心 → 外壳的推送事件（文本帧）。不是方法回答：文本帧里没有 `id`、带 `event`
//! 字段的就是事件，外壳按 [`CoreEvent`] 解。
//!
//! 和字节流的二进制帧并列：字节走二进制帧，页面的显示日志增量走这里。

use serde::{Deserialize, Serialize};
use ts_rs::TS;

use super::frame::PageId;
use crate::wire::methods::PageInfo;

/// 推送事件。每页的显示日志追加是第一个，后面的界面需要的推送往枚举里加。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum CoreEvent {
    /// 收发页显示日志的增量：把 `text` 原样追加到该页日志的末尾。
    ///
    /// `seq` 按页从 1 起单调递增，每追加一次加一。外壳发现序号有缺口
    /// （自己的 WebSocket 丢了消息）就用 `screen` 对账重来，别闷头往下接。
    PageLog {
        /// 页号，和字节流二进制帧同一套（页号 = 位置 + 1）。
        page: PageId,
        /// TypeScript 那头当 number：JSON 序号本来就是数，bigint 过不了 JSON.stringify。
        #[ts(type = "number")]
        seq: u64,
        /// 追加的文本，行尾换行已含在内。
        text: String,
    },
    /// 页面清单变了（新建、关闭、排序、连接的三态变化）：整表推给外壳，
    /// 外壳照单全收，不自己拼增量。页面的字节和计数不进来——它们一跳一跳地变，
    /// 不值得为它们广播（票 19：标签壳靠这份清单跟着核心走，MCP 远程关页也在其中）。
    PagesChanged {
        /// 全量页面清单，次序就是标签的次序；`id` 已按位置重算。
        pages: Vec<PageInfo>,
    },
    /// AI 经 MCP 的 `send` 落到页面上了（票 ai-input-visibility/02）：`text` 是
    /// 发送的原文（hex 发送没有原文，不广播；`append_newline` 补的 `\r` 不在
    /// 里面）。只是通知：不进字节流、不改 stream 帧、不影响 `recv`/`read_at`。
    /// 界面拿它在随后的回显里匹配 AI 打的字（票 03）。
    AiInput {
        /// 页号，和字节流二进制帧同一套（页号 = 位置 + 1）。
        page: PageId,
        /// AI 发送的原文。
        text: String,
        /// AI 申报的意图（票 ai-operation-modes/02）：send 的 `intent` 原样透传，
        /// 自由文本。缺省不带这个字段（`skip_serializing_if`）——无意图的事件
        /// 与旧形状一模一样。
        #[serde(default, skip_serializing_if = "Option::is_none")]
        #[ts(optional)]
        intent: Option<String>,
    },
    /// 全局「AI 写」开关变了（票 ai-input-visibility/04）：屏蔽、解除都推给
    /// 所有外壳，界面的状态栏按钮照它就地翻（票 05）。开关存核心、不落盘，
    /// 重启复位「允许」。值没变的 set 不广播。
    AiWriteChanged {
        /// 现在还允不允许 AI 写。
        allowed: bool,
    },
    /// AI 的写被审批门挂起（票 ai-operation-modes/01）：`text` 是写的原文
    /// （hex 发送是 HEX 展示），`class` 是同类豁免的归类标签（命令首词或帧
    /// 特征），`danger` 是黑名单警示——命中才有，只警示不拦截。批准前不落板。
    /// 所有外壳都收到，界面拿它弹审批框。
    ApprovalPending {
        /// 审批单号：`resolve_approval`、`approval_resolved` 都拿它对账。
        #[ts(type = "number")]
        request: u64,
        /// 页号，和字节流二进制帧同一套（页号 = 位置 + 1）。
        page: PageId,
        /// 写的原文（文本原样；hex 是带空格的 HEX 展示）。
        text: String,
        /// 这次写是不是 hex 发送（框上标注「HEX」）。
        hex: bool,
        /// 同类豁免的归类标签：选「本会话此类免问」时豁免的就是它。
        class: String,
        /// 黑名单警示行（命中才有）。只帮人集中注意力，不是拦截的理由。
        danger: Option<String>,
        /// AI 申报的意图（票 ai-operation-modes/02）：send 的 `intent` 原样
        /// 透传，框上让人知道「我在批准什么」；缺省缺席。
        intent: Option<String>,
    },
    /// 一张审批单有了结果（票 01）：人批了、拒了、超时视同拒绝、总闸压过
    /// 待批，都从这条广播。界面拿它收起对应的审批框；MCP 那头的结果走它
    /// 自己 `send` 调用的回答（错误文案里带原因）。
    ApprovalResolved {
        /// 对应 `approval_pending` 的单号。
        #[ts(type = "number")]
        request: u64,
        /// 批准（真落板了）还是没批（拒/超时/总闸）。
        approved: bool,
    },
}
