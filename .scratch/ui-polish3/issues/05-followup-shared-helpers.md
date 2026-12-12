# 05 后续票：e2e harness 与收起 effect 的同形代码提取

**Status:** needs-triage

来源：ui-polish3 code-review（Standards 轴，判断题级，非阻断）。

## 内容

1. `ui/e2e/terminal.spec.ts` 与 `ui/e2e/intent.spec.ts` 各有一份同源 harness（`aiCall`/`send`/`autoApprove`，`startup: ssh`）——提取到 `ui/e2e/helpers` 共享。
2. `SendReceivePage` 里「点别处/Esc 收起」的 document 监听 effect 已出现三处同形（右键菜单、记录类型弹窗、设备候选下拉）——提取成共享的收起钩子（如 `useDismiss(open, onClose)`）。

两处都是既有代码的收口，不引入行为变化；做不做、何时做由维护者 triage。
