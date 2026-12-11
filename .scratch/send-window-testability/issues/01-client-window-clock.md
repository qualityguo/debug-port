# 1: 客户端窗口循环可测化 + 窗口/超时不变量上测试

**Status:** ready-for-agent

**Spec:** `.scratch/send-window-testability/spec.md`

**What to build:** 给 `dbg-app/src/client.rs` 的分批续问循环引入可注入时钟，把「窗口必须小于调用超时」从注释升级为被测试钉住的不变量。

- 时钟缝：与核心审批门同款纪律（递 `now` 或最小 `Clock` trait，动工时定）；不引入第二个大抽象。
- 测试用例（vitest 风格的纯断言，真时钟退场）：
  - [ ] 窗口到点：核心答「还在等」，续问带单号接着等，裁决后正常返回。
  - [ ] 恰在续问发出瞬间核心断开：`RecvError::CoreGone` 冒出，不挂死、不吞错。
  - [ ] 不变量破坏用例：窗口 ≥ 调用超时时显式失败（构造性用例或 debug_assert），证明「ASK_WINDOW < CALL_TIMEOUT」有测试守着。
- [ ] `send` 与 `recv` 的分批问收拢成一处同型循环；`RecvError` 语义不变。
- [ ] 现有 `cargo test -p dbg-app` 全绿；集成测试里依赖真时钟慢跑的审批用例可以留在原地不动（回归网）。

## Comments

- 立票背景：架构评审候选 1（审批门编排抽离，ADR 0007）拷问时定下「外壳半边另开一票」。核心半边见 `dbg-app/src/approval_gate.rs` 与 ADR 0007。
