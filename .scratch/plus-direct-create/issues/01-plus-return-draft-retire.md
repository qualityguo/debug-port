# 01: 页签行恢复「+」直建，草稿面板退役

**Type:** feature
**Status:** ready-for-agent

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

- 翻转 panel-create-draft/01「点选不再直接冒页签」的裁定，缘由与决定见本 feature spec 的 Problem Statement；`panel-create-draft/spec.md` Comments 的对向记录已随本 feature 立项补上。
