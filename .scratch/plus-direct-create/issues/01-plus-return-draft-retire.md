# 01: 页签行恢复「+」直建，草稿面板退役

**Type:** feature
**Status:** resolved

Spec: `.scratch/plus-direct-create/spec.md`（背景、翻转缘由、用户故事全在 spec，本票只列落点）

- [ ] 页签行尾部恢复「+」：`tabbar.tsx` 右端入口从「＋ 新建连接」改回「+」按钮（title/aria 照旧版「新建页面」），点开两项菜单「收发页 / 终端页」——菜单标记与键盘行为（Esc/方向键/`role=menu`）从 `cc614cc~1` 的 `ui/src/App.tsx:679-713` 移植；展示归 tabbar（纯展示组件纪律），开关状态归 App（与 `openPop` 同型的互斥位）。
- [ ] 点选建页：`addPage(kind)` 直接 `new_page` → 自动选中 → 菜单收起；页面未连接，首连走 ⋯。MCP `gui_new_page` 路径零改动。
- [ ] 弹层互斥与外点收起换元：`useOutsideDismiss` 选择器 `.config-panel` → `.tab-menu`；「一次只开一个」集合里「＋ 新建连接」面板位换成「+」菜单（App.tsx:965 一带）。
- [ ] 草稿面板退役：删 `draftCreate.tsx`（461 行）、`configPanel.tsx`（109 行）与 `configPanel.test.ts`；App 撤 `draft`/`draftKind`/`confirmDraft`/面板锚定量算（App.tsx:92-98、282-299、370、696-717、865-882）；空壳指引文案改指「+」（App.tsx:898）。
- [ ] CSS：`.tab-add`/`.tab-menu`/`.tab-add-wrap` 样式从 `f291b4b~1` 的 `App.css` 移植回归；`.config-panel`/`.config-create`/`.panel-sep`/`.create-grid` 及草稿样式组退役（`themeCss.test.ts` 面板段断言随改）。
- [ ] 预览页：`preview.tsx` 的 config-panel 样例（L15-31）换成 tab-menu 样例（静态，照 exemptions-popover 惯例）。
- [ ] 单测：`tabbar.test.tsx` 补菜单场景；`popPosition.test.ts` 核实面板锚定钉的归属；其余涉「草稿/新建连接」字样的断言逐一核实迁移。
- [ ] e2e 迁移（随本票保持全绿）：`config-popup.spec` 面板/草稿场景改「+」菜单流；`tab-shell.spec` 草稿四场景改写（菜单建页、Esc 无痕、建页后 ⋯ 首连）；`shell`/`record`/`reorder-ownership`/`sr`/`terminal` 五个 spec 的「＋ 新建连接」引用迁移；`createPage` 夹具已是接口建页，不动。
- [ ] 验收：tsc / eslint 干净；vitest / playwright 全绿，基线数字（322 例 / 115 passed）随增减如实更新。

## Comments

- **实现记录（2026-12-19，plus-direct-create-ticket-01，tip 76fa0cc）**：三笔落地——①页签行「+」回归（tabbar 恢复 tab-add/tab-add-wrap/tab-menu，标记与键盘行为自 `cc614cc~1` 移植；菜单留在加号壳里 CSS 锚定，菜单键 stopPropagation 不串页签栏的方向键换页；加号上 Down/Up 进菜单补齐 story 3 的入口半边）；②外壳接线：openPop 的面板位换「+」菜单位（互斥集不变），addPage 点选即 new_page→选中→收菜单，draft/confirmDraft/shellCall/面板锚定量算全撤，`draftCreate.tsx`/`configPanel.tsx`+单测退役——`mountInPanel`/`PanelSlots`（页面段落 portal 进 ⋯ 弹层的活机制）搬去新户 `shell/panelSlots.tsx`；外点收层选择器 `.config-panel`→`.tab-menu`（页签栏豁免照旧）；空壳指引改指「标签栏的加号」（旧版原文）；③e2e 迁移批：七个 spec 的面板/草稿场景改「+」菜单流与 ⋯ 弹层连接表单（明细见 commit 76fa0cc）。对移植样式的唯一偏离：菜单锚定 `left:0`→`right:0`——加号自票 02 起钉页签栏右端，旧版左对齐会把菜单整体探出视口右缘 69px（当年不溢出是因为旧版加号不钉右端）；themeCss 的样式钉与 e2e 几何断言同步改钉。TDD：tabbar/themeCss/popPosition 三处先红后绿。验收：tsc -b / eslint 干净；vitest 35 文件 316 例（基线 36 文件 322 例：configPanel.test 随组件退役 -6、popPosition 右对齐例 -1、tabbar 菜单例 +1）；playwright 全量 117 passed（基线 115，tab-shell 草稿一场景改写为菜单三场景 +2）。人工观察项：菜单两项的观感与落点（preview.html 有静态样例）、「+」通高 hover 底、故事 4 的两步首连成本是否可接受。

- 翻转 panel-create-draft/01「点选不再直接冒页签」的裁定，缘由与决定见本 feature spec 的 Problem Statement；`panel-create-draft/spec.md` Comments 的对向记录已随本 feature 立项补上。
- **关票 + 合并落点（2026-12-19，协调者）**：merge commit `1e7248d`（integration 分支 `plus-direct-create`，`--no-ff` 并入 `plus-direct-create-ticket-01` tip `76fa0cc`，无冲突）；实现 tip `76fa0cc`。合并后体检：tsc -b 干净、vitest 35 文件 316 例全绿（playwright 沿票分支 117 passed）。偏离四条与人工观察项见上一条实现记录，照单全收。
- **补正实现记录（2026-12-19，评审修复，双轴 finding 4）**：上一条里「外点收层选择器 `.config-panel`→`.tab-menu`（页签栏豁免照旧）」的「照旧」说法不成立，更正——旧版（`cc614cc~1`，`ui/src/App.tsx:236-241`）点外收菜单的豁免只有入口与菜单本体（`closest('.tab-add')` / `closest('.tab-menu')` 之外即收：**点页签即收菜单**）；新版把豁免扩到整条页签栏（弹层内与页签栏上的按下都不算外点），是承「⋯」弹层先例（弹层开着切页签不必反复开关）的实质偏离，不是移植照旧。行为保持不改：菜单开着切页签不收，`config-popup.spec` 的「菜单开着切页签：菜单不关」场景反向钉住此行为。此偏离随本条留档，**待维护者追认**。
