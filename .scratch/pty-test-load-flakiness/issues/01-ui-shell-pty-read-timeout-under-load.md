# 1: ui_shell 测试在全量负载下撞 pty 读超时（基线可复现，非新引入）

**Status:** resolved

**Type:** task（测试稳定性，无功能变化）

## 问题

`crates/dbg-app/tests/ai_input.rs` 的 `ui_shell_typing_and_sending_stay_human` 在全量 `cargo test --workspace` 负载下偶发 pty 读超时挂掉；单跑稳定全绿（6 连全过）。

## 证据（2026-12-09，票 06 实现过程中发现）

- 全量跑挂、单跑 6/6 过。
- 在基线 `828e6c6`（integration 含票 01/02/03 时）stash 后复现同样挂——**预存问题，非票 06 引入**。
- 现场记录见 `.scratch/ai-input-visibility/issues/06-record-ai-prefix.md` 的 Comments。

## 修复方向（供 triage 参考）

- 测试内的 pty 读取超时/重试参数按测试意图放宽（等的是确定性事件，不是竞速）；或参照 e2e 的先例（commit 3fbc25f 对时序敏感用例做受控重试）在 Rust 测试层定一个口径。
- 不建议简单调大全局超时掩盖问题；先确认超时发生在等哪一步。

## 备注

- 与 `.scratch/cli-test-isolation/` 立的票同属「测试在全量负载下不稳」家族，但失败模式不同（那边是发现目录隔离缺口，这边是 pty 时序），分开立票。

## 分诊（2026-12-09，转 ready-for-agent）

**结论：低频但真实的负载抖动，按原方向收窄后转 ready-for-agent。**

- **证据补充**：2026-12-09 全天两个特性（ai-input-visibility、reorder-stable-identity）施工与评审修复共十余次整 workspace 运行，本用例**零复现**（原始一次复现与基线 828e6c6 复现见上，仍成立）——判定为负载相关的低频抖动：本地难复现，CI 满载环境是主战场。
- **修复口径收窄为两步**：第一步只读诊断——确认超时发生在等哪一步（票面已要求，先做这步再动代码）；第二步按结论落修——若属测试侧等待窗口过窄，改写成确定性等待（对齐 e2e harness `waitPageState` 的思路）；确有竞速需求的用例才上受控重试（先例：commit 3fbc25f）。不动全局超时。

## Comments

### 实现记录（2026-12-10，分支 `stability/pty-read-timeout`）

**第一步诊断的结论出乎票面预期：不是等待窗口过窄，是夹具读环就绪丢失的真 bug。**

- 定位过程（12 忙循环 / 4 核人工满载，稳定复现）：挂的始终是第二条 `board_received(5)`（等 UI 写入帧的 `typed`），而第一条 `from ui` 秒过；把窗口放宽到 120 秒仍然挂——排除「等得慢」。在测试层加内核缓冲取证探针：超时后裸读 master，**`Ok(5) Some("typed")`——字节一直躺在内核缓冲里**，是 `PtyPair::read` 的 `AsyncFd` 就绪环 120 秒没醒。
- 根因（`dbg-transport` testutil `pty.rs::read_exact`）：读到数据后无条件 `clear_ready()` 再重新登记。满载下「写入先于读取」排序高频，第二段读开始时字节已在缓冲，清就绪 + 重登记把已在缓冲的字节事件丢掉，就绪永久丢失。负载只是让触发排序变高频，窗口多宽都救不了。
- 修法（按票面「改写成确定性等待」落到夹具接缝上）：`read_exact` 改成「裸读优先 + 空了才等就绪」两半缺一不可——
  1. 有数据就直接非阻塞读、不经过就绪机制：读不满而缓冲有数据时永远不清就绪，「清就绪而缓冲非空」这个致命组合在结构上不可能出现（上半场第一版只做到这里）；
  2. 裸读出 `WouldBlock`（缓冲真空了）才 `ready()`，且**取到守卫后必须 `clear_ready()`**：不 clear 的话就绪缓存永远立着，`ready()` 立即返回，单线程 runtime 上是热自旋——strace 实录 `read(6, 5) = EAGAIN` 数百万连发，30 秒 timer 永远轮不到，表现为「挂死」。清就绪发生在缓冲空的时刻，不丢任何数据。
- 顺带的第二处放宽（票面原始方向）：`ai_input.rs` 里 `board_received` 的读窗口从全局 `WAIT`（5 秒）单列为 `BOARD_WAIT`（30 秒）——根因修掉后这条只兜真正的调度慢，注释写明依据。不动全局 `WAIT`。
- 新增夹具确定性测试 `crates/dbg-transport/tests/pty_readiness.rs`（TDD 先红后绿）：`PtyPair` 加 `start_loopback` 助手（从端设原始模式 + 读从端回写从端，即「串口连接」那一侧的最小替身），一次性写入 7+5 字节再分两段读——旧实现稳定红（第二段 5 秒超时），新实现 5 连绿、亚毫秒级。
- 影响面：`PtyPair::read` 是全部伪终端测试共用的接缝，此修对所有用它的测试生效；`start_loopback` 是新增纯测试助手，产品代码零改动。

### 验证结果

- `cargo test -p dbg-transport --test pty_readiness`：5 连绿（旧实现下稳定红）。
- 满载压测（12 忙循环 / 4 核）：`cargo test -p dbg-app --test ai_input` 8 条 6 连全绿、亚秒级（修复前同负载 5 秒窗口稳定挂、30 秒窗口 2/5 挂、120 秒窗口 2/3 挂）。
- `cargo fmt --check`、`cargo clippy --workspace --all-targets -- -D warnings` 干净。
- `cargo test --workspace`：exit 0，40 个测试目标全绿、0 失败（含单跑必过的 cli.rs 那条已知隔离竞态，本轮全量也过了）。
- 产品代码零改动（诊断期在 core.rs / page.rs 加的临时跟踪已全部撤净，最终 diff 只含 testutil 夹具、夹具测试、ai_input.rs 测试侧窗口单列）。
- 评审修复（2026-12-10）：`BOARD_WAIT` 从 120s 收回 30s。根因（读环就绪丢失）已在夹具层修掉，30s 窗口经验证充足——满载压测（12 忙循环 / 4 核）下 `cargo test -p dbg-app --test ai_input` 全绿、亚秒级，见上文「验证结果」；120s 只是修复前为绕过 bug 的临时放宽，与票面「不靠调大窗口」的精神一致地撤掉。
