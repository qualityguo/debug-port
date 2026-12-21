# 1: 审批框焦点礼让：弹出不抢终端焦点，关闭后送回

**Status:** resolved（2026-12-21，本会话实现，待提交）

**Spec:** `.scratch/approval-vs-typing/spec.md`

**Blocked by:** None

审批框弹出的那一拍，焦点在终端上就不抢——键入继续进板子（密码无回显，抢焦点=丢键入，这是手敲登录失败的主因）；xterm 的输入框是 textarea，全局 Enter/Esc 裁决自动让路，密码的回车不会被当成「批准」。焦点在别处才落到框上，键盘批准照旧。框关闭（批完/暂不处理）时焦点若跟着框走了（点了按钮、按钮随框卸载），送回当前页的终端让人接着敲。礼让时状态栏提示一声。

## 现状勘察（2026-12-21，实现前指针）

- **框的 JSX 与 autoFocus**：`ui/src/App.tsx` 审批框 `autoFocus` + `tabIndex={-1}`（打开即聚焦框体的旧决定：聚焦按钮会让 Enter 双触发）。摘 `autoFocus`、挂 ref，聚焦动作归 effect。
- **键盘裁决的既有让路**：`ui/src/shell/useApprovals.ts` 的键盘 effect 对 INPUT/TEXTAREA/contentEditable 直接 return——xterm 的 `.xterm-helper-textarea` 是 TEXTAREA，终端持焦时 Enter/Esc 天然不劫持（这条守卫就是「密码回车≠批准」的护栏，不用新写）。
- **焦点送回的目标**：xterm 的输入 textarea 在 `.terminal` 容器里；当前可见页槽用 `.page-slot:not([hidden])` 选。收发页没有 `.terminal`，查不到就不动（礼让只属于终端页的键入场景）。
- **已知陷阱**：点「允许」后按钮随框卸载，Chromium 这一瞬 `document.activeElement` 还指着**已脱钩的按钮节点**（不是 body）——送回判据必须把「已脱钩节点」算进去，e2e 首跑红在这。

## Acceptance

- [x] 人在终端敲着标记，框弹出后接着敲的标记继续进板子（假板子回显），不掉进框里（e2e）。
- [x] 密码的回车进板子：框不被全局 Enter 批准关掉（e2e）。
- [x] 点允许落板后，焦点已回终端——接着敲的标记继续回显（e2e）。
- [x] 焦点不在终端时框弹出：键盘批准照旧（框获得焦点，Enter/Esc 有效）——useApprovals.test 既有键盘裁决三条全绿作回归钉。
- [x] 礼让时状态栏出提示「终端焦点没动」。
- [x] 批准后自动切目标页（approval-follow-page/01）行为不变：既有 approval.spec 全绿。

## Notes

- 用词按 GLOSSARY：外壳、审批单、页面、页签、调试机。
- 审批框 aria-label 与三选按钮定位器不动，既有 e2e 定位器沿用。

## Comments

实现（本会话，`ui/src/App.tsx`）：

- 摘掉框体 `autoFocus`，挂 `approvalDialogRef`；新增「焦点礼让」effect（依赖 `[approvalOpen, notify]`）：弹出沿上看 `activeElement.closest('.terminal')`——在终端里就 notify（warn 档「AI 写待审批弹出：终端焦点没动，点框里的按钮处理」）并 return；不在才 focus 框体。关闭沿上（含「暂不处理」收起）activeElement 是 body / null / 已脱钩节点就 focus 当前可见页槽的终端 textarea。
- effect 放在 `token === null` 早退之前（hooks 规则）；`approvalOpen` 用 `approvalBox.approvals[0] !== undefined && approvalBox.open` 现算。
- e2e 首跑红在焦点送回：探针显示点击后 activeElement 已是 body，但 effect 时刻是**脱钩按钮**——把脱钩节点算进 orphaned 判据后转绿。次跑发现 e2e 跑的是旧内嵌 UI（`target/debug/debug-port` 是 12-20 的 `include_bytes!`）——按 justfile 次序 `ui-build` + `cargo build` 重建后才验证到真实现。

验证：`npx tsc -b` 绿；`npx eslint src/` 零告警；`npx vitest run` 391 条全绿；定向 e2e `approval.spec.ts` 3 条全绿（新 2 + 既有 1 回归）。
