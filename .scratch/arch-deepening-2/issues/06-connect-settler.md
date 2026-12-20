# 6: core.rs 连接清算抽 ConnectSettler（走查候选 5，与 UI 线并行）

**Status:** ready-for-agent

**Spec:** `.scratch/arch-deepening-2/spec.md`（决定 5）

**Blocked by:** 无（Rust 侧与 UI 三条线零交集，随时可动工）

**What to build:** 照 ADR-0007 先例，把 core.rs 里散在各地的连接清算簿记抽成内部 module（暂名 ConnectSettler，文件名动工时定），给「扣回答、等事件、再答」惯用法立第三道 seam。

- 收拢三件事：`pending_connects` 挂单（≈:1081-1165）、`settle_connects` 扣回答补答、`parked_recvs`/`settle_parked_recvs[_as_gone]`（≈:460-487）；散点在 `connect`/`handle_message`/`settle_page_events`。
- 纪律逐条照抄 ADR-0007：
  1. **不摸回答通道**：`PendingConnect` 存数据（key、id、page_ref、时刻）不存 oneshot sender；清算返回效果枚举，core 拿效果去落板、广播事件、答两头的 oneshot。「先广播后回答」的次序仍归 core（上轮 C4/票 06 既成）。
  2. **不摸钟**：方法带 `now: Instant`，settler 自己不调 `now()`。
  3. **清算链整条进门**：挂单/清算/gone 清场全归 settler，调用方只递事实。
- 效果枚举的形状是票内实现细节，不进 spec；settings 持久化（`set_settings` ≈:1863-1889 → settings::store）已薄且干净，**不立 seam**。

## Acceptance

- [ ] settler 单测：挂单、清算补答、gone 清场、换位窗口中的现查（照 approval_gate 纯状态机测试风格）。
- [ ] wire 层既有测试原样当回归网：`cargo test -p dbg-app` 全绿，无测试改判。
- [ ] grep：core.rs 内 `pending_connects`/`parked_recvs` 簿记散点收拢，`connect`/`handle_message`/`settle_page_events` 只递事实。
- [ ] `CARGO_INCREMENTAL=0 just quick` 全绿。

## Comments
