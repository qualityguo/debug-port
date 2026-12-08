# 29: gui_restart 工具

**What to build:** 旧版 `gui_restart` 工具搬齐：经 MCP 触发时，让当前实例走一遍和旧版一致的收尾再重新拉起界面外壳——收尾语义与关窗/空闲退出同路（接口侧票 18 的 `exit` 已落），拉起走票 30 的自动拉起路径（`serve` 模式核心，不开浏览器）。工具的参数、返回、错误文案照旧 `mcp/server.py`。方案点名补测：`gui_restart` 现有旧版零测试覆盖，本票必须有协议层测试（拉起动作可注入，假实现断言「收尾被调、拉起被调」）。

**Blocked by:** 27 (工具面), 30 (自动拉起路径).

**Status:** resolved（2026-12-08 维护者验收）

**Spec:** `.scratch/migration/spec.md` User Stories MCP 段；方案第 5 节 M5 三点不同的第二条（gui_restart 补测试）、附录 B.7「放弃标志置位后调用复位」行。先例：票 30 的可注入拉起。

- [x] `gui_restart` 工具上齐，协议对拍旧版
- [x] 协议层测试：收尾照 `exit` 同路（连接、记录文件、发现文件都收）+ 拉起被触发（假实现）各一条
- [x] 放弃标志复位语义一条（附录 B.7）
- [x] `just check` 全绿

## Comments

### 落档（2026-12-08）

**实现**（`crates/dbg-mcp/src/lib.rs` 接线 + 复用 `autostart.rs`）：

- `gui_restart` 无参数；返回形状照旧版 `mcp/server.py`：成功 `{"gui": true, "log": …}`，超时 `{"gui": false, "log": …, "note": "10s 内未见 GUI 套接字,详情查看 log;无显示环境(SSH 远程)无法拉起"}`（文案照旧）。等待上限旧版 10 秒、每 0.5 秒查一次，查的是发现文件（新版没有套接字）。
- 收尾与关窗/空闲退出/`exit` 同一条路：工具对当前实例调本地接口的 `exit` 方法，不写第二套收尾——连接断开、记录文件写完整、发现文件删掉都由那条路承担。
- 重新拉起走票 30 的自动拉起路径（`maybe_autostart`，`serve` 模式核心不开浏览器）：守卫顺序、拉起锁、等就绪全在里面。拉起动作可注入（接缝 5）：`DebugPortMcp::connect_with_restart` 收 `Option<autostart::Config>`（`Config` 补 `derive(Clone)`），生产在 `run_stdio` 里给 `production_config`，测试注入假拉起——`dbg-mcp` 本票测试零真子进程。
- 放弃标志复位（附录 B.7 第 6 条）：工具在收尾后、拉起前调 `WatchdogState::reset`；状态挂在服务上的共享 `Arc<Mutex<WatchdogState>>`（`watchdog()` 句柄），票 31 的循环本体持同一份。
- 等待循环的时钟走服务自己的注入时钟（`Clock`），测试拨表推进，不真等 10 秒。

**测试**（`crates/dbg-mcp/tests/tools.rs`，协议层内存客户端）3 条新增：

1. `gui_restart_tears_the_instance_down_through_the_exit_path`：真 `serve` 实例 + 真假板子，开记录落盘后调 `gui_restart`——拉起被触发一次（命令、日志路径对上）、发现文件没了、板子那头看到挂断（`wait_for_disconnect`）、记录文件完整不截断、超时返回 `gui=false` 带 note。
2. `gui_restart_without_an_instance_still_triggers_the_launch`：实例不在也不报「没有在运行」（旧版就是掉线后的手动手段）；假拉起把实例放进发现文件，等到并报 `gui=true` 带日志路径。
3. `gui_restart_resets_the_watchdog_gave_up_flag`：置位后调 `gui_restart`，标志清除。

另有工具清单两条断言 12→13 随动。

**验收**：`CARGO_INCREMENTAL=0 just check` 全绿（fmt、clippy -D warnings、workspace 测试、deny、前端类型检查/lint/vitest/构建、Playwright 59 条 e2e）。未遇票面提到的两处已知抖动。

**对拍旧版的偏差**（有意为之）：

- 旧版 GUI 已在跑时直接返回 `{"gui": true, "note": "GUI 已在运行,无需重启"}` 不重启；票面明确新版语义是「让当前实例走一遍收尾再重新拉起」，故无条件重启，该早退分支不保留。
- 旧版等就绪查套接字、新版查发现文件（票 30 同款替代），note 文案仍照旧原文保留。

## Notes

- 不拉真子进程：协议层测试一律用注入的假拉起，真实拉起只在票 32 的人工注册流程里验。
