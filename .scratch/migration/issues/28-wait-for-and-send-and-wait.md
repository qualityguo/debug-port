# 28: wait_for / send_and_wait：接上 OSC 3008 帧等待

**What to build:** 票 06 已把等待判定做成纯状态机（喂文本和时间就能测），本票把它接进 `dbg-mcp` 的 `wait_for` 与 `send_and_wait` 两个工具，语义照旧版 `_gui_wait`：发送后 1.5 秒宽限期内认领起始帧（`type=command`），帧开着时不做 idle 停稳；正则 pattern（`(?m)` 对齐 `re.M`）命中提前返回；帧结束是权威边界，带 exit 退出码；超时带末尾 1500 字符的 `recent_tail`。记忆集合（uuid 防旧帧重复认领，上限 1024 清空）照票 06 的解析层。行为修正一处（附录 C 第 3 条）：字面量模式和帧边界同生效——设备有 shell 集成时，帧输出里出现该字面量也按命中返回，不再因为「帧没结束」报未命中。回退路径照旧：宽限期内没见到命令帧起始 = 设备没有 shell 集成，回退到正则/字面量匹配或 idle 停稳判定。

**Blocked by:** 27 (工具面与 recv 语义), 06 (纯状态机本体).

**Status:** resolved（2026-12-08 维护者验收）

**Spec:** `.scratch/migration/spec.md` User Stories MCP 段；方案第 5 节 M5 原文、附录 A.2 的 `_OSC_GRACE` 表、附录 C 第 3 条。先例：票 06 的状态机测试形状。

- [x] `wait_for` / `send_and_wait` 接上状态机：认领窗口、帧边界权威、退出码、`recent_tail` 各有协议层测试
- [x] 正则提前返回（pattern 命中不等帧结束）一条
- [x] 字面量 + 帧边界同生效（C 第 3 条行为修正）一条：帧输出里出现字面量即命中
- [x] 回退路径：无 shell 集成时走正则/字面量或 idle 停稳，一条
- [x] 记忆集合：旧帧不重复认领、超 1024 清空（解析层已有钉子则注明去处）
- [x] `just check` 全绿

## Notes

- 时间驱动的判定在工具层用注入时钟测（状态机本身吃文本和时间，接缝不变），不 sleep。
- `send_and_wait` 的 send 半边复用票 27 的 `send` 路径，不另写发送逻辑。

## Comments

### 2026-12-08（票 28 落地）

**落了什么**

- `dbg-mcp` 新增 `wait_for`、`send_and_wait` 两个工具（`src/lib.rs`），轮询 recv 喂票 06 的纯状态机（`dbg_core::osc::WaitMachine`），判定语义照旧版 `_gui_wait`：1.5s 宽限期内认领 `type=command` 起始帧、帧开着不做 idle 停稳、正则（`(?m)`）提前返回、帧结束权威带 exit、超时带 1500 字符 `recent_tail`。
- 新缝 `src/clock.rs`：`Clock::Real`（生产，单调真钟）/ `Clock::Fake(FakeClock)`（测试拨表推进，watch 频道不丢拍）。时间驱动的判定全部注入假钟测，不 sleep 等判定；`send_and_wait` 的 send 半边复用票 27 的 `send` 路径。
- 帧记忆每页面一份（`_FRAME_SEEN` 的位置），跨等待调用共享；`send_and_wait` 发送前照旧版排空残留并把其中 uuid 记入记忆。

**逐条对拍（协议层测试 `tests/wait.rs`，内存客户端 + 假钟 + SSH 假板子）**

- 帧边界权威 + 退出码：`frame_end_is_the_authoritative_boundary_with_exit_code`——起始帧先到认领，结束帧后到即收场，`frame=true`、`exit=success`、`match=READY`。
- 正则提前返回：`a_regex_hit_returns_early_while_the_frame_is_still_open`——帧开着时 pattern 命中立即返回，带「提前返回」提示、无 `frame` 字段。
- 字面量 + 帧边界同生效（附录 C 第 3 条）：`a_literal_pattern_hits_inside_frame_output_before_the_frame_ends`——帧输出里出现字面量即命中返回，不再报未命中；字面量分支不带提示（照旧版）。
- 回退路径：`without_shell_integration_the_pattern_still_matches_after_the_grace_window`——数据在宽限期（假钟 1.5s）后才来且无帧标记，pattern 照样命中、无帧提示。
- 超时 + recent_tail：`timeout_returns_a_capped_recent_tail_and_notes_the_open_frame`——`matched=false`、`recent_tail` 恰 1500 字符、帧开着带「下次调用跳过本帧」提示。
- 记忆集合（协议层钉子）：`a_frame_already_in_memory_is_not_adopted_again`——超时留下的帧 uuid，下一轮同 uuid 整条重现不被认领完成（`frame` 字段缺席）。uuid 记忆本体与 1024 清空的钉子在 dbg-core：`crates/dbg-core/tests/osc.rs::the_memory_capped_at_1024_clears` 及 FrameMemory 各条。
- send_and_wait：`send_and_wait_sends_then_settles_on_the_frame_boundary`——板子真收到 `ls\r`（send 半边走票 27 路径），帧结束即命中（`frame_success_on_end`）。
- 无实例：`wait_for_without_an_instance_says_why`——报「没有在运行」。

**Gate**

- `CARGO_INCREMENTAL=0 just check`：fmt / clippy / cargo test --workspace（全部绿，dbg-mcp 15+8）/ deny / ui 各项绿；e2e 55 过 1 颗（sr.spec.ts 字符集 GBK/UTF8，重跑单条即过——既有抖动，与本票无关，重跑证据在验收记录）。
- 一处测试设计注记：起始帧与结束帧同轮喂进时 pattern 判定先赢（旧版 `_gui_wait` 同构行为），故帧权威测试把两段分开两轮喂。
