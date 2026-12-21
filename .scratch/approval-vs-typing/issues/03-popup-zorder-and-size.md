# 3: 浮层让位模态 + 意图浮层收窄收矮（含失焦药丸）

**Status:** resolved（2026-12-21，本会话实现，待提交）

**Spec:** `.scratch/approval-vs-typing/spec.md`

**Blocked by:** None

意图历史浮层（`.ai-intent-history`，z-index 30）开着时审批框（`.confirm-backdrop`，z-index 20）被压在下面：人必须先收浮层才能去审批（用户实测的「不顺手」）。修两条：模态层压过一切浮层（`.confirm-backdrop`/`.dialog-overlay` 20 → 60）；意图浮层本身收窄收矮（用户口径「太长了太宽了」）。搭车小项：已连接而焦点不在终端时浮一枚失焦药丸（票 01 的配套——密码无回显，失焦要有现场证据）。

## 现状勘察（2026-12-21，实现前指针）

- **层序全景**（`ui/src/App.css`）：`.confirm-backdrop` 20、`.dialog-overlay` 20（文件对话框）——模态层；`.device-pop` 40、`.sr-more-pop` 40；`.conn-pop`/`.ai-intent-history`/`.record-pop`/`.exemptions-popover`/`.autosend-pop`/`.icon-btn::after` 30；`.tab-menu`/`.term-menu`/`.context-menu` 10；`.terminal-offline` 5。模态 20 被一切 30/40 压住——不只意图浮层一处（设备候选开着时审批框同样点不到），一并收口。
- **意图浮层的尺寸**：`min-width: min(34rem, 80vw)`（起步就 544px）、`max-height: 12rem`；条目里 `<code>` 全文 `pre-wrap` + `break-all`，一条长 hex 命令能把浮层顶满——用户口径「太长了太宽了」。
- **意图行**：`.ai-intent-line` 是 `inline-flex`，长意图把状态行撑宽；text-overflow 需要 block + overflow 才生效。
- **失焦药丸的皮肤**：`.terminal-offline-pill`（面板底、描边、胶囊、圆点）——语言照抄一份，色淡一档。

## Acceptance

- [x] 意图历史浮层开着、框也开着：浮层中心点到的是模态幕布（e2e `elementFromPoint` 断言）。
- [x] 浮层开着直接点「允许」：框收起、写落板，浮层原样开着（e2e）。
- [x] 意图浮层宽收在 24rem、高收在 9rem，单条命令最多三行省略号（码审；两页意图行对齐的既有 e2e 全绿作回归钉）。
- [x] 长意图截断在行内、全文进 title（码审；intent.spec 的行高对齐 e2e 全绿作回归钉）。
- [x] 已连接而焦点不在终端时，终端右上角浮「未聚焦」药丸；断开时不出（「未连接」药丸别抢戏）。
- [x] 文件对话框同一条模态层序（`.dialog-overlay` 60）。

## Notes

- 模态压过浮层后，浮层在模态开着期间被幕布盖住变暗、不可交互——这是标准模态语义，不是回归。
- 失焦药丸只在「已连接且未聚焦」显形；断开有「未连接」药丸，未连接时不叠两枚。

## Comments

实现（`ui/src/App.css`、`ui/src/shell/TerminalPage.tsx`、`ui/src/shell/intentLine.tsx`）：

- `.confirm-backdrop`/`.dialog-overlay` z-index 60，层序注释写全（approval-vs-typing/03）。
- `.ai-intent-history`：`width: min(24rem, 80vw)`（原 `min-width: min(34rem, 80vw)`）、`max-height: 9rem`；`.ai-intent-history code` 加 `-webkit-line-clamp: 3` 三行省略。
- `.ai-intent-line` 改 `display: block` + `overflow: hidden` + `text-overflow: ellipsis` + `min-width: 0`（flex item 可压缩）；`intentLine.tsx` 的 title 带全文意图（截断后悬停可读全）。
- 失焦提示：`TerminalPage` 加 `terminalFocused` state，`focusin/focusout` 挂终端容器（relatedTarget 还在容器里不算走）；JSX 在 `connected && !terminalFocused` 时渲染 `.terminal-focus-hint` 药丸（role="status"），皮肤照 `.terminal-offline-pill` 同份。
- e2e 首跑教训：`target/debug/debug-port` 内嵌的是上次 `cargo build` 时的 `ui/dist`——改完 UI 必须按 justfile 次序 `ui-build` + `build` 再跑 e2e（已记入票 01 的 Comments）。

验证：`npx playwright test approval.spec.ts intent.spec.ts terminal.spec.ts` 全绿（对重建后的二进制）；全量 e2e 117 过、1 挂（sr.spec 循环发送，单跑即绿——全量串行负载下的计时抖动，与本次改动无耦合路径，同 `.scratch/pty-test-load-flakiness` 前科）。
