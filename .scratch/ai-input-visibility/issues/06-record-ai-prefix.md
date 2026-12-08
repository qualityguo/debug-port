# 6: 记录文件：AI 输入段加 `[AI]` 前缀

**Status:** ready-for-agent

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 4）

**Blocked by:** 02

- 终端页开着记录时，核心在 AI `send` 落页的时机（02 已识别来源）往记录日志（scrub 可读文本那路，`crates/dbg-app/src/page.rs` 的 scrubber 写盘路径）写入一行标记段：AI 发送的文本以 `[AI] ` 前缀成段，与后续回显/输出自然区分。
- 只动记录文件；终端显示、字节流、MCP `recv`/`read_at`、`log_export` 的 scrub 口径（除前缀行外）不变。hex 发送与收发页不涉及。
- 前缀行的写入与 scrub 清洗状态机互不干扰（直接走日志文件的独立写行，不进 scrubber 的字节输入）。
- 单测：开记录 → MCP send → 日志文件含 `[AI] echo hi` 段；人的键入无前缀；关记录后无写入。

## Acceptance

- [ ] 记录文件中 AI 输入段带 `[AI]` 前缀，其余内容不变。
- [ ] `cargo test -p dbg-app` 全绿，workspace 不回退。
