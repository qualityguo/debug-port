# 5: App 审批框抽 module + serializeSettingsWrite 搬家（走查候选 4）

**Status:** claimed（2026-12-20 开工）→ **resolved（2026-12-20 收口）**

**Spec:** `.scratch/arch-deepening-2/spec.md`（决定 4）

**Blocked by:** 04（互斥集已 registry 化后动工——审批框与免问面板以 registry 成员身份抽走，不用抽两次）

**What to build:** 把 App.tsx 里最热的审批框 cluster 抽成自带 interface 的 module，顺带把住错家的并发原语搬回 shell 层。

- 审批框 module 收拢：`approvals`/`approvalOpen`/`approvalAgain` 状态、`resolveApproval`（整张审批单落定，approval-follow-page/01 口径）、批准后自动切目标页、键盘 effect、**免问白名单面板 UI 接线**（同一审批域：审批单上勾免问→记账→面板展示；分开会造成两 module 抢同一开合状态）。
- 纯件 `approval.ts`/`Exemptions` 已有且已测，不动——抽的是组合层，不是再造。
- module 在 registry 里是一个成员（免问面板不再是 App 特判的第四成员）。
- `serializeSettingsWrite` 从 `shell/sendReceive/logic.ts` ≈:319 搬 `shell/` 顶层（照 `tabSummary.ts` 先例），App.tsx:36 与 `logic.ts` 两处 import 改判；`sendReceive/` 回归「收发页的家」。
- **写序语义一字不动**：settings 跨写者竞态残余是维护者裁决 wontfix（60c8423），本票只抽 seam、搬家原语，不碰 ordering。
- 审批框 vitest（假连接/假时钟）：开合、整单落定三路（人点框/超时/总闸拨挡）、免问勾选记账、自动切页。

## Acceptance

- [x] 审批开合/裁决/免问记账/自动切页 vitest 落位（上列各至少一条）。—— `useApprovals.test.tsx` 12 例：开合 2（新单据自动弹出/「暂不处理」收起后不抢着再开/状态栏 summon；换单据「本次不再询问」回默认不勾）、整单落定三路 4（人点框发 resolve_approval+结果事件收单；核心超时自答 module 没动手照样收单；总闸拨挡连着的结果事件把整单收干净；裁决没送出去的失败路）、键盘 1（Enter 批/Esc 拒/y-n 不认/输入控件不劫持/收起不认）、勾选折算 1（勾上再批 allow-once→allow-class，拒绝不受勾影响，键盘 Enter 同一折算）、自动切页 2（允许/键盘/勾免问三条路都切、拒绝不切；目标页已关不切）、免问面板 2（开 = 互斥集 'exemptions' 位入座与让位 + 开了查一次清单；清除单条带 class/全清不带、清完重查、没清掉提示）。
- [x] grep：App.tsx 内不再有审批框散状态；App 不再 import `shell/sendReceive/logic`。—— `grep -n "approvalOpen\|approvalAgain\|useState<PendingApproval\|seenPending\|seenRequest\|keyToChoice\|resolveApproval" src/App.tsx` 零命中（App 只持 module 把手 `approvalBox` 一份）；`grep -rn "sendReceive/logic" src/App.tsx` 零命中（`serializeSettingsWrite` 改从 `./shell/serializeSettingsWrite`）。
- [x] 写序行为零改动（既有 settings 相关测试原样绿，不新增不改判）。—— `serializeSettingsWrite` 原语与注释原文搬家（logic.ts 只改 import 加一行指路注释）；`logic.test.ts` 的 `createSettingsSaver` 4 例一字未动原样绿（saver 经新家的原语跑同一条队列）。
- [x] 审批域 e2e（approval.spec 等）按减重纪律迁移 wiring 场景并删除；审批观感/键盘焦点留 e2e。—— approval.spec 11→1 场景（删 10，明细见 Comments）；保留场景归并了两条观感断言（原文可读、三颗等宽铺满）并改名注明；其余 spec 盘点：ai-toggle 的框交互是总闸场景的顺路手段（主题是 AI 写开关，不属审批 wiring 断言）照留，intent/terminal/sr 的放行走本地接口 auto-approve 不经界面框，均不动。
- [x] `npx tsc -b`、eslint 干净；vitest 全量绿；e2e 复跑数字随票。—— tsc/eslint 零输出；vitest 42 文件 388 例全绿（基线 41 文件 377 例：module 测试 +1 文件 +12 例，exemptions.test 3→2 例）；approval.spec 在用户 f0c0ae0（默认编码改 HEX）落库后的树上复跑 1 passed。全量 playwright 见 Comments（按用户指示暂缓）。

## Comments

**落点**：`ui/src/shell/useApprovals.ts`（223 行）+ `useApprovals.test.tsx`（373 行）；接线 `App.tsx` 1084→946 行；搬家 `ui/src/shell/serializeSettingsWrite.ts`（24 行），`sendReceive/logic.ts` 404→392 行；整形 `shell/exemptions.ts` 41→30 行；e2e `approval.spec.ts` 347→131 行。

**module 形状**：`useApprovals({connection, pages, selectPage, notify, pops})`（照 useSendCard 先例依赖注入）→ 把手 `{approvals, open, again, setAgain, collapse, summon, resolve, init, followPending, followResolved, exemptions, exemptionsOpen, toggleExemptions, clearExemption}`。单据清单仍是纯件 `ApprovalGate`（存核心），实例与 `onChange` 接线归 module；App 经事件路喂（连接 effect 里 `followPending/followResolved`、连上初查 `initApprovals`）。开合的渲染期对齐（新单据自动弹出、换单据勾选回默认）原样搬进 hook；「本次不再询问」的折算（allow-once→allow-class）收进 `resolve` 一处——原 JSX 与键盘 effect 各折一次的同式折算，三条批准路条条一致；JSX 照「只抽 hook、不统一 JSX」纪律留在 App（框体、待批唤回、白名单入口，按钮改传裸 choice）。

**与 registry 的衔接**：免问面板就是互斥集的 `'exemptions'` 位（票 04 已立的成员，本票收编）——module 经把手 `pops.isOpen/open/close` 开收查这一位，App 不再特判（原先状态栏按钮 onClick 里的互斥舞步、`exemptionsOpen` 本地量、面板开着查一次的 effect 全部退役进 module）；`useApprovals.test` 连着真的 `usePopRegistry` 渲染，钉了「开面板入座/开别的成员面板让位」的衔接。审批框本体是模态确认框，不在互斥集里（`usePopRegistry` 头注释两处「票 05 进集」的预告改成实况）；epoch 口径照票 04 留档（每开一枚加一、无人消费）。

**App 侧退役清单**：`approvals`/`approvalOpen`/`approvalAgain`/`exemptions` 四份 useState、`seenPending`/`seenRequest` 两条渲染期对齐、`ApprovalGate`/`Exemptions` 两份 useMemo 实例、`resolveApproval`、`refreshExemptions`、`clearExemptions`、键盘 effect、免问面板查询 effect、`exemptionsOpen` 本地量（现由 module 返回）、`keyToChoice`/`ApprovalChoice`/`Exemptions*` import。新增 `getConnection`（`useCallback(() => connectionRef.current, [])`，module 的连接注入）；事件路的三个稳定入口解构出来进 effect 依赖（整个把手随渲染重建，不能挂 deps——连接要跟着重开）。

**Exemptions 模型整形**（票 04 Comments 留的活）：快照的 `open` 位与 `toggle()` 退役（开合真相归 registry，无人再调），`ExemptionsSnapshot` 只剩 `classes`；测试随整形改写（toggle 例删、set 例保留喊声断言）——行为无改判，退役的路径本就无人走。

**serializeSettingsWrite 搬家对照**：`shell/sendReceive/logic.ts` ≈:287-303（跨写者队列原语 + 大注释）→ `shell/serializeSettingsWrite.ts`（照 tabSummary.ts 先例的 shell 顶层纯逻辑模块），原语与注释**原文搬家零改动**；`logic.ts` 的 `createSettingsSaver` 改 `import { serializeSettingsWrite } from '../serializeSettingsWrite'` 并留一行指路注释（saver/SettingsSlice/SettingsSaver 仍是收发页的家）；App 的 import 改判 `./shell/serializeSettingsWrite`。写序语义零改动：模块级 `settingsWriteTail` 队列逐字未动，saver 4 例回归钉原样绿。

**e2e 删改明细**（spec 决定 6，迁移即删除）：
- 删 10 场景：describe「审批框」2（弹框→批准→命令落板→框收起；勾「本次不再询问」登记后同类不再弹框）、describe「豁免白名单的独立入口」1（无待批时查看与清理）、describe「批准后自动切到目标页」7（点允许切回/键盘 Enter/勾免问切回/拒绝不切/暂不处理+唤回再批/目标页先关掉不切页/本来就在目标页选中不动）。
- 留 1 场景并改名注明：「拒绝后 AI 侧收指路文案、框收起；原文可读、三颗等宽铺满（……迁 vitest useApprovals.test 即删，观感断言归并至此）」——框弹出、原文展示、裁决发送、结果事件收起这条主链路仍有真核心压着。
- 迁走的 wiring 在 `useApprovals.test` 各有着落；迁走后 e2e 不再压的核心侧判定有 approval_gate.rs 单测钉着：同类豁免 allow-class 记账后静默放行、fire_due 超时落拒、总闸关压过在途单、页面关作废落拒（PAGE_CLOSED_GUIDANCE 断言）。

**偏离/盘点**：
- 全量 playwright 暂缓（用户指示）：用户中途 commit f0c0ae0 把收发页默认编码改 HEX，e2e 里一批 ASCII 假设场景属票外代价，由主线随后收口；本票只复跑动过的 approval.spec（f0c0ae0 后 1 passed）。收口前（f0c0ae0 落库前的树上）曾复跑全量一次 116 passed，与「基线 126 − 删除的 10 场景」对上，数字留档备查。
- 票面的「假时钟」没用上：module 里没有定时器（超时/总闸的落定都在核心，界面只认 approval_resolved 事件），测试头注释注明；整单落定三路以「界面只认结果事件，谁答的都一样」的口径各钉一条。
- 测试先红后绿走了三轮修测试（非修实现）：act 同拍批处理会复现不了生产顺序（事件落地渲染一拍后人才勾选/按键），拆开 act 对齐真实时序；`panel.onChange` 接线按整形后的快照形状改（`snapshot.classes` 而非整个快照）。
- `ai-toggle.spec` 的 `.approval-allow-once` 点击是总闸场景的顺路手段，主题不是审批 wiring，照留不动。
