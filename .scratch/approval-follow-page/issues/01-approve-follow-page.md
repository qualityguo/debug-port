# 1: 批准 AI 写入后自动切到目标页面（含框上页面标题）

**Status:** claimed（2026-12-19，实现分支走 `approval-follow-page` 集成线）

**Spec:** `.scratch/approval-follow-page/spec.md`

**Blocked by:** None

批准（允许——鼠标点、键盘 Enter、勾「本次不再询问」的允许都算）后，外壳把当前选中的页签切到那张审批单的目标页面；拒绝与暂不处理不切。搭车小项：审批框的目标页从裸序号改成页面标题（spec 例句「写入页面：终端」风格），清单对不上号退回「第 N 页」。

## 现状勘察（2026-12-19，实现前指针）

- **三选的唯一汇口**：`ui/src/App.tsx` 的 `resolveApproval(request, choice)`（~510）——三颗按钮、键盘 Enter/Esc effect（`keyToChoice`，~545）、勾选折算 allow-class 全走它。切页挂这里一处，三条路天然一致；`choice !== 'deny'` 才切。暂不处理是 `.approval-collapse`（~1041），只收框（`setApprovalOpen(false)`），根本不进 resolveApproval——结构上就不切。
- **选中语义**：`selected` 是页面 **key**（`gui:` 序号的数值，用户偏好）；`current = resolveSelection(pages, selected)`（`ui/src/shell/pageArea.ts`）。选中变化经既有 effect 写回设置（`tabsFor`，票 19）。审批单的 `PendingApproval.page` 也是页面 key（`ui/src/shell/approval.ts`）——对得上，直接 `setSelected(approval.page)`。
- **守卫**（spec Implementation Decisions）：目标 key 不在 `pages` 清单就不切（`pages.some(p => p.key === target)`）；已是当前选中就 `setSelected` 同值——React 直接免渲染，设置写回不触发，不用写多余代码。多外壳语义：`selected` 本来就是外壳本地态，只有做裁决的外壳切，其他窗口各自不动。
- **框上文案**：App.tsx ~1002「AI 想往「…」写入第 {approval.page} 页：」→ 标题取 `pages.find(p => p.key === approval.page)?.title`，退回「第 {approval.page} 页」兜底（兜底路 e2e 排不出来，代码审查兜底）。
- **核心侧事实（决定场景设计）**：目标页关闭时核心**自己**落拒挂着的单据并广播 `approval_resolved`（`crates/dbg-app/src/approval_gate.rs`，「人拒/超时/总闸/页面关」四条落定路）——所以「目标页先关掉再批」的确定性外显行为是：关页 → 单据收起、界面不切页、无异常；外壳侧的陈旧单据守卫是竞态窗口里的防线，几行代码即可，不为它造抖动 e2e（CI 刚消过一条竞态，别再种一条）。
- **e2e 现成家伙**（`ui/e2e/approval.spec.ts`）：`aiCall`/`send`（无 Origin WebSocket 即 AI 外壳，目标页写死 `gui:0`）、`approvalBox` 定位、`waitLive`；`harness.createPage(page, '收发页' | '终端页')` 起第二个页签（本地接口建页，页签随 `pages_changed` 出现）。页签选中断言照 `tab-shell.spec.ts:59`：`.tabbar .tab.tab-current .tab-title`。

## Acceptance

- [ ] 人在第二个页签上，AI 往 `gui:0`（终端页）发必弹审批的写：点「允许」→ 选中的页签切回目标页（e2e）。
- [ ] 键盘 Enter 批准 → 同样切（e2e）。
- [ ] 勾「本次不再询问」再允许 → 同样切（e2e）。
- [ ] 「拒绝」不切（e2e）；「暂不处理」不切，从状态栏「N 条待批」唤回再批 → 切（e2e，story 12）。
- [ ] 目标页先关掉：单据由核心收起、界面不切页、无异常（e2e）；外壳侧陈旧单据守卫在码（审查兜底）。
- [ ] 本来就在目标页：批完选中不动、不闪不抖（e2e 断言 tab-current 不变即可）。
- [ ] 审批框显示目标页标题（对得上清单时），人批前就能对上号（e2e）。
- [ ] 不加单元测试（spec Testing Decisions 维护者确认：几行守卫，抽纯函数收益为负）。
- [ ] `npx tsc -b`、eslint 无新告警、vitest、定向 e2e（approval.spec.ts + tab-shell.spec.ts 回归）全绿。

## Notes

- 用词按 GLOSSARY：页面/页签/审批单/审批门/外壳。审批框 aria-label 与三选按钮定位器沿用（approval-dialog-polish、ai-operation-modes/01 的既有断言不能破）。
- 预览夹具若画了审批框要同步（`ui/src/preview.tsx` 在库、`ui/src/bPreview.tsx` dev-only 不入库）。
- 全量测试、提交、推远程等用户发话再动（本会话既定流程）。
