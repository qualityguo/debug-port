# 1: 审批门编排抽成 approval_gate.rs 状态机

**Status:** resolved（2026-12-11，代码在工作树，待提交——同分支混有先前的「空写直接拒」未提交改动，见 Comments）

**Spec:** `.scratch/approval-gate-state-machine/spec.md`（共识 + ADR 0007）

**What to build:**

- 新模块 `crates/dbg-app/src/approval_gate.rs`：结构体 `ApprovalGate`，收走 `core.rs` 里的 `pending_approvals`/`exemptions`/`next_approval`/`ai_write_allowed` 四个字段和 `PendingApproval`/`Ask` 两个结构。
- 门不摸钟：`submit`/`fire_due` 带 `now: Instant`；`resolve`/`resume`/`set_allowed`/`drop_for_page`/`next_deadline` 不需要时刻就不收。
- 门不构造回答：裁决返回效果（`Submit`/`Resume`/`Resolution`/`Due`/`Switched`），扣着的问（`Ask`）要么在门里扣着、要么随效果交回核心；`pending_answer`/`settle_verdict`/广播次序归核心。
- `core.rs` 五处调用点收成一行效果应用：`send`（AI 分支）、`resolve_approval`、`fire_due`（审批段）、`set_ai_write_allowed`、`close_page`（页面关压过在途单）；`next_deadline` 读 `gate.next_deadline()`；`list_pending_approvals`/`list_exemptions`/`get/set_ai_write_allowed`/`clear_exemptions` 转手调门。
- 判定零件（`approval.rs` 纯函数）不动，被门调用。
- 行为逐条保真：总闸/空写/续问不存在三路的「不 settle」与「settle_only」口径、裁决次序（先广播后回答）、文案（DENY/TIMEOUT/SWITCHED_OFF/PAGE_CLOSED 四路指路）一字不动。

- [x] 门单元测试（`#[cfg(test)]`，tokio pause 时钟）：提交挂单扣问、白名单命中放行、同类豁免记账、总闸关压过在途单、审批超时落拒、窗口到点答还在等、一次一问续问、单不存在、`clear_exemptions` 计数。
- [x] `cargo test -p dbg-app` 全绿（`tests/approval_gate.rs` wire 层回归网 12 条原样通过；`--lib` 49 条含门单元测试 12 条）。
- [x] `core.rs` 里 grep 不到 `pending_approvals`/`exemptions`/`ai_write_allowed`/`next_approval` 字段残留（只剩 wire 方法名字符串，契约刻意不动）。
- [x] `CARGO_INCREMENTAL=0 just quick` 全绿（fmt/clippy/test/ui-typecheck/ui-lint/ui-test，UI 214 条全过）。

## Comments

- 时钟纪律落成「方法带 `now: Instant`」：`submit`/`fire_due` 收时刻，其余方法不需要就不收；门单元测试直接造 `Instant`，没引 Clock trait（一个 adapter = 假想缝）。
- `Ask.reply` 是随问走的不透明载荷：门只存着、随效果交回，从不构造回答——ADR 0007 的「门不摸回答通道」按这个口径落地。
- 行为保真逐条核对过：总闸/空写/续问不存在不 settle、白名单命中与挂单的 settle 口径、裁决次序（先广播后回答）、四路指路文案一字未动。
- 工作树里混有先前会话的未提交改动（`approval.rs` 的空标签兜底 + `visible_text`、`tests/approval_gate.rs` 的空写拒绝测试），本票重构建立在它之上，提交时需分开或一并说明；测试里有一行 `eprintln!("[debug] case {label}")` 调试残留待清。
