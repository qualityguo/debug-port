# 2: 意图申报——send 可选 intent 字段 + 外壳一行活动状态

**Status:** ready-for-agent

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

- [ ] 带 intent 的 send：外壳状态行显示该意图；下一条 intent 到来时替换；审批框（票 01）上可见。
- [ ] 缺 intent 的 send：非致命提示，命令照常落板着色，状态行保持上一条。
- [ ] `send_and_wait` 同样广播 intent；既有无 intent 调用的对拍口径不变。
- [ ] vitest（聚合纯函数）+ e2e（状态行更新/替换/不显示）全绿。
- [ ] `cargo test --workspace` 全绿。
