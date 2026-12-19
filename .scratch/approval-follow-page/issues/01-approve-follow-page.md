# 1: 批准 AI 写入后自动切到目标页面（含框上页面标题）

**Status:** resolved（2026-12-19，commit 591634f）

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

- [x] 人在第二个页签上，AI 往 `gui:0`（终端页）发必弹审批的写：点「允许」→ 选中的页签切回目标页（e2e）。
- [x] 键盘 Enter 批准 → 同样切（e2e）。
- [x] 勾「本次不再询问」再允许 → 同样切（e2e）。
- [x] 「拒绝」不切（e2e）；「暂不处理」不切，从状态栏「N 条待批」唤回再批 → 切（e2e，story 12）。
- [x] 目标页先关掉：单据由核心收起、界面不切页、无异常（e2e）；外壳侧陈旧单据守卫在码（审查兜底）。
- [x] 本来就在目标页：批完选中不动、不闪不抖（e2e 断言 tab-current 不变即可）。
- [x] 审批框显示目标页标题（对得上清单时），人批前就能对上号（e2e）。
- [x] 不加单元测试（spec Testing Decisions 维护者确认：几行守卫，抽纯函数收益为负）。
- [x] `npx tsc -b`、eslint 无新告警、vitest、定向 e2e（approval.spec.ts + tab-shell.spec.ts 回归）全绿。

## Notes

- 用词按 GLOSSARY：页面/页签/审批单/审批门/外壳。审批框 aria-label 与三选按钮定位器沿用（approval-dialog-polish、ai-operation-modes/01 的既有断言不能破）。
- 预览夹具若画了审批框要同步（`ui/src/preview.tsx` 在库、`ui/src/bPreview.tsx` dev-only 不入库）。
- 全量测试、提交、推远程等用户发话再动（本会话既定流程）。

## Comments

实现（分支 `afp/01-approve-follow-page`，基线 8b6fbee，commit 591634f）：

- **切页挂 `resolveApproval` 一处**（`ui/src/App.tsx`）：三颗按钮、键盘 Enter/Esc、勾「本次不再询问」折算全走它，切一处三条批准路天然一致。发裁决前同步切——`choice !== 'deny'` 才切（暂不处理只收框 `setApprovalOpen(false)`，结构上不进这里）；守卫 `pageOfKey(pages, target) !== null`（批准前页面被关就不切，界面不跳空——核心「页面关」落定路之外的竞态窗口防线）；已在本页时 `setSelected` 同值 React 免渲染，票 19 的设置写回不触发，没写多余代码。`selected` 是外壳本地态，只切做裁决的窗口（story 9 结构兑现）。
- **键盘 effect 依赖补 `pages`**：守卫读的是当下清单，清单变了重挂监听（eslint-disable 的注释同步说明）。
- **框上目标页带标题**：「AI 想往『文本』写入第 1 页：」改「写入页面：<标题>（HEX）：」——标题取 `pageOfKey(pages, approval.page)?.title`，清单对不上号退回「第 N 页」兜底（兜底路 e2e 排不出来，码审兜底）；HEX 标注保留，原文怎么读是批准的关键信息。`preview.tsx` 夹具的审批框样例同步（bPreview.tsx 已不存在，无需动）。
- **e2e 七场景**（`ui/e2e/approval.spec.ts` 新 describe「批准后自动切到目标页」，红-绿走完：切页与标题四条在旧壳上红、三条守卫场景先绿作回归钉）：鼠标允许（含框上「写入页面：终端 1」断言、批后 xterm 看见命令回显）、键盘 Enter、勾免问三条批准路断言切回目标页；拒绝不切；暂不处理不切、状态栏 `.approval-summon` 唤回再批照样切（story 12）；目标页先关——经本地接口 `close_page`（审批框幕布盖着页签，界面路径点不到 ×；确认框交互归 tab-shell），断言 AI 侧收 `PAGE_CLOSED_GUIDANCE`（「这条待批的写作废」，与调查注释预判的「不要原样重发」不同——红跑里纠的）、框收起、界面不切页、`已连接` 健在；本就在目标页批完 tab-current 不动。页签选中断言照 tab-shell.spec 的 `.tabbar .tab.tab-current .tab-title`。
- **场景勘误**：本地接口 `new_page` 建页**不**自动选中（自动选中是「+」菜单界面路的事），首跑红在前提上——场景改成建页后人点第二个页签，恰是用户故事「人在收发页看日志」的动作。

验证：

- TDD：先写七场景对旧壳跑红（4 红在缺的行为上、1 红在写错的核心文案预期上、2 绿为回归钉），实现后转绿。
- `cd ui && npm run build`（含 `tsc -b`）绿；`npx eslint src/` 零告警；`npx vitest run` 328 条全绿。
- 定向 e2e：`npx playwright test approval.spec.ts tab-shell.spec.ts` 21 条全绿（新 7 + 既有 approval 4 回归 + tab-shell 10 回归）。核心/wire/MCP 零改动；cargo 增量重编仅嵌新 ui/dist，日志里的 ts-rs/serde 解析警告为基线既有噪声，未动。

### 2026-12-19 评审修复轮 Comment（code-review 收口，分支 `afp/01-review-fixes`，基于 57d1796）：

code-review 两轴结论：Standards 轴 0 条硬违规、3 条判断题（e2e 场景地基逐字重复、框弹出断言同型散抄、`resolveApproval` 收单号再反查单据）；Spec 轴无缺失、无越界。评审明说不是问题的三处不修：story 11 无专门 e2e（spec 测试清单未列）、`preview.tsx` 夹具同步、eslint-disable 注释。本轮修复：

- **e2e 地基与断言收拢**（`ui/e2e/approval.spec.ts` 新 describe）：六个场景重复的「waitLive + 建收发页 + 点『收发 1』页签 + 断言选中」五行地基提为 describe 级 `openSecondTab(page)`，逐字复制六份的建页注释归入 helper 注释一处；`approvalBox(page).locator('.approval-text')).toHaveText(...)` 的同型断言收成小型断言函数 `expectApprovalText(page, text)`，场景里的意图各自留在原位。顺带清掉 describe 头注释里与实际相反的「建页自动选中」一句（勘误后的口径以 helper 注释为准）。
- **`resolveApproval` 改收整张审批单**（`ui/src/App.tsx`）：签名改 `resolveApproval(approval, choice)`——三个调用点（允许、拒绝两颗按钮与键盘 effect）手上本来就有 `approval`，删掉 `approvals.find` 按单号反查与 `target !== undefined` 守卫，目标页在不在清单的守卫只剩 `pageOfKey(pages, approval.page) !== null` 一道。键盘 effect 的依赖数组与 eslint-disable 注释不用动（`approval` 本就在依赖里，`pages` 照旧）。
- **「目标页先关掉再批」与 spec 字面场景的差异及理由**：spec 测试清单写「目标页先关掉**再批**的场景断言不切且无异常」，e2e 实现的是勘察注释给出的确定性外显行为——批前经本地接口 `close_page` 关页 → 核心「页面关」落定路先把单据作废落拒（AI 侧收「这条待批的写作废」）→ 框收起、界面不切页、连接健在。「再批」这一步实际发生不了：单据已由核心收走，框里没有可批的东西；外壳侧的陈旧单据守卫只护核心事件未到的竞态窗口（几行代码在，码审兜底）——按既有裁决不为它造抖动 e2e。断言口径「不切且无异常」与 spec 字面要求一致。

验证：`npx tsc -b` 绿；`npx eslint src/` 零告警；`npx vitest run` 328 条全绿；定向 e2e `npx playwright test approval.spec.ts tab-shell.spec.ts` 21 条全绿。
