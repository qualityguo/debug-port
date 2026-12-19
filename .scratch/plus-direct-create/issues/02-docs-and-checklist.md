# 02: 正典文档同步与人工核对清单

**Type:** task
**Status:** ready-for-agent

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
