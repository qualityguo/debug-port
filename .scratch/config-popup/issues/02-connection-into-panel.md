# 票 02：连接栏进面板、两页面左栏退役、页签连接摘要

Type: task
Status: resolved
Blocked by: 01

## 内容

- **连接段迁进面板**：收发页 = 类型下拉 + 串口六行/TCP Client/TCP Server/UDP 行式表单 + 状态药丸 + 主按钮；终端页 = 模式下拉 + 串口六行/SSH 四行 + 药丸 + 主按钮。行式与字段照 sr-side-groups/02、03 的定稿；串口控件两页共用同一套常量与置灰判定，不在面板里写第二份串口表单。已连接折叠成摘要（类型 · 目标 + 药丸 + 「修改（先断开）」），路径与现摘要同源。
- **左栏退役**：收发页 `.sr-side` 三组、终端页 `.term-side` 连接组从页面移除，正文占满整行。本票落地时接收/发送设置可暂以面板段落承载（过渡态，票面明确允许），票 03/05 再打散到卡头行；最终状态以 spec 为准。`.sr-conn` 的最小高度锁（`--sr-conn-min-h`）随左栏删除，面板高度随内容。
- **页签连接摘要**：连接后页签文本 = 「类型 · 目标」（等宽字体、超长省略号 + title 全文），未连接维持现有页名；摘要文本折算抽纯逻辑（类型 + 目标 → 文案）供单测。摘要数据取核心既有连接状态，本地接口零改动。
- **宽度自适应**：xterm/日志区随容器变宽走既有 resize 通路（term-hidden-resize 先例），无新机制。
- **通路零改动**：连接参数、连接/断开、设置快照全部原样，控件只换位置；置灰判定照 `usabilityOf` 原样套用。

## 验收

- e2e：面板里串口连接收发页收到帧日志 / 终端有回显；连接后面板折叠摘要、页签变「类型 · 目标」；「修改（先断开）」换目标后页签摘要跟着变；两页面正文无左栏、占满整行。
- 既有 sr/terminal e2e 位置类断言更新；面板连接段的首帧渲染断言（renderToString 先例）与摘要折算纯逻辑单测落地。
- 人工观察项：深浅主题下面板连接段观感；矮窗面板内部滚动；连接/断开/切类型时面板不跳动。

## Comments

- **实现记录（config-popup-ticket-02 落地，三提交：4852a4d / 27c2d59 / fbf3c06）**
  - 改动文件：
    - 外壳：`ui/src/shell/configPanel.tsx`（票 01 占位退役；面板只画三个内容槽 conn/receive/send，`SlotBinder`/`PanelSlots` 经回调 ref 交外壳转当前页）、`ui/src/App.tsx`（panelSlots 状态 + 三份 useCallback 钉稳的绑定；槽位只传当前页，两页段落不叠一槽；页签摘要渲染）、`ui/src/App.css`（`.sr-side`/`.term-side` 外框与 `--sr-conn-min-h` 锁删除；`.config-opt-slot` 组间细线 + 槽 `:empty` 藏空壳；`.tab-title-conn` 等宽档；聚焦环与密码框选择器随段落迁面板）
    - 页面：`ui/src/shell/sendReceive/SendReceivePage.tsx`、`ui/src/shell/TerminalPage.tsx`（左栏 aside 整体退役、正文占满整行；连接段与接收/发送设置段经 `createPortal` 挂面板槽；摘要折算收口 `tabSummaryText`；`CONN_TYPE_TEXT` 收口 `connTypeLabel`）
    - 新增：`ui/src/shell/tabSummary.ts`（类型+目标→「类型 · 目标」，页签与连接段摘要同源）+ `tabSummary.test.ts`
    - 测试：`configPanel.test.ts`（翻转：槽次序/终端页单槽/无页面）、`SendReceivePage.test.ts`（无 aside、三段文档序、client-bar/udp 定位改段）、`TerminalPage.test.ts`（补左栏退役断言）、`themeCss.test.ts`（锁高与侧栏规则删除、面板槽细线与 `:empty`）；e2e：`harness.ts`（`openPanel` 幂等 + `connectSerial` 面板化、连上后 Esc 收起）与 `config-popup`（占位断言翻转 + 三个新场景：面板里串口连接收帧日志且页签变摘要含等宽类与 title 全文、「修改（先断开）」换目标页签跟着换、终端页经面板断开重连）、`sr`/`terminal`/`record`/`shell`/`tab-shell`/`reorder-ownership` 位置类定位更新
    - dev-only：`preview.tsx` 同步（面板槽样例、正文无左栏、页签摘要形态）
  - 测试结果：`npx tsc -b` 干净；eslint 干净；`npx vitest run` 30 文件 248 例全绿（含 themeCss）；全量 playwright **93 passed**（3.2m，workers=1）。环境实录：工作树先 `npm ci`；`ui-build` 后按 justfile 次序 `touch build.rs` + `cargo build` + `build-fake-board`（共享 target 无陈旧产物问题，未遇到旧产物）。
  - 偏离与取舍：
    1. **连接段状态留在页面组件、段落经 portal 进面板**——落实「控件只换位置、通路零改动」：`connType`/`udpRemote`/`udpHistory` 被页面体（发送卡头的客户端栏、UDP 远程主机栏）与连接段共用，状态若搬进面板就得拆共享或壳层另立一份。React 19 服务端渲染不支持 portal（报错原话「Render them conditionally」），故 `panelSlots` 三态：缺省=renderToString 单测位内直渲染（同一段 JSX）、null=非当前页不渲染、对象=portal 进槽。槽位 DOM 由 ConfigPanel 的回调 ref 交外壳再传页面；绑定 useCallback 钉稳，避免 React 对换身份回调 ref 的 null→重调导致段落闪卸。
    2. **接收/发送设置段暂以面板段落承载**（票面允许的过渡态，直迁不改组内结构），面板因此比预览基准 v3（只有连接段）高——票 03/05 打散后回归。
    3. **e2e 交互语义澄清（给票 03+ 的同事）**：面板是浮层，点页面体（发送、对话框、客户端断开）会按票 01 外点语义把它收起——测试节奏为「动面板→收起→动页面体→要面板再 `openPanel` 重开」；开着的高面板（过渡态含收发设置段）还会盖住页面右上控件，「记录」/勾选框必须先收面板再点。`connectSerial` 连上后 Esc 收起面板（`addPage` 建完即用的同款精神：连接后要看的是数据）；如人工核对觉得突兀可在后续票调整。
    4. **页签摘要后，连接中的页签按位认**：页名不再是定位符——reorder-ownership 用 `tabAt`（次序已知）+ `expectTabTexts`（title 属性全文，摘要=「类型 · 目标」、断开=页名）；`waitTabsSettled` 的比对用独立观察版摘要折算（字面量表，不引实现），tab-shell 的终端 3 按选中态（tab-current）认。
    5. **config-popup 终端回显场景的回声断言放在断开前的第一会话**：假板子的输出通道只接第一条 SSH 会话（harness 注记），断开重连后第二会话无回声可断言——场景改为「先证回显、再经面板断开重连、重连后断言摘要与页签」。
  - 人工观察项（待人工核对）：深浅主题下面板连接段观感（过渡态含收发设置段，面板较高）；矮窗面板内部滚动（票 01 的 max-height/overflow 通路不变）；连接/断开/切类型时面板高度随内容变化不再锁高（票面原文），确认观感可接受。

### 合并落点

- 合并提交：`6ee7818`（integration 分支 `config-popup`，`--no-ff` 合并 config-popup-ticket-02 eb2d7d8，无冲突）
- 票分支顶端：`eb2d7d8`（领先 6 提交：dad1b11 认领 + 4852a4d / 27c2d59 / fbf3c06 / 30d2d76 / eb2d7d8）
- 合并后复验（integration 工作树）：`npx tsc -b` 干净；eslint 干净；`npx vitest run` 30 文件 248 例全绿——与实现者报告一致。
- e2e：引用实现者记录——全量 playwright **93 passed**（3.2m，workers=1）；合并未重跑 e2e。
- 给票 03+ 的 e2e 交互语义提醒（转述实现记录）：
  - 面板是浮层：点页面体（发送、对话框、客户端断开）按票 01 外点语义收起面板，测试节奏为「动面板→收起→动页面体→要面板再 `openPanel` 重开」；开着的高面板（过渡态含收发设置段）会盖住页面右上控件，「记录」/勾选框必须先收面板再点。
  - `connectSerial` 连上后用 Esc 收起面板（`addPage` 建完即用的同款精神：连接后要看的是数据）；如人工核对觉得突兀可在后续票调整。
