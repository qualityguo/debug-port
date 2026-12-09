# 1: 核心：PageKey 进 PageInfo（稳定标识随页面信息下发）

**Status:** ready-for-agent

**Spec:** `.scratch/reorder-stable-identity/spec.md`（Implementation Decisions 第 1/2 条）

**Blocked by:** None

核心内部早有稳定标识：`PageKey`（`crates/dbg-app/src/page.rs:33`，u32，创建时从 1 依次分、关页不回收），`session_mut`、读游标、三个广播函数全按它认路；但 `PageSession::info(id)` 的页面 id 由调用方按位置编好带入（`crates/dbg-app/src/methods.rs:32-77`），PageInfo 里没有它。本票把它暴露出去：

- PageInfo（Rust）加稳定 key 字段，`just gen-types` 重新生成 `ui/src/generated/PageInfo.ts`（wire 增量，对既有外壳无破坏）。
- key 语义：创建时分配、会话存活期间不变——reorder、断开重连都不变号；重启后按 keys/titles 重建（ADR 0002）拿全新 key；不落盘、不进 settings（`tabsFor` 折的是 plugin/title，不受影响，加测试钉住）。
- MCP 位置契约一字不动：`gui:N` 仍是位置+1，`find_page`、stream 帧寻址、`pages_changed` 事件形状只做增量（带的页面信息顺带带 key）。
- 测试（dbg-app，先例：`tab_shell.rs:105-152` 的 Fixture 缝）：reorder 前后各页 key 不变；新建分配未用过的新 key；关页后 key 不回收；重启重建后 key 重新分配；list 与 pages_changed 里 key 与页面一一对应。

## Acceptance

- [ ] PageInfo（Rust + TS 生成物）带稳定 key，reorder 前后不变。
- [ ] `gui:N` 位置语义不变（既有 tab_shell / core 测试不回退）。
- [ ] settings 折叠不含 key（tabsFor 相关测试钉住）。
- [ ] `cargo test --workspace` 全绿，`just quick` 全绿。
