# 01: 面板建页先选连接参数（草稿建页，点选不再直接冒页签）

**Type:** task
**Status:** resolved

Spec: `.scratch/panel-create-draft/spec.md`

## 要点

- 面板两枚按钮去加号，改名「收发页」「终端页」；点选进**新建草稿**，不再直接 `new_page`。
- 草稿表单与两页面连接段同源：串口五参数行与设备下拉抽成共享形态（connFields），收发页/终端页/草稿三处共用，外部行为不变。
- 确认通路：`new_page`（带种类）→ 自动选中 → 既有 `connect`（草稿参数）；建完面板收起；连接失败页签保留、报错提示。
- 返回/Esc/点外丢弃草稿，核心零痕迹；草稿是外壳纯视图态（ADR 0002）。
- e2e：夹具 `createPage` 改走接口建页（不连的页场景的先例）；tab-shell/config-popup 钉「点选就新建」的场景改写为草稿流场景。

## 实现

- `ui/src/shell/draftCreate.tsx`（新）：草稿组件——连接参数表单 + 「返回」 + 「新建并连接」（完整性置灰）；确认把 connect 参数（page/open 之外）交外壳，new_page → 选中 → connect 的顺序归 App。
- `ui/src/shell/connFields.tsx`（新）+ `serialOptions.ts` 增补：`SerialParamRows`（五参数行）与 `DeviceSelect`（设备下拉）从两页面抽出，DOM 逐字段不变（收发页的 e2e 缝原样，终端页五参数行补类名是纯增量）；`deviceOptions` 兜底折算收进 serialOptions。
- `ui/src/shell/configPanel.tsx`：按钮改名去加号；最终形态（第三轮职责分离）= 「新建页面」区两枚常驻种类 TAB + 分隔线 + 草稿区（未选种类时中性提示「在上方选择要新建的页面种类。」）；面板不再接当前页的连接段（`current`/`bindConn` 撤）。
- `ui/src/App.tsx`：`draft` 状态（纯视图态）；`closePanel`/入口开关一并丢弃草稿；`confirmDraft` 排 new_page → 选中 → 收面板 → connect；连接失败不回滚，danger 提示照常。第三轮起 App 不再向面板传页面槽（`panelSlots={null}`），`SlotBinder` 退役；两页面的连接段组件与 `mountInPanel` 挂点保留休眠（票 02 底座）。
- Vitest：`connFields.test.ts`（新）+ `configPanel.test.ts` 更新（按钮文案、草稿形态替下断言）。
- e2e：harness `createPage` → 接口建页；tab-shell 新草稿场景（进草稿不建页/返回/Esc 不留痕/确认建并连）+ 提示场景改走关页提示；config-popup 建页场景改草稿流（tcp-server 绑定做机器无关的可靠连接）、状态点场景 SSH 指拒连端口。

## 偏离记录

1. **草稿恒是配置态，字段不挂 disabled**：spec 说置灰判定沿用矩阵，但矩阵是「连接三态 × 种类」的折算，草稿没有页面就没有三态；落法 = 字段恒可编辑、置灰只落在「新建并连接」（完整性判定：串口要有设备、网络三型端口合法 + TCP Client 要有远程、SSH 主机与端口合法）。spec story 10 的意图（参数不完整点不了）如实兑现。
2. **`deviceOptions` 落在 serialOptions.ts**：纯逻辑归纯逻辑模块，connFields 只留组件（react-refresh 只出组件的纪律，configPanel 先例）。
3. **夹具换接口建页暴露一个焦点依赖**：tab-shell「多开独立状态」里键盘进不了终端——旧流程「建页自动选中」的切换沿顺带触发了终端重聚焦，是夹具白捡的不是外壳承诺；新夹具不换选中，场景照人的动作补「点进终端画面再键入」（产品行为零改动）。
4. **建页场景按页签摘要落定断言**：草稿确认是「建页并连接」一拍，tcp-server 绑定立刻建立，页签名瞬间换成摘要（config-popup/02 的既有语义）——「收发 2」名字在页签上只留一瞬间，改按摘要 + 次序 + 选中断言；「终端 2」的命名断言保留在 tab-shell（SSH 连接较慢，名字可见）。
5. **交互模型纠正（评审复核，2026-12-17 第二轮）**：第一版把草稿做成了整面板替换（按钮消失 + 「返回」当模式开关），报告人纠正：两枚种类按钮是**常驻选择器**，点谁上面都不动（按压态亮选中），只有分隔线之下的连接栏换成草稿；再点一次弹回、点别的页签连接栏跟着那页走（草稿让位，App 在选中变化的沿上清草稿）。「返回」退到草稿表单脚部。spec Comments 已记该模型，e2e/tab-shell 草稿场景钉住。
6. **职责分离纠正（报告人第三轮复核，2026-12-17）**：第二轮的「点页签草稿让位」仍把两种逻辑混在一起（面板既管新建又管已存在页面的连接）。裁定：**面板只管「新建页面 + 建立连接」**，已存在页面的断开/改配置归后续的连接管理菜单按钮（开新票 02，needs-triage）。落法：面板 = 种类 TAB + 草稿 + 中性提示兜底；App 撤 `panelSlots`/`bindConn`/当前页接线，`SlotBinder` 退役；两页面连接段组件与 `mountInPanel` 挂点**休眠保留**作票 02 底座；「页面设置」文案暂不改名（归票 02）。spec Comments 已记，e2e 全面改写：不连的页/已有页面的连接操作一律走本地接口（`connectSerial`/`createPage`/`waitPageState`），「修改（先断开）」describe 撤除（归票 02）。
7. **顺手修出的两个真产品缺口（e2e 改写暴露，均为界面侧修复、核心零改动）**：
   - **草稿建出的收发页表单类型不跟核心**：页面体 `connType` 表单态挂载时从 `page.conn_type` 播种，而草稿确认是「建页并连接」一拍——connect 落地晚于挂载（轮询 500ms），TCP Server/UDP 页的客户端栏/远程主机栏不出现。修复：`SendReceivePage` 补「沿上跟随核心 `conn_type`」的对齐效果（空值不盖默认、setState 挪微任务，lint 规则同款写法）。
   - **全局设置的缓存快照整包写回会顶掉别人的键**：页面侧历史写回（端口/远程主机/UDP 远程/两条间隔）走 saver 的缓存快照读改写，草稿（本票新写者）落盘的端口记忆会被页面下次写回悄悄回滚。修复：这些写回统一改 `saveFresh`（现读现写）——票 23 给 `saveSplitter` 立的同款规则，注释里原话就是「陈旧快照会把别的键顶回去」；草稿的确认写回同改。saver 本体与既有单测不动。

## 验证

- `just quick` 级全绿：cargo fmt/clippy/test（547 单测）、ui typecheck/lint/test（282 单测，面板测试按职责分离重写后计数）。
- Playwright e2e 全量 106 通过（第三轮职责分离改写后：连接段进面板的场景断言搬回页面体/接口清单，「修改（先断开）」describe 撤除归票 02）。

## Comments

- **偏离 6 的后半句兑现（2026-12-18，票 02 落地）**：「页面设置」文案暂不改名（归票 02 一并裁）→ 已裁并落地：改名「＋ 新建连接」、挪到页签栏右端，菜单栏退役；职责分离的另一半（已存在页面的连接归页签「⋯」的弹层）由票 02 落座，两页面连接段组件与 `mountInPanel` / `PanelSlots` 的休眠底座启用。
