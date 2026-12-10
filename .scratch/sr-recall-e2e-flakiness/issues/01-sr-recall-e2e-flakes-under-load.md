# 1: e2e「各项记忆」（sr.spec 各项记忆）在 CI 满载下 datalist 断言挂

**Status:** resolved

**Type:** task（测试稳定性；诊断发现真产品 bug，已按 bug 修复 + 补回归钉）

## 问题

`ui/e2e/sr.spec.ts:633` 的「各项记忆」（端口/远程主机/UDP 远程历史 ≤8 条写回 set_settings、刷新后还在）在 CI 上偶发挂：选 `conn-type=udp` 后断言 `#udp-remote-list option` 首项的 value，5 秒窗口内元素未出现，**受控重试 3 次全挂**；同代码其他运行全过。

## 证据（2026-12-09，特性合并后的 CI 观察中定性）

- **预存，非特性回归**：昨天（12-08）main 的失败轮 `48034294824`（提交「终端页切走时不重算行列」）挂的就是本用例，三连 retry 全✘；同日 PR #3 合并轮 `48025724524` 同挂。两者都早于 ai-input-visibility / reorder-stable-identity 并入。
- **同代码一绿一红**：今天合并轮 `48292893377`（含两特性全部代码）e2e 全绿；仅差 `.scratch` 票文件的 docs 轮 `48293687020` 挂本用例——代码零差异，失败差异纯属 flake。
- 本地（2-job 上限）从未复现：两特性施工期间 `just e2e` 全量多轮全绿。

## 分诊（2026-12-09，转 ready-for-agent）

**结论：CI 满载下的低频 e2e 抖动，按两步走收窄。**

- **第一步只读诊断**：确认断言失败时 datalist 为何为空——是 settings 往返/历史填充的异步时序没赶上 5 秒窗（测试侧等待的是确定性事件却用了固定超时），还是真有「UDP 远程历史未写回/未回放」的实 bug。失败现场在 `selectOption('udp')` 之后、刷新之前，嫌疑在前者。
- **第二步按结论落修**：时序问题改确定性等待（对齐 harness `waitPageState` 思路，等历史填充的可见信号而非固定超时）；真 bug 则按 bug 修并补回归钉。
- 与 `.scratch/pty-test-load-flakiness/`、`.scratch/cli-test-isolation/` 同属「测试在全量负载下不稳」家族，失败模式不同（那边 pty 读超时/发现目录隔离，这边 datalist 异步填充），分开立票。

## Comments

### 2026-12-10（实现者）：分诊修正为「真 bug」，已修

**分诊修正**：第一步只读诊断的结论与票面嫌疑相反——不是测试侧等待时序，而是收发页设置写回的**真丢更新竞态**，datalist 空是丢数据的果，等再久也等不来（这解释了「受控重试 3 次全挂」：重试起了新实例，数据根本没落盘）。

**根因**（`ui/src/shell/sendReceive/SendReceivePage.tsx` 旧 `saveSettings`）：
1. `saveSettings` 是 fire-and-forget 的并发读改写。本用例里 UDP 远程历史的写回（toggle 点击时发出）被紧随其后的两条间隔落盘写**整份顶掉**——后者克隆的是不含该历史的旧快照（前一笔的 `set_settings` 回答还没回来更新快照）。负载越大 RPC 时序越散，越容易踩中；本机串行快、时序紧，从未复现。
2. 快照还没播种回来时第一笔写直接「跳过」，注释说「下次改动带上」不成立——历史归并只发生在当次的 mutate 里，跳过即永久丢。

**修法**：读改写收口到 `logic.ts` 新的纯逻辑 `createSettingsSaver`（读/写为注入的函数，收发页只接线）：
- 所有 save **串行排队**：后一笔的 mutate 看到前一笔落盘后的全量（`save`）；
- 快照缺席**现读现写，不跳过**；
- 迟到的播种只在快照还空着时采纳（`adopt`），陈旧读不回退已落盘快照；
- 分隔条保留「总是现读」语义（`saveFresh`，票 23 起如此，别的壳随时写过全量）。
- 种子加载与「选中重读」（票 23）改走 `adopt`，不再无条件盖快照。

**回归钉**：`ui/src/shell/sendReceive/logic.test.ts` 新增 4 条——并发 save 串行不丢更新、快照缺席现读不跳过、陈旧播种不回退、saveFresh 总是现读（手搓 deferred 把竞态摆到台面上，期望值全是独立字面量）。

**验证**：
- `ui && npx vitest run`：22 文件 184 用例全绿（含 4 条新钉）；`tsc -b` 干净。
- `just e2e`：**67 passed（4.0m）**，含此前必挂的 `sr.spec.ts:633 各项记忆`（3.1s 过）。
- Rust：`just test` 全绿（本次改动仅 UI 层，无核心变更）。期间 `page_session::the_display_log_pushes_two_million…` 一度超时挂过两轮：已验证与本次改动无关（stash 掉全部改动后同样挂，Rust 侧代码零差异），且属环境抖动——本机同时跑着别的 worktree 的多个 `serve` 进程；清点后单包重跑 `cargo test -p dbg-app --test page_session` 63/63 全绿，全 workspace 其余 62 条首轮即绿。
- 未改任何超时、未跳过任何用例；e2e 断言原样保留（自动重试即可，写回路径已确定性）。

### 2026-12-10（评审修复）：定性变更说明

票面 `Type:` 原为「task（测试稳定性，无功能变化）」，现改为「task（测试稳定性；诊断发现真产品 bug，已按 bug 修复 + 补回归钉）」：只读诊断的结论推翻了票面「测试侧等待时序」的嫌疑，实为收发页设置写回的丢更新竞态（见上条 Comments），修复涉及产品代码 `SendReceivePage.tsx` / `logic.ts`，故如实改定性。
