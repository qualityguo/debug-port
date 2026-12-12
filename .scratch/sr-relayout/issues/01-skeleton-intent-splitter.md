# 票 01：页面骨架（左连接栏 + 右三段面板）+ AI 意图行 + 分隔条改挂

Type: task
Status: resolved
Blocked by: —

## 内容

按 spec（`.scratch/sr-relayout/spec.md`）把 `ui/src/shell/sendReceive/SendReceivePage.tsx` 的骨架从「顶部连接区两行横排 + 接收/发送两块」换成：

- 左 `aside` 连接栏（200px，卡片式描边，观感对齐终端页侧栏）；本票只搭骨架，连接表单的竖排细化由票 02 做，本票把现有连接控件原样搬进栏内即可。
- 右面板纵向：AI 意图行 →「数据日志」卡片 → 分隔条 →「数据发送」卡片。三段不带边框线，靠底色与间距分层。
- 分隔条沿用票 23 的拖动与全局记忆（`window/splitter`），拖的对象从「接收区」变成「数据日志卡片」，语义不变；4px 窄缝 hover 显形。
- AI 意图行复用终端页机制与类名（`ai-intent`/`ai-intent-line`、意图历史浮层绝对定位盖在面板上）；行右端带「记录」勾选框（照 ui-polish3/01 的终端页语义）。无意图时不画意图按钮、「记录」常驻。
- 配色一律走主题变量（`themeCss.test.ts` 必须全绿）。
- 全部既有意图通路（`connect`/`update_options`/`send`/`record`/`select_path`/`clear_counters`/`disconnect_client`）原样保留；`usabilityOf` 置灰规则套到新位置。

## 验收

- 新骨架渲染且连接控件可用；意图行/记录/浮层工作。
- `SendReceivePage.test.ts` 与 `usePageShell` 既有用例过；`themeCss.test.ts` 全绿。
- 相关 e2e（splitter.spec、record.spec、intent.spec 中收发页相关）改到新结构上原语义通过。

## Comments

- c8067b3（分支 ticket-01）：骨架落地——左 `aside` 连接栏（`.sr-side` 200px 卡片描边，连接控件原样搬入）+ 右 `.sr-panes` 三段（意图行 → 数据日志卡 → 分隔条 → 数据发送卡，无边框线靠底色分层）；AI 意图行复用 IntentStatus/ai-intent 类与 ai_input 分流，「记录」挂行右端（`opt-record` 类保留，接收选项行撤除）；分隔条收 4px 窄缝 hover 显形、拖的对象换成数据日志卡，`window/splitter` 语义不变；splitter.spec 对齐算式补了卡片衬垫。vitest 216 全绿（含 themeCss），e2e splitter/record/sr 全过（record 一例偶发重跑即过）；intent.spec 终端页专用，未动。合并由 merger 负责。
