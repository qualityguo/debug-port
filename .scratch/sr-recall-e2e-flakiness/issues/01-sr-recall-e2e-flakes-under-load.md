# 1: e2e「各项记忆」（sr.spec 各项记忆）在 CI 满载下 datalist 断言挂

**Status:** ready-for-agent

**Type:** task（测试稳定性，无功能变化）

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
