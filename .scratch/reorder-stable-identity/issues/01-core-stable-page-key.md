# 1: 核心：PageKey 进 PageInfo（稳定标识随页面信息下发）

**Status:** resolved（2026-12-10 维护者验收：直接同意）

**Spec:** `.scratch/reorder-stable-identity/spec.md`（Implementation Decisions 第 1/2 条）

**Blocked by:** None

核心内部早有稳定标识：`PageKey`（`crates/dbg-app/src/page.rs:33`，u32，创建时从 1 依次分、关页不回收），`session_mut`、读游标、三个广播函数全按它认路；但 `PageSession::info(id)` 的页面 id 由调用方按位置编好带入（`crates/dbg-app/src/methods.rs:32-77`），PageInfo 里没有它。本票把它暴露出去：

- PageInfo（Rust）加稳定 key 字段，`just gen-types` 重新生成 `ui/src/generated/PageInfo.ts`（wire 增量，对既有外壳无破坏）。
- key 语义：创建时分配、会话存活期间不变——reorder、断开重连都不变号；重启后按 keys/titles 重建（ADR 0002）拿全新 key；不落盘、不进 settings（`tabsFor` 折的是 plugin/title，不受影响，加测试钉住）。
- MCP 位置契约一字不动：`gui:N` 仍是位置+1，`find_page`、stream 帧寻址、`pages_changed` 事件形状只做增量（带的页面信息顺带带 key）。
- 测试（dbg-app，先例：`tab_shell.rs:105-152` 的 Fixture 缝）：reorder 前后各页 key 不变；新建分配未用过的新 key；关页后 key 不回收；重启重建后 key 重新分配；list 与 pages_changed 里 key 与页面一一对应。

## Acceptance

- [x] PageInfo（Rust + TS 生成物）带稳定 key，reorder 前后不变。
- [x] `gui:N` 位置语义不变（既有 tab_shell / core 测试不回退）。
- [x] settings 折叠不含 key（tabsFor 相关测试钉住）。
- [x] `cargo test --workspace` 全绿，`just quick` 全绿。

## Comments

- **分支 / 提交**：`reorder/01-core-stable-page-key` @ `8159cc7`（基于 integration tip `25d19e2`；收尾时 integration 无新提交，merge 为 already up to date）。
- **实现**：`PageInfo` 加 `#[serde(default)] pub key: u32`（`crates/dbg-core/src/wire/methods.rs`；dbg-core 不依赖 dbg-app，故为裸 u32 而非 `PageKey` 新类型，语义写在字段文档里）；`PageSession::info` 填 `self.key.0`（`crates/dbg-app/src/page.rs`），一行即绿——核心内部本就按 key 认路。`just gen-types` 更新生成物：票面点名的 `ui/src/generated/PageInfo.ts` 之外，仓库机制还会写 `crates/dbg-core/bindings/` 一份，两处都随类型走（连带 `NewPageResult`/`ClearCountersResult`/`SelectPathResult`/`UpdateOptionsResult` 里内嵌的 PageInfo 定义）。`gui:N`、`find_page`、流帧寻址、`pages_changed` 形状零改动，事件带 key 是 PageInfo 增量的自然结果。
- **测试证据**（票面清单逐条，全在 `crates/dbg-app/tests/tab_shell.rs` 的 Fixture 缝）：
  - reorder 前后 key 不变：`reorder_keeps_the_stable_keys_with_their_sessions`（本票第一个用例，红→绿驱动字段落地）。
  - 新建分配没用过的 key：`a_new_page_takes_a_key_nobody_has_used`。
  - 关页不回收：`a_closed_pages_key_is_not_recycled`。
  - 重启重建重新分配：`a_restart_hands_out_fresh_keys_to_the_rebuilt_pages`（重启前位置 0/1 的 key 是 2/3，重建后整表是 1/2/3，证全新分配不接旧号）。
  - list 与 pages_changed 一一对应：`pages_changed_carries_the_same_keys_as_the_listing`（事件与清单同页同 key、key 互异、reorder 事件仍对号）。
  - settings 折叠不含 key：`ui/src/shell/tabs.test.ts` 新增「never folds the stable key」钉住用例（keys 只折种类、折叠对象仅 keys/titles/current 三键）。
  - 数字：tab_shell 11 passed（原 6 + 新 5）；`cargo test --workspace` 459 passed；vitest 16 文件 133 用例全绿（`--maxWorkers=2`）；`just quick` 的 fmt/clippy/ui-typecheck/ui-lint 全绿。
- **偏离**：
  1. 预存抖动按票面口径处理未修：`tests/cli.rs` 的 `mcp_lists_its_tools_over_stdio_and_says_why_a_call_fails` 在本 worktree 交替复现失败（含整二进制与单跑），已 stash 本票改动在基线 `25d19e2` 复跑——同样失败，与本票无关，留 cli-test-isolation 票。
  2. ui 侧 `tabs.test.ts`/`pageArea.test.ts` 的 PageInfo 字面量 helper 补了必填的 `key` 字段：TS 生成物里该字段非可选（Rust 侧 `#[serde(default)]` 只管反序列化兼容，ts-rs 照常出必填），属类型更新的机械连带。
- **给票 02 的交接**：`page.key` 已可从事件/轮询两条路拿到（App.tsx 的 `pages_changed` setPages 与 500ms 轮询同源）；`reason`/`clients` 等 `#[serde(default, skip_serializing_if)]` 字段的先例说明 wire 增量向后兼容无虞。
- **评审修复（分支 reorder/review-fixes）——spec Testing Decisions 的核心缺口补齐** @ `4bae767`：票面与上轮实现只钉了 key 不变性五用例，「reorder 后各会话的流帧与 read_at 按会话各归各；关闭、清屏、记录等页参数调用落对会话」没落进 `tab_shell.rs`。补三条钉子（Fixture 缝，先例 `reorder_pages_moves_the_page_and_the_refs_follow`）：
  1. `after_a_reorder_reads_and_read_at_follow_each_sessions_own_stream`：两块板子各吐带记号的字节，换位后 `read_at` 按位置各读到挪上来/挪下去会话的字节；读流 `recv`（每外壳按会话各一份读游标）同样各归各。
  2. `after_a_reorder_the_page_addressed_calls_land_on_the_session_at_that_position`：清屏只清 gui:0（此刻位置上会话）的屏幕、隔壁原样；记录只亮 gui:0 的会话（recording 一真一假）；关页关掉的是此刻位置上的会话、留下的 key 对得上。
  3. `after_a_reorder_clear_counters_lands_on_the_session_at_that_position`：双回声调试机各连一条收发页、计数都亮着，换位后 `clear_counters gui:0` 的归零落在挪上来的会话头上（回答带它的 key、RX 归 0），隔壁计数原样。
  这三条钉的是修复后依然正确的既有语义（属补覆盖，非红→绿的 bug 驱动，如实记下）；stream 帧本身的各归各与带 key 由票 02 的评审修复测试钉住。数字：tab_shell 11→15（+1 票 02 评审修复的流帧 key 测试、+3 本条），`cargo test --workspace` 464 passed。


## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `reorder-stable-identity-integration`；评审修复 commits：8a96f57（流帧带稳定 key、外壳按 key 滤帧）/ 4bae767（核心路由钉子）/ d8deea0（e2e 补选中态与确认框两条）/ e60e13d + e19b840（避用词与 rpc 收拢）/ 33b80f7（follow 共享 hook）——逐项记录见上文 Comments
- 修复后全量证据：cargo test --workspace 464 passed、vitest 18 文件 151 用例、e2e 67 passed、fmt / clippy -D warnings / typecheck / eslint 干净

## Comments

- 2026-12-10 维护者验收：直接同意（reorder-stable-identity 三票同批，已并入 main，评审修复与测试证据随票）。
