# 4: 核心：全局屏蔽 AI 写开关（存核心、不落盘、拒绝写、报错、广播）

**Status:** resolved（2026-12-10 维护者验收：直接同意）

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 3）

**Blocked by:** 02（共用事件通道约定）

- 核心加全局布尔 `ai_write_allowed`（初值 true，**不持久化**，不进 settings，重启复位）。
- 新方法 `set_ai_write_allowed { allowed }`（界面外壳和 MCP 都可调）；拒绝路径在 MCP `send`/`send_and_wait` 的写入口（02 打来源标的地方）：`ai_write_allowed == false` 且来源是 AI 时拒绝，业务层错误文案「人已在界面屏蔽 AI 输入」。
- 只挡写：`screen`/`recv`/`wait_for`/`screen`/`log_export`/只读方法与 `transport_open/close`、`gui_*` 等连接管理全部不受影响；人（界面外壳）的键入与粘贴不受影响。
- 开关变化广播事件 `ai_write_changed { allowed }` 给所有外壳。
- 单测：屏蔽后 MCP send 被拒（文案正确）、人键入照常、recv 照常；解除后恢复；重启核心恢复 true；事件广播到达两个外壳。

## Acceptance

- [x] 屏蔽态下 AI 写被拒、只读与人操作不受影响。
- [x] 开关不落盘，重启复位允许。
- [x] `ai_write_changed` 事件广播。
- [x] `cargo test --workspace` 全绿。

## Comments

**分支**：`aiv/04-core-ai-write-switch`（worktree `/home/ghq/worktrees/aiv-t04`）。
**落地**：代码 commit `2a62f76`（票 04：核心加全局 AI 写开关），随后并入 integration tip `58d7620`（票 06，无冲突），merge commit `e88ba4b`。

### 方法/事件 wire 形状（票 05 引用这个）

初值查询——**外壳连上时查一次**（TS 生成物 `AiWriteAllowedResult`）：

```json
→ {"id":1,"method":"get_ai_write_allowed","params":{}}
← {"id":1,"ok":true,"result":{"allowed":true}}
```

翻转——界面外壳与 MCP 都可调，方法不认人（参数 `SetAiWriteAllowedParams`）：

```json
→ {"id":2,"method":"set_ai_write_allowed","params":{"allowed":false}}
← {"id":2,"ok":true,"result":{"allowed":false}}
```

变化广播——`CoreEvent::AiWriteChanged`，**事件走在 set 的回答前面**（与 `pages_changed` 同约定），发到所有已订阅外壳：

```json
{"event":"ai_write_changed","allowed":false}
```

- getter/setter 名照 `get_settings`/`set_settings` 的既有对仗；get/set 回答共用 `AiWriteAllowedResult { allowed }`。
- **值没变的 set 是空操作**：回答照给、事件不重发——票 05 做乐观更新时不会被自己触发的回声打翻。
- 状态跟随就两步：连上查一次初值，此后只听 `ai_write_changed`。多外壳/多标签天然一致（状态在核心）。
- TS 生成物已更新（`ui/src/generated/{AiWriteAllowedResult,SetAiWriteAllowedParams,CoreEvent}.ts`，`just gen-types`）。

### 实现口径

- 开关是 `Core` 的内存布尔 `ai_write_allowed`，初值 true；不进设置模型、不落盘——与 `theme` 同类的进程态，重启复位（测试用两起实例共用**同一份设置文件**证明：若落盘，第二起会带着屏蔽态起来）。
- 拒绝点照票 02 Comments 留的接缝：`Core::send`（dispatch 按外壳种类定下 `WriteSource` 之后、进页面会话之前）。`source == WriteSource::Ai && !ai_write_allowed` → `Response::error(id, "人已在界面屏蔽 AI 输入")`，调试机一个字节都收不到。MCP 的 `send`/`send_and_wait` 都经本地接口 `send` 落页，一个入口全挡住；`send_and_wait` 在等待开始前就快速失败（发送前的 recv_raw 是只读的，照常）。
- 只挡写：`screen`/`recv`/`read_at`/`log` 等只读、`connect`（`transport_open` 的本地路）、页面管理方法都不走 `send`，测试逐项验证不受影响；人的键入（二进制写入帧，无来源标）与界面 send（来源标 Human）照常。

### 测试证据（本机 cargo 默认 2 job 上限，未用 `-j`；vitest 带 `--maxWorkers=2`）

- 新增 `crates/dbg-app/tests/ai_write_switch.rs` 3 条：初值查询/界面翻转/广播到两个 AI 外壳加界面裸套接字共三路（事件先于回答；重复 set 不广播）；屏蔽态 AI send 被拒（文案一字不差、调试机 0 字节）+ screen/recv/connect/人键入/界面 send 照常 + 解除恢复；重启复位。
- 新增 `crates/dbg-mcp/tests/ai_write_switch.rs` 1 条：MCP send 拒（文案原样透传给 agent）、screen 照常、send_and_wait 快速失败、解除后 send 恢复（真 SSH 板）。
- 全量：`cargo test --workspace` 两次完整运行——第一次 450 过、唯独 `debug-port/tests/cli.rs` 的已知预存抖动挂（票 02 Comments 已记：测试隔离竞态，单跑必过；本机单跑验证通过），第二次全绿 0 挂。fmt / clippy `-D warnings` 干净；前端 typecheck + lint 干净、vitest 全绿（15 文件 124 用例，含票 03 并入的 echoMatch）。e2e 与 ui-build 交给 CI。
- 既有 `page_session.rs` 对 `CoreEvent` 的穷举 match 补了新变体臂（非日志事件，返回空文本）。

### 偏离及理由

- **初值的查法票面没定，本票定了 `get_ai_write_allowed`**（票 05 的「新方法」选项）：理由是对仗 `get_settings`，外壳连上查一次 + 事件跟随的最小组合，票 05 直接接。
- **MCP 工具面没加开关工具**：票面「界面外壳和 MCP 都可调」落为本地接口方法——MCP 服务经它的本地接口客户端就能调（测试即如此）。没做成 agent 可见的 MCP 工具：给 agent 一个能自己解除屏蔽的工具，与「人一键挡 AI」的目的相悖；真有需要再加。
- 票面单测清单全部覆盖，其中「事件广播到达两个外壳」实测为三路（两个 AI 外壳 + 界面套接字）。

### 评审修复记录（2026-12-09）

- GLOSSARY 避用词机械替换（commit `136a597`，多票注记）：本特性**新增文本**里的「板子」全改「调试机」——本票 Comments 两处、`crates/dbg-app/src/core.rs` 拒绝点注释、`ai_write_switch.rs`/`ai_input.rs`/dbg-mcp 三个测试的新增注释、票 05/06 的 Comments；`ai-toggle.spec.ts` 的「标签页」按 GLOSSARY 改成「标签」。历史文件豁免不动，替换只圈本特性 diff 的新增行，未全仓库扫替换。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `ai-input-visibility-integration`；评审修复 commits：136a597（避用词）/ 54b4d21（EchoMatcher 空闲即冲）/ b01079b（[AI] 段独立清洗）/ 63a3dbf（CSS 与守卫去重）/ f0d7b6a（票面追记）——逐项记录见上文 Comments
- 修复后全量证据：cargo test --workspace 全绿（ai_input 8 条）、vitest 16 文件 132 用例、e2e 60 passed、fmt / clippy -D warnings / typecheck / eslint 干净

## Comments

- 2026-12-10 维护者验收：直接同意（ai-input-visibility 六票同批，实现/双轴评审/评审修复此前已随票落齐并并入 main）。
