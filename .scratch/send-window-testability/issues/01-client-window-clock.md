# 1: 客户端窗口循环可测化 + 窗口/超时不变量上测试

**Status:** resolved（2026-12-11）

**Spec:** `.scratch/send-window-testability/spec.md`

**What to build:** 给 `dbg-app/src/client.rs` 的分批续问循环引入可注入时钟，把「窗口必须小于调用超时」从注释升级为被测试钉住的不变量。

- 时钟缝：与核心审批门同款纪律（递 `now` 或最小 `Clock` trait，动工时定）；不引入第二个大抽象。
- 测试用例（vitest 风格的纯断言，真时钟退场）：
  - [x] 窗口到点：核心答「还在等」，续问带单号接着等，裁决后正常返回。
  - [x] 恰在续问发出瞬间核心断开：`RecvError::CoreGone` 冒出，不挂死、不吞错。
  - [x] 不变量破坏用例：窗口 ≥ 调用超时时显式失败（构造性用例或 debug_assert），证明「ASK_WINDOW < CALL_TIMEOUT」有测试守着。
- [x] `send` 与 `recv` 的分批问收拢成一处同型循环；`RecvError` 语义不变。
- [x] 现有 `cargo test -p dbg-app` 全绿；集成测试里依赖真时钟慢跑的审批用例可以留在原地不动（回归网）。

## Comments

- 时钟缝的最终形态：**决策核收拢 + 薄执行器**——窗口计算（`ask_window`）与回答三出口（`parse_answer`）抽成纯函数，时刻与回答递进来（ADR 0007 同款纪律），真时钟只活在 `send`/`recv` 的薄循环里。没往 `LocalClient` 里塞 Clock 字段：循环的决策是纯的，造 `Instant` 即可断言，不需要假 socket（那会是一个只有测试一个 adapter 的假想缝）。
- 不变量升级为 `const assert!`（常量一改直接编译不过）+ 一条会说话的运行期测试。
- `send`/`recv` 的「核心没了/业务错」两条手写出口收成 `call_typed`；顺带修掉一处：成功回答没带结果时原来 `expect` panic，现在按 `Reason` 冒错（MCP 服务不该因病理回答挂死）。
- 「窗口到点续问接着等、裁决后返回」的行为由 wire 层集成测试（`tests/approval_gate.rs`）慢跑兜底，原样保留当回归网；纯决策层用例钉竞态形状。
- 立票背景：架构评审候选 1（审批门编排抽离，ADR 0007）拷问时定下「外壳半边另开一票」。核心半边见 `dbg-app/src/approval_gate.rs` 与 ADR 0007。
- 2026-12-12：CI 失败实录（run 48815333050，`allow_class_exempts_until_cleared`）与本票同域——`testutil::instance_dir` 的唯一性靠 pid+纳秒时间戳，同进程 pid 相同，CI 容器时钟粒度粗时两个并行夹具拿到同一目录，`discovery::claim` 的 `create_new` 撞 `os error 17`。已在 `instance_dir` 里加进程内原子计数器修掉（唯一性不再依赖时钟分辨率），本地复跑全绿后重推 CI 验证。
