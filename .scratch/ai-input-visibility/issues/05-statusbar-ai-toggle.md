# 5: 界面：状态栏「AI 写」toggle 按钮

**Status:** resolved（2026-12-10 维护者验收：直接同意）

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 3）

**Blocked by:** 04

- 状态栏（`ui/src/App.tsx` 的 statusbar）加 toggle 按钮：`🤖 AI: 允许` / `🤖 AI: 已屏蔽`，点击调 `set_ai_write_allowed` 翻转；乐观更新，失败回滚并状态栏提示。
- 初值与变化跟随核心：外壳连上时查一次（新方法或现有状态查询带回），`ai_write_changed` 事件到了就地更新（所有标签共享一个全局状态，按钮在外壳层不在页面层）。
- 样式对齐现有浅色 Tabby 风格与深色主题（themeCss 机制）；屏蔽态按钮有可辨的视觉差异（如警示色描边）。
- e2e：点击翻转、AI 侧被拒的错误能在 MCP 工具响应里看到（走既有 e2e 的 fake 板设施）。

## Acceptance

- [x] 按钮状态与核心一致，多标签/多外壳看到同一状态。
- [x] e2e 通过，vitest/构建不回退。

## Comments

**分支**：`aiv/05-statusbar-ai-toggle`（worktree `/home/ghq/worktrees/aiv-t05`）。
**落地**：代码 commit `0d06a6d`（票 05：状态栏「AI 写」toggle）。收尾 merge integration 时 tip 仍是 `7201e18`，merge 为 no-op。

### 实现口径

- 外壳侧状态机单独成模块 `ui/src/shell/aiWrite.ts`（`AiWriteToggle`）：权威值只认核心给的三样（初值回答、`ai_write_changed` 事件、set 成功回答），乐观翻转只动画面，失败回滚到权威值。App.tsx 只接线：连上 `start()` 里查一次 `get_ai_write_allowed`（照 `theme` 的优雅降级——回答不 ok 按钮不画，不拦页面），事件分流里加 `ai_write_changed` 一臂。
- 接票 04 的契约：值没变的 set 不广播，所以乐观窗口不会被自己的回声打翻；事件走在回答前面，事件先落、回答再确认，按钮不闪。
- **回滚语义比票面多钉一条**：回滚回到「最近一次核心确认值」而不是「翻转前的老值」——set 在途时别的壳把开关改了（事件先到），这次 set 又失败的话，不把那次纠正冲掉。vitest 有专测。
- 按钮在状态栏右侧、「退出」左边；右推的 `margin-left: auto` 从 `.exit` 挪到 `.ai-toggle`（初值没到手按钮不画时「退出」贴左，是连上前的瞬间态）。屏蔽态用既有 `--warn` 变量做描边加字色，两个主题变量块各有一档，没动 themeCss 钉的约束（配色字面量不出现变量块之外）。
- e2e 的 AI 侧接法：Node 侧起**无 Origin 头的 WebSocket**（票 02 的外壳种类判定——无 Origin 即 AI，MCP 服务走的就是这条路数），调 `send` 钉回应里的错误文案「人已在界面屏蔽 AI 输入」——这就是 MCP 工具响应里 agent 看到的那句。没起真 MCP 进程：拒绝点在核心写入口，文案透传已由票 04 的 `dbg-mcp` 集成测试钉过；夹具里起 MCP 服务是另一套设施，不值得为此铺。

### 测试证据（cargo 默认 2 job；vitest 带 `--maxWorkers=2`；playwright 照 config 的 workers=1）

- 新增 `ui/src/shell/aiWrite.test.ts` 5 条：初值到手才算知道现状/事件就地更新；乐观翻转（set 在途按钮先变、回答落定）；失败回滚+错误文案带回来；在途事件纠正过的失败回滚到纠正后值；初值没到手不发请求。
- 新增 `ui/e2e/ai-toggle.spec.ts` 1 条（假调试机 + 真 serve）：点击翻转（乐观更新、屏蔽态警示描边）→ AI 侧 send 被拒（文案一字不差）→ 另一外壳初值查到同一状态 → 那边点回允许、这边事件就地回 → 解除后 AI send 恢复 ok。
- `just quick`：fmt / clippy `-D warnings` 干净；`cargo test --workspace` 454 过 0 挂（首次全量 `debug-port/tests/cli.rs` 挂 1——票 02 Comments 记过的已知预存抖动，单跑两次全绿，与本票无关，本票没碰 Rust）；前端 typecheck + lint 干净、vitest 16 文件 129 用例全绿。
- `just e2e`：60 passed（59 既有 + 本票 1 条），0 挂。

### 偏离及理由

- **TDD 的环走在外壳侧状态机上，App.tsx 接线没有组件级红测试**：仓库没有 React 组件测试设施（vitest 全是纯逻辑测试），接线行为由 e2e 钉。顺序是状态机红→绿之后接线、再写 e2e 验收——e2e 若红仍会回到环里，实际一次过。
- 票面「失败回滚」按上面那条口径落（回权威值而非老值）；正常路径（在途没事件）两者等价。
- 环境插曲：本 worktree 的 `target/`（5 GB）把盘占满，`just quick` 首跑出过一次 linking 失败；`cargo clean` 只清了本 worktree 后全量重跑全绿。与代码无关，未动其他目录。

### 评审修复记录（2026-12-09）

- App.css 去重（commit `63a3dbf`）：`.ai-toggle` 与 `.exit` 共有的声明收成一条 `.ai-toggle, .exit` 底子，右推的 `margin-left: auto` 与屏蔽态的 `--warn` 警示各自增量，两处视觉不变（纯结构样式无单测，typecheck/lint/e2e 为证）。
- page.rs 守卫形状去重（同一 commit）：`source == WriteSource::Ai && let Some(text)` 加 `pending_ai_input` 记账的形状在会话 `send` 与 `send_terminal` 两处，收成 `PageSession::note_ai_input` 一个 helper。这两处属核心侧接缝（票 02 的记账、票 06 的前缀写），记录记在本票只因 App.css 归外壳；`core.rs` 取走广播那半边跨模块，不强行合并。
- 本票 Comments 的「假板子」随 GLOSSARY 避用词替换改「假调试机」（commit `136a597`，多票注记见票 04）。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `ai-input-visibility-integration`；评审修复 commits：136a597（避用词）/ 54b4d21（EchoMatcher 空闲即冲）/ b01079b（[AI] 段独立清洗）/ 63a3dbf（CSS 与守卫去重）/ f0d7b6a（票面追记）——逐项记录见上文 Comments
- 修复后全量证据：cargo test --workspace 全绿（ai_input 8 条）、vitest 16 文件 132 用例、e2e 60 passed、fmt / clippy -D warnings / typecheck / eslint 干净

## Comments

- 2026-12-10 维护者验收：直接同意（ai-input-visibility 六票同批，实现/双轴评审/评审修复此前已随票落齐并并入 main）。
