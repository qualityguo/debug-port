# 30: 自动拉起 + 拉起锁

**What to build:** 旧版 `mcp/gui_autostart.py` 的自动拉起搬进 `dbg-mcp`，拉起的是 `serve` 模式的核心，不开浏览器。守卫顺序照旧：开关关着返回 → 已有活着实例返回 → 没有显示器跳过 → 拿不到锁返回 → 才拉起。开关与命令：`DBGMCP_AUTOSTART_GUI` 默认开（`0`/`false`/`no`/`off` 关），`DBGMCP_GUI_CMD` 可自定义；实例发现走 M3 定稿的发现文件（槽位探测，`DEBUG_ASSISTANT_GUI_SOCK` 不再使用）。拉起锁按附录 C 第 10 条修正：权限 `0600`、内容写进程号、释放时校验归属（不是自己的不删）、`LOCK_STALE_SECONDS` 20 秒过期接管。等就绪 `READY_TIMEOUT` 15 秒、每 0.5 秒查一次（查发现文件而非套接字）。子进程照旧版姿态：脱离会话组、stdin 接空设备、stdout/err 写 `DBGMCP_LOG_DIR` 下的 `gui-autostart.log`。方案三点不同的第三条：**拉起动作做成可注入的**——测试用假实现替换真实子进程，不再有拉起真实界面的风险（附录 C 第 9 条的隐患在新版结构下不存在，但仍按此约束写测试）。

**Blocked by:** 27 (dbg-mcp 工具壳与发现已有).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md` Solution「自动拉起与看门狗」；方案第 5 节 M5 三点不同第三条、附录 A.2 `gui_autostart` 常量表、附录 B.7 纯逻辑向量、附录 C 第 9、10 条。先例：M3 发现文件的槽位测试（`discovery.rs`）。

- [ ] 附录 B.7 纯逻辑向量逐条落在单元测试（开关解析、命令两段、显示器判定、放弃标志复位）
- [ ] 守卫顺序五步各一条（假实现，不起真进程）
- [ ] 拉起锁：权限 0600、进程号内容、归属校验、20 秒过期接管——各一条集成测试
- [ ] 等就绪：发现文件出现即返回、超时报错——注入时钟，不真等 15 秒
- [ ] 拉起动作可注入：`dbg-mcp` 全部拉起测试零真子进程
- [ ] `just check` 全绿

## Notes

- 锁路径常量照旧版语义，落到新版实例目录约定下；具体路径定稿写进本票 Comments。
- 「没有显示器就跳过」在 Linux 下以 `DISPLAY` / `WAYLAND_DISPLAY` 判定，照附录 B.7。
