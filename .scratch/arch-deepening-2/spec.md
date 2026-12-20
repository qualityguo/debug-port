# Spec: 架构加深二轮——页面 hook ×3、弹层互斥 registry、审批框、连接清算（走查候选 1–6）

Status: ready-for-agent（票 01–06 已拆，见 `issues/`）

日期：2026-12-20。来自架构走查（走查报告 HTML 存 `/tmp/opencode/architecture-review-20261220-125921.html`，临时文件不随库）。走查对照过 ADR 0001–0007 与 GLOSSARY，无冲突。上一轮 `.scratch/arch-deepening/`（2026-12-09）C1–C6 已全部 resolved，本轮候选全部来自其后新长的摩擦；grilling 两轮共 13 项裁决（2026-12-20，逐条确认）。

## 问题

1. **SendReceivePage 六 cluster 共居一文件**（走查候选 1）：2203 行、约 50 个 useState、16 个 useEffect，六个 cluster（连接表单+两步重连、收层日志视图、保存面板、发送窗口、弹层互斥、AI 意图行）之间无 seam。纯函数（`logFeed`/`logic`/`reconnectQueue`）已抽走、组合留组件——deletion test 判定缺的不是纯函数，是 cluster 的 hook。wiring 只由 `sr.spec`（1556 行，workers=1）pin，最近的 effect-dep 缺陷（02f5484）与两轮用户报（d4388c9、95ae469）全落此处。
2. **保存面板 + 意图行两页双写**（走查候选 2）：上一轮 C3 盘点之后新长的同形——`TerminalPage` ≈:723-732/:173-177 与 `SendReceivePage` ≈:252-272/:1032/:381-395 各持一份保存面板状态机（五 atoms + 外点收层 + select_path/record/save_snapshot/FileDialog 胶水）和意图行；a888d10（收发页）与 47f3f42/1519fa8（终端页）是最近两轮各改各的同形代码。第三种页面种类来了就是第三遍。
3. **弹层互斥集两台状态机一条单向口信**（走查候选 3）：App 拥有 `'add'|'conn'` 互斥机（`openPop` + `popupEpoch` + 免问面板），收发页另有 `'more'|'autosend'`（:311）；两台之间只有 `onPagePopup` 单向口信（App.tsx ≈:316），让位守卫散在 App 七处 effect（≈:283、:294-316、:435-441、:685、:938）。规则无 module、无单测，只靠 `config-popup.spec`（1051 行）pin。
4. **App.tsx 群 cluster 零单测 + 并发原语住错家**（走查候选 4）：1116 行无任何 unit test；审批框 cluster（`resolveApproval` + 审批后自动切页 + 键盘 + 免问面板）是最热段却无测试穿其 interface（approval-follow-page 上一轮只靠 e2e 验收）；shell 级并发原语 `serializeSettingsWrite` 住 `shell/sendReceive/logic.ts` ≈:319，App.tsx:36 跨目录 import——locality 放错位置。
5. **core.rs 连接清算无 seam**（走查候选 5）：`impl Core` ≈:412–1900（约 55 个方法）里 `gate: ApprovalGate`（ADR-0007）与 `page_ref`（上轮 C1）两道内部 seam 已立且好用，连接清算——`pending_connects` 挂单（≈:1081-1165）、`parked_recvs`/`settle_parked_recvs[_as_gone]`（≈:460-487）、扣回答补答——仍散在 `connect`/`handle_message`/`settle_page_events` 各点，正是 ADR-0007 之前审批门的形状。
6. **reconnect 政策无主**（走查候选 6）：`connection.ts` 本身是全库少见的深 module（5 方法 + 4 回调背后藏握手/预开队列/早帧回放/请求配对/帧过滤），但断线后的政策三种形状分居三家：App 断线＝壳死公告（:52）、收发页 `reconnectWithForm` + `reconnectQueue` 两步、终端页自带 `reconnectWithForm`（≈:680）。**本轮裁为有意不做**（见下）。

## 决定

1. **走查候选 2 打头：共享 `useSavePanel` hook（票 01）**。收拢两页保存面板的状态机与胶水（savePop/livePath/saveDialog/fileDialog + 收发页 liveKind/liveSplit；useOutsideDismiss + select_path/record/save_snapshot/listDir/FileDialog 接线），差异参数化；意图行双写随票盘点——同形则一并收进共享件，貌合神离则留页面并记录理由。**只抽 hook、不统一 JSX**：面板观感是 a888d10/1519fa8 两轮用户报分别打磨的成果，分化有意；若盘点发现 JSX 也逐字同形，升共享组件另立票。动工前照上一轮 C3 纪律先盘「哪些行逐字相同」，清单进票评。
2. **走查候选 1 拆两票：`useLogView`（票 02）、`useSendCard`（票 03）**。纪律四条：
   - **本地接口一字不动**：显示/发送选项绝大多数归核心（`hex/log_mode/wrap/paused/rx_tx_split/rx_charset/send_*/autosend/...` 全走 `update_options`，ADR-0002 既定），开关照旧；hook 只收拢外壳侧组合（日志行组装、暂停/锁定、滚动钉底、收发分栏、接收区高度拖动；打字同步、发送编排、echo 同步、循环发送、文件数据源胶水），`updateOptions`/`call` 依赖注入——接受依赖，不创造依赖。
   - 收发页**不再**为保存面板造本地 hook（归票 01）。
   - 页面侧 `openPop`（`'more'|'autosend'`）保持原样（归票 04）——registry 没立起来之前不预接半个 seam。
   - 新 hook 各带 vitest（走 `srFakeConnection`，照 `usePageShell.test` 先例）。
3. **弹层互斥集立 registry（票 04）**。形状裁为 **`usePopRegistry()` hook**（照 `usePageShell` 先例：状态 + 让位规则 + epoch 记账一体收进 hook，测试走 hook 渲染、无需 DOM），不裁纯规则函数方案（守卫散点收不走）。成员四种：加号菜单、连接弹层、页面弹层、免问面板；App 经 props 下发 handle（`open/close/isOpen`），`onPagePopup` 口信退役。几何归 `popPosition`、外点收层归 `useOutsideDismiss`、CSS 锚定，全不动。
4. **审批框抽 module（票 05）**。含免问白名单面板 UI 接线（同一审批域、同一互斥，registry 里一个成员）；`resolveApproval` 整张审批单、审批后自动切页、键盘 effect 归 module；纯件 `approval.ts`/`Exemptions` 已有且已测不动，抽的是组合层。顺带把 `serializeSettingsWrite` 搬 `shell/` 顶层（照 `tabSummary.ts` 先例），App 与 `logic.ts` 两处 import 改判。**写序语义一字不动**：settings 跨写者竞态残余是维护者裁决 wontfix（60c8423），本票只抽 seam 不碰 ordering。
5. **连接清算抽内部 module（票 06，与 UI 线并行）**。照抄 ADR-0007 三条款：**不摸回答通道**（`PendingConnect` 存数据不存 oneshot sender，清算返回效果枚举，core 拿效果去落板/广播/答）、**不摸钟**（方法带 `now: Instant`）、**清算链整条进门**（挂单/扣回答补答/parked recvs 的 gone 清场全归 settler，`connect`/`handle_message`/`settle_page_events` 只递事实）。暂名 ConnectSettler，文件名动工时定；效果枚举形状是票内实现细节，不进 spec。
6. **e2e 减重纪律（票 01–05 统一验收条款）**。抽 hook/module 时，对应 wiring 行为的场景迁 vitest（`srFakeConnection` 或 hook 渲染）并**从 e2e 删除**；几何、观感、焦点类留 e2e。不写进验收的话「迁移」会退化成「复制」。

## 有意不做（本轮裁决，后续走查不再重提）

- **C6：reconnect 政策三分居合法，不写码**。App 断线＝壳死是有意语义；收发页两步重连与终端页五参数生效是两种页面种类的真实差异，强统一只会造出 interface 和 implementation 一样复杂的浅 module；ADR-0002 也提醒每读者各自持有连接、不 pooling。将来若第三份同形出现（照保存面板先例），按同形盘点纪律处理。
- **settings 跨写者竞态残余**：维护者裁决 wontfix（60c8423），票 05 只抽 seam、搬家原语，不动写序语义。
- **上一轮已裁事项不重提**：page_ref、usePageShell/usePageFollow/useEchoHighlight、call_with_rebind、key 必传帧、广播先于回答（arch-deepening 全 resolved）；审批门深化（ADR-0007 既成）；状态归核心（ADR-0002 既定）。
- **不新增 GLOSSARY 词条**：本轮深化产物的名字（useSavePanel/useLogView/useSendCard/pop registry/ConnectSettler）都是实现层名字，不是领域概念；动工中若有概念升格为领域词，再照流程补词。

## 顺序

票 01 → 票 02/03（互不依赖、先后皆可）→ 票 04 → 票 05（同文件串行：04 先把互斥集 registry 化，05 以「互斥已是 registry 调用」为起点）；票 06 与 UI 线全程并行、无顺序约束。
