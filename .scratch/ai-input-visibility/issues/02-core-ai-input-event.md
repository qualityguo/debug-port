# 2: 核心：识别 AI 写入并广播 ai_input 事件

**Status:** resolved（2026-12-10 维护者验收：直接同意）

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 1/4 的事件底座）

**Blocked by:** None

字节流没有「谁打的」信息，核心必须在写入口把来源记住并广播。现在的写路径（`crates/dbg-app/src/core.rs` 的 write 处理 → `on_board_data`）不区分来源外壳。

- 核心（page 会话）给「写」打来源标：来自 MCP 外壳的 `send` 标 `ai`，来自界面外壳的写标 `human`（界面外壳编号/类别在 shell 接入时已知）。
- MCP `send` 落到页面时，广播新事件 `ai_input { page, text }`（wire/events.rs 约定，带 `event` 字段的文本帧，参考 `pages_changed` 的广播路径 `broadcast_pages`）。`send_and_wait` 内部的发送同样走这条路径、同样广播。
- 事件只是通知，不进字节流、不改 stream 帧、不影响 `recv`/`read_at` 的内容。
- 单测：MCP 发 send → 收到 `ai_input` 事件且 text 与发送一致；界面外壳的键入不发该事件。

## Acceptance

- [x] `ai_input` 事件从核心广播到各外壳，text 为 AI 发送的原文。
- [x] 人的键入不触发该事件。
- [x] `cargo test --workspace` 全绿。

## Comments

**分支**：`aiv/02-ai-input-event`（worktree `/home/ghq/worktrees/aiv-t02`）。
**落地**：代码 commit `4d4c952`（票 02：核心给「写」打来源标，MCP send 落页广播 ai_input 事件），随后并入 integration tip `970c0ee`（票 01，无冲突），merge commit `b2de478`。

### 事件 wire 形状（下游票引用这个）

`ai_input` 是 [`CoreEvent`](crates/dbg-core/src/wire/events.rs) 的新变体，走「带 `event` 字段的文本帧」约定（serde `tag = "snake_case"`），与 `pages_changed` 同一条广播路（广播给所有已订阅外壳，走在 send 的回答**之前**）：

```json
{"event":"ai_input","page":1,"text":"ls"}
```

- `page`：流帧同一套页号（位置 + 1，JSON 数字）；`text`：AI 发送的**原文**——`append_newline` 补的 `\r` 不在内。
- 触发时机：MCP 外壳的 `send` 真落到连接上（终端页 = 写入成功；收发页 = `sent > 0`，TCP Server 无客户端时不广播）。`send_and_wait` 内部复用 send 路，同样广播。
- 不广播：人的键入与界面 send（收发页发送按钮）、hex 发送（没有原文，票 03/06 的口径一致）、失败的 send（未连接等）。
- 只通知：不进字节流、不改 stream 帧、不影响 `recv`/`read_at`。TS 生成物已更新（`ui/src/generated/CoreEvent.ts`，`just gen-types`）。

### 实现口径（给 04/06 的接缝）

- 来源标类型是 `dbg_app::page::WriteSource`（`Ai`/`Human`），挂在 `PageCommand::Send` 上进页面会话；判据是请求外壳的种类 `dbg_app::core::ShellKind`（握手时定：WebSocket 握手带 `Origin` 头的是浏览器界面（`access.rs` 已校验同源）→ Ui，否则 → Ai；`ShellJoined` 带 kind，核心存外壳名册）。票 04 的拒绝点就在 `WriteSource::Ai` 的 send 入口（`Core::send` → 会话 `send`），票 06 的前缀写在会话 `send` 落页记账（`pending_ai_input` 同一时刻）。
- **偏离票面**：票面写「界面外壳的**写**标 human」——二进制写入帧（`ShellInput`，终端键入）实际**没**带来源参数，来源标只落在 send 路上。理由：04 的屏蔽、06 的前缀都只认 send（票面自己限定），二进制写今天只有界面外壳会发（LocalClient 无写入帧 API），给它加一个无人消费的参数是死代码；等真有消费者（比如要挡二进制写）再补。

### 测试证据（全部在 `CARGO_BUILD_JOBS=2` 上限下跑）

- 新增 `crates/dbg-app/tests/ai_input.rs` 4 条：MCP send → 事件先于回答到、text 与原文一致；界面外壳（带 Origin 裸 WS）send 与键入不发事件且字节照常到板；hex/失败 send 不发；收发页 send 也广播（回环 echo 验证落页）。
- 新增 `crates/dbg-mcp/tests/wait.rs` 1 条：`send_and_wait` 同样广播（观察者外壳收到）。
- 全量：`cargo test --workspace` 一次完整运行全绿（0 失败）；fmt / clippy `-D warnings` 干净；前端 npm ci + typecheck + lint + vitest（14 文件 113 用例）全绿。e2e 与 ui-build 交给 CI。
- ⚠️ 预存问题（与票 02 无关，基线可复现）：`debug-port/tests/cli.rs` 的 `mcp_lists_its_tools_over_stdio_and_says_why_a_call_fails` 是测试隔离竞态——同二进制里 serve 测试的真实例写默认发现目录，cli 测试的 MCP 子进程扫到就挂；本机整二进制跑 4 次挂 3 次、基线 `79bdfd9` 同样挂、单跑必过。本机最后一次全量运行已全绿，但建议 integration 层为它立票。

### Integration 确认（评审修复追记，2026-12-09）

评审确认并经 integration 层追认：来源判据「WebSocket 握手**无 Origin 头 = AI**」比 spec 决定 3 的字面（「只挡 MCP 的写路径」）宽——任何非浏览器外壳（MCP 服务、将来的命令行外壳）的写都按 AI 对待。口径与 spec 精神相容：spec 的意图是「挡 AI 的打字、不误伤人」，浏览器必带 Origin 头且 `access.rs` 已校验同源，无 Origin 的写来源只能是工具侧（`ShellKind` 握手时定，见 `core.rs`），照此收口、无需改码。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `ai-input-visibility-integration`；评审修复 commits：136a597（避用词）/ 54b4d21（EchoMatcher 空闲即冲）/ b01079b（[AI] 段独立清洗）/ 63a3dbf（CSS 与守卫去重）/ f0d7b6a（票面追记）——逐项记录见上文 Comments
- 修复后全量证据：cargo test --workspace 全绿（ai_input 8 条）、vitest 16 文件 132 用例、e2e 60 passed、fmt / clippy -D warnings / typecheck / eslint 干净

## Comments

- 2026-12-10 维护者验收：直接同意（ai-input-visibility 六票同批，实现/双轴评审/评审修复此前已随票落齐并并入 main）。
