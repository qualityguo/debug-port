# 02: 已存在页面的连接管理入口（断开/改配置的菜单按钮）

**Type:** feature
**Status:** needs-triage

Spec: `.scratch/panel-create-draft/spec.md`（职责分离的另一半）

## 背景票 panel-create-draft/01 立的分离

「页面设置」面板只管「新建页面 + 建立连接」一件事（双页种类 TAB + 草稿）。**已存在页面的断开/改配置是另一种逻辑**，报告人裁定不混进建页面板，后续加一个新的菜单按钮承接——就是本票。

## 要点（triage 时再裁，以下是候选形态）

- 新菜单按钮（文案待裁：候选「连接管理」；顺带裁「页面设置」入口要不要随职责改名）。
- 选中某页 → 入口呈现该页的连接段：已连接时给「断开」与「改配置」（改配置 = 断开后再编辑的既有语义，票 01 第三轮撤掉的「修改（先断开）」describe 的场景在票落地时回植）。
- 底座已在（票 01 休眠保留，勿重写）：两页面的连接段组件（`SendReceivePage`/`TerminalPage` 内置段）与 `mountInPanel`/`PanelSlots` 挂点、`configPanel.tsx` 的面板骨架、`.config-conn-empty` 中性提示样式。
- 可用性矩阵、连接三态折算、页签摘要语义照 config-popup/02 既有结论；e2e 场景回植位置：sr.spec（连接三态、高度不变量的页面承载段）、config-popup.spec（串口连接段）、terminal.spec（SSH 记忆/认证失败/远端断开的页面承载段）、reorder-ownership.spec（面板里的连接状态断言）。
- 核心预期零改动：断开 = 既有 `connect { open: false }`，改配置 = 既有 connect 换型语义。

## Non-Goals（继承票 01 的裁决）

- 不动建页草稿流（票 01 已定）；不做批量连接管理；不做页面级「删除/重命名」等无关操作。
