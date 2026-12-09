# 3: MCP 统一「带重绑的调用」入口（C5）

**Blocked by:** 无（与票 02 可并行；与 `.scratch/cli-test-isolation/issues/01` 协同排期——谁先动工谁顺手）

**Status:** ready-for-agent

**Spec:** `.scratch/arch-deepening/spec.md`（决定 3）

**What to build:** 在 `crates/dbg-mcp` 立一个「带重绑的调用」深模块，收拢三处手写的「连接层失败→rebind→重试」，失败判别改结构标志。

- 新入口（暂名 `call_with_rebind`）泛型收拢三处同型逻辑：`call()`（lib.rs ≈:342）、`recv` 工具的手写路径（≈:420，它要类型化返回所以没走 call，本票让泛型入口容纳这个分叉）、`wait.rs` 的 `recv_raw`（≈:40）。
- **文案哨兵退场**：三处都比对 `core_gone().error` 的中文文案（wait.rs:58 是手抄字符串）。改用结构标志——给这类连接层失败回答一个可编程判别的标记（错误码字段或枚举适配器），比标志不比文案。核心侧 `core_gone()` 保持函数化返回，可在 Response 上加判别用字段。
- 顺带消掉跨模块泄漏：`NO_INSTANCE`（lib.rs ≈:31）复合文案里的 autostart 诊断知识（`DBGMCP_AUTOSTART_GUI` 开关名、gui-autostart.log 路径）改为从 autostart 模块取，autostart 改名不再要求 lib.rs 同步。
- MCP 13 工具的外部行为与文案语义不变（对 agent 的回答照旧可读）；重绑重试一次的口径照旧。

## Acceptance

- [ ] dbg-mcp 内 grep 不到 `core_gone().error` 的字符串相等比较。
- [ ] 单测：连接层失败→重绑→重试成功、重绑后仍失败、业务失败不触发重绑（仿 autostart 注入风格，零真子进程）。
- [ ] NO_INSTANCE 文案的开关名/日志路径来自 autostart 模块（改一处即全局一致，测试钉住）。
- [ ] `cargo test -p dbg-mcp` 全绿；cli 测试隔离竞态票若已动工，其场景复跑不回退。
