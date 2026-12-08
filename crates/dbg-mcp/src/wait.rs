//! 等待引擎：`wait_for` / `send_and_wait` 背后的那套机制——pattern 编译、
//! 帧记忆（[`clock::Clock`] + OSC 3008 帧状态机的驱动循环）、原始增量读和
//! 等待结局翻 JSON。工具接线留在 `lib.rs`，这里只管等：票 32 评审缓办的
//! Divergent Change 拆分（等待逻辑改动只落本文件，工具面改动只落 lib.rs）。

use std::collections::HashMap;

use dbg_core::osc::{FrameMemory, Pattern, WaitMachine, WaitOutcome};
use rmcp::model::ErrorData as McpError;
use serde_json::{Value, json};

use crate::{DebugPortMcp, GuiPageId, NO_INSTANCE};

/// 等待循环每轮 recv 的时限（秒），也是拨表的步距（旧版 0.5s recv + 0.05s 睡）。
const POLL_SLICE: f64 = 0.1;

/// `frame_memory` 里查本页那条的固定说辞（两处调用共用，评审第 9 条去重）。
pub(crate) const FRAME_ENTRY_PROMISE: &str = "frame_memory 已把本页的记下";

/// pattern 编译 + 失败翻成给 agent 的参数错误（wait_for / send_and_wait 共用，
/// 评审第 9 条去重）。
pub(crate) fn compile_pattern(pattern: &str, is_regex: bool) -> Result<Pattern, McpError> {
    Pattern::compile(pattern, is_regex)
        .map_err(|error| McpError::invalid_params(format!("pattern 编译失败: {error}"), None))
}

impl DebugPortMcp {
    /// 这个页面的帧记忆（旧版 `_FRAME_SEEN` 每连接一份）。
    pub(crate) async fn frame_memory(
        &self,
        page: &str,
    ) -> tokio::sync::MutexGuard<'_, HashMap<String, FrameMemory>> {
        let mut map = self.frames.lock().await;
        map.entry(page.to_owned()).or_default();
        map
    }

    /// 原始增量读一段（不清洗：状态机要的是带 OSC 标记的原文）。
    /// 连接层失败（实例换了）时重绑一次再用新客户端重试本轮读取。
    pub(crate) async fn recv_raw(&self, page: &str, timeout: f64) -> Result<String, McpError> {
        // 没连着先试着重扫（实例可能后来才起来），再读。
        let client = match self.current_client().await {
            Some(client) => client,
            None => self
                .rebind()
                .await
                .ok_or_else(|| McpError::internal_error(NO_INSTANCE, None))?,
        };
        let params = dbg_core::wire::RecvParams {
            page: page.to_owned(),
            max_bytes: 65536,
            timeout,
            peek: false,
            clean: false,
        };
        let result = match client.recv(params.clone()).await {
            Ok(result) => result,
            Err(reason) if reason == dbg_app::client::core_gone().error.unwrap_or_default() => {
                let client = self
                    .rebind()
                    .await
                    .ok_or_else(|| McpError::internal_error(reason, None))?;
                client
                    .recv(params)
                    .await
                    .map_err(|reason| McpError::internal_error(reason, None))?
            }
            Err(reason) => return Err(McpError::internal_error(reason, None)),
        };
        Ok(result.text)
    }

    /// 等待循环（旧版 `_gui_wait` 的骨架）：轮询 recv，把新文本喂给状态机。
    /// 时刻一律问时钟——真钟生产真睡，假钟测试拨表推进，判定不靠真实延时。
    pub(crate) async fn run_wait(
        &self,
        page: GuiPageId,
        mut machine: WaitMachine,
    ) -> Result<Value, McpError> {
        let id = page.into_inner();
        loop {
            let slice_start = self.clock.now();
            // 最后一轮 recv 的时限卡在超时点上，不越过它干等。
            // 帧记忆只在喂状态机时拿：recv_raw 里可能发生重绑（换实例要清空
            // 记忆），不能攥着记忆的锁跨过它。
            let text = self.recv_raw(&id, POLL_SLICE).await?;
            let mut frames = self.frame_memory(&id).await;
            let memory = frames.get_mut(&id).expect(FRAME_ENTRY_PROMISE);
            let now = self.clock.now();
            if let Some(outcome) = machine.feed(&text, now, memory) {
                return Ok(wait_result(outcome, &id));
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
