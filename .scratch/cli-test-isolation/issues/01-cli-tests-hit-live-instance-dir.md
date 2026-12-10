# 1: cli 测试整二进制跑会被 serve 测试的真实实例目录绊倒

**Status:** resolved

**Type:** task（测试基建修复，无功能变化）

## 问题

`debug-port/tests/cli.rs` 的 `mcp_lists_its_tools…` 用例在**整个测试二进制一起跑**时挂、**单跑**时过。根因是隔离缺口：serve 类测试的真实例占了默认实例发现目录，cli 测试全量扫描时把它当成自己的发现结果。

## 证据（2026-12-09，票 02 实现过程中发现）

- 整二进制 `cargo test -p debug-port` 挂；`cargo test -p debug-port --test cli mcp_lists_its_tools` 单跑过。
- 基线 79bdfd9（ai-input-visibility 动工前）同样挂——**预存问题，非本次引入**。
- 复现路径与现场记录见 `.scratch/ai-input-visibility/issues/02-core-ai-input-event.md` 的 Comments（票 02 收尾备注）。

## 修复方向（供 triage 参考）

给测试实例发现目录做隔离（如测试专用 `DEBUG_PORT_INSTANCE_DIR`，serve 与 cli 测试各用各的），而不是改测试跳过逻辑绕过去。

## 备注

- 与 ai-input-visibility 特性无关，建议独立修复；修复后 `cargo test --workspace` 的整二进制口径应稳定全绿。

## 分诊（2026-12-09，转 ready-for-agent）

**结论：真问题、可修、值得修。** 本轮两个特性（ai-input-visibility、reorder-stable-identity）全程积累了更精确的诊断与证据：

- **失败机制画像（评审修复期间诊断，实现时以现场复跑为准）**：cli 测试的 MCP 子进程 autostart 会在后台拉起一个 serve 实例并写默认发现目录；id=2 应答与实例拉起之间存在时序竞态——拉起的实例被「重绑」（语义见 `.scratch/mcp-instance-rebind/`，已 resolved）逮到时回「终端页未连接」，没逮到时回 NO_INSTANCE（断言的「没有在运行」在其文案里）。机器热（刚构建完）时拉起快、易踩中窗口。
- **副作用**：每踩中一次竞态，泄漏一个无人收的孤儿 `debug-port serve` 进程（2026-12-09 曾一次性手工清掉 37 个按 worktree 路径识别的孤儿）。
- **证据补充**：2026-12-09 全天十余次整二进制运行，该用例至少挂 4 次（aiv 票 02/04/06、reorder 票 01、评审修复首轮各一次），全部单跑即过；评审修复末段连续两次全量绿。
- **修复口径确认（原方向不变，加两条约束）**：按测试进程隔离实例发现目录（serve 测试与 cli 测试各用各的）；「重绑」语义不动；测试收尾收掉自己 autostart 的实例（孤儿是症状不是根因，但一并治理）。

## Comments

### 修复（2026-12-10，分支 `stability/cli-test-isolation`）

只动 `tests/cli.rs`（测试基建，零功能变化）：

- **serve 类测试与 cli 测试各用各的实例目录**：新增 `Serve::start_isolated(tag)`，两条 serve 测试和假浏览器测试都把 `DEBUG_PORT_INSTANCE_DIR` 指到各自的 `temp_dir`，不再写默认发现目录；MCP 用例原本已隔离，保持不变。
- **MCP 用例关掉真自动拉起（`DBGMCP_AUTOSTART_GUI=0`）**：复跑确认了票面诊断的机制——隔离目录为空 + 有 DISPLAY 时，MCP 子进程的 autostart 会真拉起一个 serve 写进自己的目录，和 id=2 的回答竞速（就绪后被重绑逮住时回「终端页未连接」），且 MCP 进程退出后留一个 setsid 脱离的孤儿 serve（本机现场抓到 `wt-cli/target/debug/debug-port serve` 孤儿 + 默认运行时目录里一具活着的 instance.json）。自动拉起本身在 `dbg-mcp` 的 autostart 测试里有假拉起覆盖，这里不需要真子进程。`DBGMCP_LOG_DIR` 一并落进测试目录。
- **收尾兜底 `sweep_instances(dir)`**：每条测试结尾把目录里还活着的实例 SIGKILL（正常退出会自己删发现文件，这里兜失败与竞态的底）。「重绑」语义未动。

### 验证

- 整二进制 `cargo test -p debug-port` 连跑 4 次全绿（修前冷机单次过、热机整二进制挂为票面既有证据）。
- `cargo test --workspace --no-fail-fast` 连跑 2 次，0 FAILED。期间一次运行踩到 `ai_input::ui_shell_typing_and_sending_stay_human` 与 `dbg-core` 的 display_log 压测超时，单跑即过、复跑 workspace 全绿——当时 load average 8.4（4 核，多个兄弟 worktree 在并行构建），判定为负载敏感的预存抖动，与本票改动（只动 `tests/cli.rs`）无关。
- `cargo fmt --check`、`cargo clippy --workspace --all-targets -- -D warnings` 干净。
- 修前遗留孤儿已手工清掉，修后多轮全量运行无新增孤儿进程。

### 2026-12-10（评审修复）：授权口径说明——用 `DBGMCP_AUTOSTART_GUI=0` 直接禁用 autostart

票面分诊原写「测试收尾收掉自己 autostart 的实例（收尾治理）」，实现改为直接禁用 autostart，理由：

- 它同时消掉两个问题：竞速源本身（子进程不再拉起 serve，id=2 的时序窗口不复存在）和 setsid 脱离的孤儿 serve（没有拉起就没有孤儿）——收尾治理只能兜孤儿这一个症状。
- 自动拉起的逻辑本身已有覆盖：`dbg-mcp` 的 autostart 测试用假拉起钉住了行为，cli 测试不需要再走一遍真子进程路径。
- 此口径是评审确认过的。
