# 1: `is_alive` 把僵尸进程当活着：死实例的发现文件永远占坑

**Status:** resolved（2026-12-08 子代理）

## 现象（2026-12-08 实录）

kill 掉 serve 核心后进程成僵尸（父进程 MCP 还没收尸），`discovery::InstanceInfo::is_alive` 用 `kill(pid, 0) == 0` 探测——对僵尸同样返回成功。结果死实例的发现文件（`instance.json`）被一直当「活着」，MCP 启动时 `find_alive` 挑中它、连不上死核心，工具全部空转，必须手动删发现文件才能恢复。

## 根因

`crates/dbg-app/src/discovery.rs` 的 `InstanceInfo::is_alive`：`kill(pid,0)` 只能区分「pid 不存在」和「pid 存在」，僵尸属于后者。

## 修复方向

`is_alive` 里查出僵尸：读 `/proc/<pid>/stat`（或 `waitid`/`/proc/<pid>/status` 的 `State:` 行），状态 `Z` 视为不活着。读不到 `/proc`（极端环境）时退回 `kill(pid,0)` 现行为。纯逻辑加单测（直接构造一个自僵尸的子进程，或把探测抽成可注入的纯函数测状态字符串分支）。

## Acceptance

- [x] 僵尸 pid 的 `is_alive` 返回 false；活进程 true；不存在 false。
- [x] 带单元测试，`cargo test -p dbg-app` 全绿，workspace `cargo test` 不回退。

## Comments（2026-12-08 子代理）

**改动文件**

- `crates/dbg-app/src/discovery.rs`：
  - `InstanceInfo::is_alive` 改成两步——先 `kill(pid,0)`（不在直接 false），通过后读 `/proc/<pid>/stat` 的进程状态字段，状态为 `Z` 返回 false；`/proc` 读不到（极端环境）退回 kill 的结论（在即活）。
  - 新增纯函数 `stat_state(stat: &str) -> Option<char>`：取最后一个 `)` 之后的第一个字符（comm 里可能带括号甚至 `)`），解析不了返回 `None`。
- `crates/dbg-app/src/discovery.rs` 末尾新增 `#[cfg(test)] mod tests`。

**测试证据（TDD：先红后绿）**

- 新增 4 个单元测试：`zombie_process_is_not_alive`（真造僵尸：spawn `sleep` → SIGKILL → 父进程不 wait，轮询 `/proc` 确认真成僵尸后再断言）、`own_process_is_alive`、`missing_process_is_not_alive`（用收过尸的 pid，确定性不存在）、`stat_state_reads_the_field_after_comm`（含 comm 带 `)` 的分支）。实现前红（`stat_state` 不存在），实现后全绿。
- `cargo test -p dbg-app`：158 → **162**（lib 14 → 18），其余套件不回退；workspace `cargo test` 全绿；`cargo fmt --check`、`cargo clippy --workspace --all-targets -- -D warnings` 全过。

**取舍**

- 选了「真僵尸子进程 + 纯函数分支测试」双管齐下：造僵尸在 Linux 上稳定（父进程不 wait 即僵尸），纯函数把 comm 带括号的解析分支单测覆盖。
- 状态字段解析不出（`None`）时按活着算，只把明确的 `Z` 判死——宁可保守，不因解析失败误杀活实例。
