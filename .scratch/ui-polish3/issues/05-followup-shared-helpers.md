# 05 后续票：e2e harness 与收起 effect 的同形代码提取

**Status:** needs-triage

来源：ui-polish3 code-review（Standards 轴，判断题级，非阻断）。

## 内容

1. `ui/e2e/terminal.spec.ts` 与 `ui/e2e/intent.spec.ts` 各有一份同源 harness（`aiCall`/`send`/`autoApprove`，`startup: ssh`）——提取到 `ui/e2e/helpers` 共享。
2. `SendReceivePage` 里「点别处/Esc 收起」的 document 监听 effect 已出现三处同形（右键菜单、记录类型弹窗、设备候选下拉）——提取成共享的收起钩子（如 `useDismiss(open, onClose)`）。

两处都是既有代码的收口，不引入行为变化；做不做、何时做由维护者 triage。

## Comments

- 2026-12-12（sr-relayout code-review）：review 又登记了两处同形共享提取需求，归本票——
  1. 意图行整块（`ai-intent` 容器 + 意图按钮/历史浮层 + 行右端的附属勾选）与终端页逐字同构，`TerminalPage.tsx` / `SendReceivePage.tsx` 两份手抄（参考 `TerminalPage` 的实现）；
  2. e2e 夹具：`sr.spec.ts` 的 `aiCall`/`autoApprove` 与 terminal/intent spec 的同名夹具是第三、四份拷贝，应随第 1 条一起收进共享 helpers。
