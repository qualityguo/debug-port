# 3: MCP 统一「带重绑的调用」入口（C5）

**Blocked by:** 无（与票 02 可并行；与 `.scratch/cli-test-isolation/issues/01` 协同排期——谁先动工谁顺手）

**Status:** resolved（2026-12-10，分支 arch-deepening-mcp-03，commit 699c952）

**Spec:** `.scratch/arch-deepening/spec.md`（决定 3）

**What to build:** 在 `crates/dbg-mcp` 立一个「带重绑的调用」深模块，收拢三处手写的「连接层失败→rebind→重试」，失败判别改结构标志。

- 新入口（暂名 `call_with_rebind`）泛型收拢三处同型逻辑：`call()`（lib.rs ≈:342）、`recv` 工具的手写路径（≈:420，它要类型化返回所以没走 call，本票让泛型入口容纳这个分叉）、`wait.rs` 的 `recv_raw`（≈:40）。
- **文案哨兵退场**：三处都比对 `core_gone().error` 的中文文案（wait.rs:58 是手抄字符串）。改用结构标志——给这类连接层失败回答一个可编程判别的标记（错误码字段或枚举适配器），比标志不比文案。核心侧 `core_gone()` 保持函数化返回，可在 Response 上加判别用字段。
- 顺带消掉跨模块泄漏：`NO_INSTANCE`（lib.rs ≈:31）复合文案里的 autostart 诊断知识（`DBGMCP_AUTOSTART_GUI` 开关名、gui-autostart.log 路径）改为从 autostart 模块取，autostart 改名不再要求 lib.rs 同步。
- MCP 13 工具的外部行为与文案语义不变（对 agent 的回答照旧可读）；重绑重试一次的口径照旧。

## Acceptance

- [x] dbg-mcp 内 grep 不到 `core_gone().error` 的字符串相等比较。
- [x] 单测：连接层失败→重绑→重试成功、重绑后仍失败、业务失败不触发重绑（仿 autostart 注入风格，零真子进程）。
- [x] NO_INSTANCE 文案的开关名/日志路径来自 autostart 模块（改一处即全局一致，测试钉住）。
- [x] `cargo test -p dbg-mcp` 全绿；cli 测试隔离竞态票若已动工，其场景复跑不回退。

## Comments

- 分支与两 commit：699c952（主体）、d3c541b（并入集成 tip）。
- 修法——`rebind.rs` 泛型入口三动作全注入；`CallFailure`/`RebindOutcome` 枚举；三处手写副本（`call`、`recv` 工具、`wait::recv_raw`）退场。
- 结构标志——dbg-core `Response` 加 `code` 字段（`CODE_CORE_GONE`，核心从不设、wire 形状不变、generated 已 regen）+ dbg-app `is_core_gone()` + `LocalClient::recv` 改 `RecvError` 枚举适配器；dbg-mcp 内已无 `core_gone().error` 字符串比较。
- NO_INSTANCE——`SWITCH_ENV`/`LOG_FILE_NAME` 常量立 autostart，`no_instance_note()` 从那取。
- 测试数字：`just quick` 全绿（fmt/clippy/ui-typecheck/ui-lint 过），dbg-mcp 69：lib 15 + 集成 54，含 6 条新钉子；vitest 156（19 文件）。Rust workspace 其余目标全绿；cli `mcp_lists_its_tools_over_stdio_and_says_why_a_call_fails` 并发下间歇红一次，单跑绿（同 cli-test-isolation/01 分诊中，未修遵票面）。
- 偏离——TDD 途中自造死锁一次（MutexGuard 临时值跨 `.await` 自锁，取值先绑局部量修掉，钉子测试随票）。
- **（2026-12-10 评审追记）帧/信封两层的显式说明**：票 03 给 `Response` 加 `code` 字段与票 01/05「wire 帧格式一字不动」存在跨票张力，追记如下——帧（frame，流字节寻址的格式）与信封（envelope，JSON-RPC 式的回答外壳）是两层；「寻址照旧」约束的是帧层，帧格式未动。信封加 `code` 是 optional + `skip_serializing_if` 的向后兼容扩展：核心从不设它，旧客户端读到的是没有该字段的回答，形状对它们不可见地变了（多一个可有可无的键）。维护者 2026-12-10 评审知悉并保留此扩展。
