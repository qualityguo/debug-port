# 2: 核心：识别 AI 写入并广播 ai_input 事件

**Status:** ready-for-agent

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 1/4 的事件底座）

**Blocked by:** None

字节流没有「谁打的」信息，核心必须在写入口把来源记住并广播。现在的写路径（`crates/dbg-app/src/core.rs` 的 write 处理 → `on_board_data`）不区分来源外壳。

- 核心（page 会话）给「写」打来源标：来自 MCP 外壳的 `send` 标 `ai`，来自界面外壳的写标 `human`（界面外壳编号/类别在 shell 接入时已知）。
- MCP `send` 落到页面时，广播新事件 `ai_input { page, text }`（wire/events.rs 约定，带 `event` 字段的文本帧，参考 `pages_changed` 的广播路径 `broadcast_pages`）。`send_and_wait` 内部的发送同样走这条路径、同样广播。
- 事件只是通知，不进字节流、不改 stream 帧、不影响 `recv`/`read_at` 的内容。
- 单测：MCP 发 send → 收到 `ai_input` 事件且 text 与发送一致；界面外壳的键入不发该事件。

## Acceptance

- [ ] `ai_input` 事件从核心广播到各外壳，text 为 AI 发送的原文。
- [ ] 人的键入不触发该事件。
- [ ] `cargo test --workspace` 全绿。
