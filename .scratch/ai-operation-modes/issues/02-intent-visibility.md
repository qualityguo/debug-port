# 2: 意图申报——send 可选 intent 字段 + 外壳一行活动状态

**Status:** resolved（aiom/02-intent-visibility 分支，待并）

**Spec:** `.scratch/ai-operation-modes/spec.md`

**Blocked by:** None

着色解决了「看见 AI 打的字」，但人不知道「这一串整体在干什么」；审批框上人也需要一个「我在批准什么」的解释。给 AI 加轻量意图申报，无模式、无状态机：

- **MCP 侧**：`send` 加可选 `intent` 字段，工具说明立软规矩「开始新动作前申报意图」；缺省只返回非致命提示（源头拆分 hint 同一模式，不拒绝不改写）。`send_and_wait` 同样支持。
- **wire 增量**：`ai_input` 事件加可选 `intent` 字段（`{"event":"ai_input","page":1,"text":"ls","intent":"确认目录结构"}`），自由文本、核心只透传不解析；走既有广播路，时序不变（事件先于回答）。
- **外壳呈现**：终端页顶部一行「🤖 正在做：<意图>」，下一条意图到来时替换，无意图时不显示不留空行；点开（或悬停）展开近期带意图标记的命令历史。未申报意图的命令照常进终端（着色等行为不变），只是不更新状态行。
- **喂给审批框**（票 01 的输入）：审批框显示 AI 申报的意图，把盲批变知情批。票 01 实机联调依赖本票先合，开发本身无阻塞。
- **边界（立此存照）**：不做侧栏/时间线/进度——ai-input-visibility「有意不做：常驻 AI 操作条」的否决理由仍有效，一行状态 + 按需展开是本轮拍板的边界。
- `just gen-types` 重新生成 `ui/src/generated/CoreEvent.ts`。

## Acceptance

- [x] 带 intent 的 send：外壳状态行显示该意图；下一条 intent 到来时替换；审批框（票 01）上可见。
- [x] 缺 intent 的 send：非致命提示，命令照常落板着色，状态行保持上一条。
- [x] `send_and_wait` 同样广播 intent；既有无 intent 调用的对拍口径不变。
- [x] vitest（聚合纯函数）+ e2e（状态行更新/替换/不显示）全绿。
- [x] `cargo test --workspace` 全绿。

## Comments

2026-12-10 实现（aiom/02-intent-visibility，基线 main c8751b7）：

- **wire 增量**：`SendParams` 加可选 `intent`（`skip_serializing_if`，缺省的请求与旧形状一致）；`ai_input` 事件加可选 `intent`（同上，无意图的事件不带该字段）。`just gen-types` 重新生成了 `ui/src/generated/CoreEvent.ts`、`SendParams.ts`（`intent?: string`）。
- **核心**：`PageSession::pending_ai_input` 改为 `PendingAiInput { text, intent }`，`note_ai_input` 透传意图；`broadcast_ai_input` 带意图广播。核心只透传，不解析不改写。hex 发送没有原文，照旧不广播（意图也无处附着）。
- **MCP**：`send`/`send_and_wait` 参数加可选 `intent`，原样进核心的 `send`。缺 `intent` 的 `send` 返回值附非致命 hint（`SEND_INTENT_HINT`），与拆分 hint 同一模式、同在 `hint` 字段，两条都中时用「；」合成一条。`send_and_wait` 不重复给意图 hint（既有无 intent 调用的返回形状不变，见票面第 3 条验收）。工具说明立了「开始新动作前申报 intent」的软规矩。
- **外壳**：`ui/src/shell/intentStatus.ts` 纯聚合（当前意图、近期带意图命令历史，容量 20，空白意图按没申报算），vitest 5 条用例；`TerminalPage` 顶部一行 `🤖 正在做：<意图>`（无意图不渲染不留空行，下一条替换），点开展开近期历史；样式挂 `--ai-echo` 同档色。
- **票 01 的输入**：`ai_input` 事件现在带 `intent`，审批框实机联调可直接消费；01 未并集成分支，本票没动它的接缝，也无阻塞。
- **验证**：`cargo test --workspace` 46 个目标全绿（新增 `dbg-app/tests/ai_intent.rs` 2 条：带/缺 intent 的广播；`dbg-mcp/tests/tools.rs` 新增 3 条 + 更新 1 条 hint 口径；`wait.rs` 的 send_and_wait 广播测试带上意图断言）。vitest 189 条全绿；tsc、eslint 通过（SendReceivePage 的 2 个 lint error 为基线既有，与本票无关）。e2e 新增 `ui/e2e/intent.spec.ts`（显示/替换/保持/点开历史/无意图不显示），全套 playwright 67 条通过。
- **e2e 踩坑立此存照**：初版用例偶发红，根因是 `ai_input` 事件会跑在**终端页自己的 ws 连接加入之前**（App 按秒轮询清单后页面才认领建连，高负载下 send 撞进这个窗口）——事件本身没丢，是没人接。修法照 terminal.spec 的 waitLive 先例：先等 xterm 看到假板子的「报时」（页面级连接确实通了）再发 send；`aiCall` 的瞬时握手失败也改成返回 not-ok 交给 poll 重试。核心与 UI 侧无改动。
