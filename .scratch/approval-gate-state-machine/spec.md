# Spec: 审批门编排抽成状态机（ADR 0007）

Status: resolved（票 01 commit 1ad4428）
日期：2026-12-11。来自架构评审（报告存 `/tmp/opencode/architecture-review-20261211-000000.html`）候选 1 的拷问共识。

## 问题

审批门的判定链（`approval.rs` 纯函数）已经干净，但编排半截——`PendingApproval`/`Ask`/resume 续问/deadline/总闸复位——散在 `core.rs`（2228 行）的 `send`、`resolve_approval`、`fire_due`、`set_ai_write_allowed`、`clear_exemptions` 五处。近期每次审批改动都在 god-module 里动刀；理解审批门要跳 5 段。

## 决定（拷问共识 + ADR 0007）

1. **效果式状态机**：新模块 `dbg-app/src/approval_gate.rs`，结构体 `ApprovalGate`。门不摸回答通道（裁决返回效果，核心拿效果去落板/广播/答两头）、不摸钟（方法带 `now: Instant`）。
2. **整条判定链进门**：总闸旗标、豁免记账（**免问白名单**）、黑名单警示、挂单/续问/超时全归门。`send` 入口只递「来源标 + 参数 + 时刻 + 页面是不是终端页」；`clear_exemptions`、`get/set_ai_write_allowed` 转手调门，wire 形状不变。
3. **不动**：wire 形状、`resume` 协议语义、外壳半边（另票 `.scratch/send-window-testability/`）、`testutil` 缝。
4. **测试**：`approval_gate.rs`（795 行 wire 层测试）全保当回归网；另给门加纯状态机单元测试，钉一次一问、窗口语义、超时清单、总闸压过。
5. **一次搬完**：`send`/`resolve_approval`/`fire_due`/`set_ai_write_allowed` 四个出口共享同一张效果枚举，不拆步。

## 有意不做

- `core.rs` 按域拆分（评审候选 5）：留到本票落地后顺势做，不掺本票。
- 错误分类学（候选 6）、`device` 改名（候选 2）、UI 生成类型（候选 3）：各自独立。

## 顺序

候选 1 → 外壳半边票 → 候选 5。
