# 30: 自动拉起 + 拉起锁

**What to build:** 旧版 `mcp/gui_autostart.py` 的自动拉起搬进 `dbg-mcp`，拉起的是 `serve` 模式的核心，不开浏览器。守卫顺序照旧：开关关着返回 → 已有活着实例返回 → 没有显示器跳过 → 拿不到锁返回 → 才拉起。开关与命令：`DBGMCP_AUTOSTART_GUI` 默认开（`0`/`false`/`no`/`off` 关），`DBGMCP_GUI_CMD` 可自定义；实例发现走 M3 定稿的发现文件（槽位探测，`DEBUG_ASSISTANT_GUI_SOCK` 不再使用）。拉起锁按附录 C 第 10 条修正：权限 `0600`、内容写进程号、释放时校验归属（不是自己的不删）、`LOCK_STALE_SECONDS` 20 秒过期接管。等就绪 `READY_TIMEOUT` 15 秒、每 0.5 秒查一次（查发现文件而非套接字）。子进程照旧版姿态：脱离会话组、stdin 接空设备、stdout/err 写 `DBGMCP_LOG_DIR` 下的 `gui-autostart.log`。方案三点不同的第三条：**拉起动作做成可注入的**——测试用假实现替换真实子进程，不再有拉起真实界面的风险（附录 C 第 9 条的隐患在新版结构下不存在，但仍按此约束写测试）。

**Blocked by:** 27 (dbg-mcp 工具壳与发现已有).

**Status:** resolved（2026-12-08 维护者验收）

**Spec:** `.scratch/migration/spec.md` Solution「自动拉起与看门狗」；方案第 5 节 M5 三点不同第三条、附录 A.2 `gui_autostart` 常量表、附录 B.7 纯逻辑向量、附录 C 第 9、10 条。先例：M3 发现文件的槽位测试（`discovery.rs`）。

- [x] 附录 B.7 纯逻辑向量逐条落在单元测试（开关解析、命令两段、显示器判定、放弃标志复位）
- [x] 守卫顺序五步各一条（假实现，不起真进程）
- [x] 拉起锁：权限 0600、进程号内容、归属校验、20 秒过期接管——各一条集成测试
- [x] 等就绪：发现文件出现即返回、超时报错——注入时钟，不真等 15 秒
- [x] 拉起动作可注入：`dbg-mcp` 全部拉起测试零真子进程
- [x] `just check` 全绿

## Comments

### 落档（2026-12-08）

**锁路径定稿**：`<实例目录>/gui-autostart.lock`。实例目录照 M3 约定：`$XDG_RUNTIME_DIR/debug-port`，没有运行时目录落 `/tmp/debug-port-<uid>`，`DEBUG_PORT_INSTANCE_DIR` 可整体改（`dbg_app::discovery::default_dir`）。旧版语义（每用户一份独占锁）保持：锁在新版实例目录下，用户隔离由目录承担。

**实现**（`crates/dbg-mcp/src/autostart.rs` + 接线 `run_stdio`）：

- 守卫顺序照旧版五步，每步一个 `Outcome`：`Disabled → InstanceAlive → NoDisplay → LockBusy → Launched`。实例发现走 `discovery::find_alive` 槽位探测，`DEBUG_ASSISTANT_GUI_SOCK` 不读。
- 拉起锁按附录 C 第 10 条修正：`create_new` + `0600`、内容写进程号、`release_lock` 只删内容进程号等于本进程的锁、超龄 20 秒（`LOCK_STALE_SECONDS`，比对 mtime）删掉重抢。
- 等就绪 `READY_TIMEOUT` 15 秒、每 0.5 秒查一次发现文件；时钟和 sleep 都是注入的（`Config.now`/`Config.sleep`），测试用假钟零真实等待。
- 拉起动作可注入（`Config.launch`，接缝 5）：全部测试用假实现记录调用，零真子进程。生产实现子进程照旧版姿态：`setsid` 脱会话、stdin 接空设备、stdout/err 追加进 `$DBGMCP_LOG_DIR/gui-autostart.log`（默认 `/tmp/dbg-mcp`）。
- `run_stdio` 起后台线程跑拉起（照旧版不阻塞 MCP 握手），`NO_INSTANCE` 的话术同步改掉 M0 的占位。
- 看门狗的放弃标志状态和复位先立在此模块（`WatchdogState`，附录 B.7 第 6 条向量），循环本体归票 32。

**测试**（附录 B.7 一条不落 + 票面清单逐条）：

- 单元 7 条：开关未设默认开、`0`/`false`/`no`/`off`（含大小写与空白）关、`sleep 30` 拆两段（另加引号整词对齐 shlex）、`DISPLAY=:0` 可拉起、两个变量都没有跳过、放弃标志复位、引号空白整词。
- 集成 13 条：守卫顺序五步各一条 + 自定义命令 + 锁四条（0600、进程号内容、归属校验——别人的锁不删不报成功、20 秒过期接管与新鲜锁不动）+ 等就绪三条（出现即返回零真等、超时 30 次轮询后报未就绪、拉起后锁释放）。
- `dbg-mcp` 拉起相关测试全部走假拉起和注入时钟，一条真子进程都没起。

**验收**：合并 m5-integration（fa35567）后 `CARGO_INCREMENTAL=0 just check` 全绿（fmt、clippy、workspace 测试、deny、前端类型检查/lint/测试/构建、Playwright 59 条 e2e）。

### 更正（2026-12-08）

上文「循环本体归票 32」系笔误：看门狗循环本体归票 31（`31-watchdog-and-zombie-reaping.md`），票 32 是 M5 收口。

## Notes

- 锁路径常量照旧版语义，落到新版实例目录约定下；具体路径定稿写进本票 Comments。
- 「没有显示器就跳过」在 Linux 下以 `DISPLAY` / `WAYLAND_DISPLAY` 判定，照附录 B.7。
