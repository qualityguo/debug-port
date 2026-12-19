# 02: 正典文档同步与人工核对清单

**Type:** task
**Status:** resolved

Spec: `.scratch/plus-direct-create/spec.md`

随票 01 之后做（文档描述以落地形态为准）。

- [ ] `docs/功能设计.md`：L41（「新建走页签栏右端的『＋ 新建连接』弹层……」）与 L71（外壳结构段「右端一枚『＋ 新建连接』……草稿流」）改写为「+」直建 + 两项菜单 + 首连走 ⋯ 的形态；「一次只开一个」互斥集合的枚举同步。
- [ ] `人工核对清单.md`：登记「plus-direct-create」小节（照 config-popup/06 先例）——「+」菜单观感（两项文案、焦点态、Esc/外点收起）、建页后空页签的 ⋯ 首连动线、空壳指引文案、弹层互斥（+ 菜单开时点 ⋯ 让位）。
- [ ] `GLOSSARY.md`：核实无「草稿」「新建连接」条目残留（立项时 grep 无命中，落地后复查一遍）。
- [ ] `README.md`：如有「＋ 新建连接」措辞一并跟上。
- [ ] `panel-create-draft/spec.md` Comments 的对向翻转记录已随立项补上（见下）；本票核实票 01（draft-create）票面的裁定描述无需再改——历史票不改写，翻转以本 feature 的记录为准。
- [ ] 全量复验：tsc / eslint / vitest / playwright 干净（文档票不改码，跑基线确认无牵连）。

## Comments

- 立项时（2026-12-19）已在 `panel-create-draft/spec.md` Comments 追加对向记录：建页回归直建的裁定 + 指向本 feature spec 的链接。

- **实现记录（2026-12-19，plus-direct-create-ticket-02，文档批 tip 8a85128）**：一笔落地——①`docs/功能设计.md` L41/L71 建页描述改写为落地形态（「+」两项种类菜单点选直建：自动选中、菜单收起、页面未连接，首连走该页页签「⋯」，完整性拦截归页面表单校验；薄菜单栏退役与「＋ 新建连接」草稿面板退役分注两票；措辞对照当前 App.tsx/tabbar.tsx 核实——菜单 `role=menu` 锚加号正下方、加号上 Down/Up 直落菜单、菜单开着切页签不收，均照 e2e 现状）；②`docs/人工核对清单.md` 新开 `## plus-direct-create` 段（票面清单四项展开为五条观感，机器已钉清单指向 config-popup/tab-shell 两个 e2e 与 tabbar/themeCss 单测）；③三项核实零改动：GLOSSARY.md 复查无「草稿/新建连接」条目、README.md 无「＋ 新建连接」措辞（既有「加号新建」即落地形态）、`panel-create-draft/spec.md` Comments 对向翻转记录在案（票 01 票面裁定描述属历史票不改写）。取舍一项留档：清单里涉「＋ 新建连接」面板的七条旧观感项票面未点名，但「文档描述以落地形态为准」——照 panel-create-draft/02 留下的【已退役，日期 票】先例标注改道（全貌指针改指新段、矮窗滚动/面板锚定退役、两张皮/弹层挂点/描边小钮半退役、`.tab-new*` 断链落点改 `.tab-add*`），config-popup/panel-create-draft 两段的机器已钉枚举随 e2e 现状改判两处。验收（文档票不改码跑基线）：`npx tsc -b`/`eslint` 干净；vitest 35 文件 316 例全绿、playwright 全量 117 passed，与票 01 关票数字持平。人工观察项无新增——观察面已随新段登记（菜单观感/焦点底/首连动线/空壳指引/互斥手感五条），待维护者按清单过。

- **关票 + 合并落点（2026-12-19，协调者）**：merge commit `b46e7e9`（integration 分支 `plus-direct-create`，`--no-ff` 并入 `plus-direct-create-ticket-02` tip `038126a`，无冲突）；文档批 tip `8a85128`。合并后核对 diff 只含 docs/ 与本票 .scratch 预期文件。偏离两条（清单退役标注扩面、两处照实物纠正粗说法）与五条人工观察项照实现记录全收。
