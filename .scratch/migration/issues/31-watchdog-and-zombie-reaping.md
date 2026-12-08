# 31: 看门狗 + 僵尸进程回收

**What to build:** 看门狗循环搬齐并按方案三点不同的第一条修正：**连续 3 次重拉失败才放弃**（`WATCHDOG_MAX_FAILURES`，旧版失败一次就放弃、常量从未被读——附录 C 第 1 条），巡检间隔 5 秒，成功一次清零连败计数。巡检语义照旧：实例活着就什么都不做；死了就重走票 30 的拉起路径（守卫顺序、锁、等就绪全走）；放弃后置放弃标志，`gui_restart`（票 29）能复位它。僵尸进程回收：重拉时对上一具子进程 wait 收尸，不留活死进程。方案点名补测：看门狗循环旧版零测试，本票必须有测试（拉起可注入，注入时钟驱动循环，不真等 5 秒）。

**Blocked by:** 30 (自动拉起 + 拉起锁).

**Status:** ready-for-human

**Spec:** `.scratch/migration/spec.md` Solution「自动拉起与看门狗」；方案第 5 节 M5 三点不同第一、二条、附录 A.2 看门狗常量表、附录 C 第 1 条。先例：票 30 的假实现与注入时钟。

- [x] 看门狗循环：连败 1、2 次继续重拉，第 3 次放弃置标志——注入时钟一条贯通
- [x] 成功一次清零连败计数一条
- [x] 放弃标志与 `gui_restart` 复位的衔接一条（与票 29 共用测试或互相引用）
- [x] 僵尸回收：重拉前收尸有测试（假实现记录 wait 被调）
- [x] `just check` 全绿

## Comments

### 落档（2026-12-08）

**实现**（`crates/dbg-mcp/src/autostart.rs` 看门狗一节 + `run_stdio` 接线）：

- 常量照搬附录 A.2：`WATCHDOG_INTERVAL` 5 秒、`WATCHDOG_MAX_FAILURES` 3 次。
- **连败计数（附录 C 第 1 条修正）**：`WatchdogState` 扩成 `gave_up` + `seen_live` + `consecutive_failures`。巡检一步（`watchdog_tick`）：实例活着什么都不做并清零连败；死着时——从未见过实例活着（交给启动时的一次性拉起）或已放弃，不动；否则重走票 30 的完整拉起路径（`maybe_autostart`：守卫顺序、锁、等就绪全复用），重拉完查发现文件算成败（照旧版 `_respawn_once` 的判定）。失败计数加一，第 3 次才置放弃标志；成功一次清零。旧版是失败一次就放弃、常量从未被读——已修正。
- **僵尸回收**：`Reaper` 攥着最近一次拉起的子进程，掉线重拉前先 `wait` 收尸再重拉，不留活死进程。生产的拉起动作用 `watchdog_launcher`（与 `real_launcher` 同一套子进程姿态，但把 `Child` 记进回收器）；`real_launcher` 拆出 `real_spawn` 复用，行为不变。
- **时钟注入**：`run_watchdog` 的 `sleep` 可注入，测试拨假表推进，循环跑再多轮没有一处真实 5 秒等待。每步巡检各拿一次状态锁，`gui_restart` 在巡检间隙能进来复位。
- **复位钩子衔接**（与票 29）：`run_stdio` 里看门狗循环与 `DebugPortMcp` 共用服务里的同一份 `WatchdogState`（`watchdog()` 句柄），`gui_restart` 手动拉起后 `reset()` 清放弃标志和连败计数，自动自愈恢复。
- 循环用的状态就是票 30 立的 `WatchdogState`：`gave_up` 字段、`reset()` 语义保留，只扩了字段。

**测试**（`crates/dbg-mcp/tests/watchdog.rs` 7 条 + 单元 2 条，接缝 5 全注入，零真子进程）：

- 贯通一条：见活→连败 1、2 次继续重拉，第 3 次放弃置标志，放弃后再巡检四轮不再重拉（重拉恰好 3 次、收尸恰好 3 次）。
- 成功清零一条：失败×2、成功×1（清零）、再失败×3 才放弃——计数若不清零会在第 4 次整体失败提前放弃，断言重拉恰好 6 次。
- 复位衔接一条：连败 3 次放弃后 `reset()` 清标志和计数，下一轮掉线巡检恢复重拉（重拉第 4 次成功、不再放弃）。
- 僵尸回收一条：每轮都是「收尸→重拉」的顺序，假实现记录两类调用的次数与先后。
- 巡检守卫两条：从未见过实例活着不重拉（交给一次性拉起）、实例活着什么都不做。
- 常量一条：间隔 5 秒、上限 3 次照搬。
- 单元：`reset()` 连败计数一起清、回收器空手收尸不出岔子（不配真子进程测试——本票测试零真子进程是票面约束）。

**验收**：合并 m5-integration（1643325，票 29 已落）解决 `lib.rs` 冲突后，`CARGO_INCREMENTAL=0 just check` 全绿——fmt、clippy、workspace 测试全过（dbg-mcp 55 条），Playwright 59 条 e2e 全过，未碰已知两处负载性 flake。

### 冲突记录（与票 29 并行）

票 29 在 `DebugPortMcp` 里加了 `watchdog()` 句柄和 `restart` 编排，与本票 `run_stdio` 的看门狗接线冲突。解决：保留两边特性——`gui_restart` 仍走它的 `restart` 配置与复位；本票的 `spawn_watchdog` 改用服务里那一份 `WatchdogState`（`service.watchdog()`），两个入口复位/放弃的是同一份状态，语义正好是票面要的衔接。初始一次性拉起的配置换成 `watchdog_launcher`，让首拉子进程也进回收器。

## Notes

- 这是方案「补测旧测试没覆盖的行为」清单里的两项（看门狗循环、gui_restart），验收时证据引用到这里。
