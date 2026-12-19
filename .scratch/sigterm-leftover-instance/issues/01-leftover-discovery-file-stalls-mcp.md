# kill 后残留发现文件：MCP 懒重连连死地址、看门狗放弃后无人拉起

Type: task
Status: resolved（2026-12-19，修复方向二选一按「都做」落地）
Spec: 无（单条任务票，实测量录）
日期：2026-12-11。实测于 single-instance 落地后的实例重启操作（`kill` serve → 起新实例）。

## 现象（2026-12-11 实录）

1. `kill`（SIGTERM）掉 serve 后，发现文件 `instance.json` **没有**被收尾删掉（pid 已死、文件还在，地址指向已死的 44499）。
2. MCP 懒重连读到的就是这份死文件：连续两次调用报「本地接口没有回答，实例可能已经退出」。
3. 看门狗（autostart）此前已连败 3 次放弃，**自动拉起不会再触发**——此时没有任何机制能恢复，只能人工删文件 + 人工起 serve。

## 修复方向（二选一或都做）

1. **serve 捕获 SIGTERM 走优雅收尾**：与核心正常退出同一条路（监督任务删发现文件）。残留源头消灭在这里。
2. **懒重连对死文件自愈**：`ensure_client` 读到目标文件但 `is_alive` 为假（含僵尸判断）时，先删掉/接管这份过期文件，再触发一次 autostart（或直接重试拉起）。看门狗放弃标志也该在这条路上复位。

## Acceptance

- [x] SIGTERM 后发现文件被删（或懒重连能自愈死文件），MCP 在「杀实例 → 再调工具」的场景下自动恢复，不需要人工删文件。
- [x] 看门狗放弃后存在一条复位/重试路径，人工起新实例或自愈路径能接上。

## Comments

- **2026-12-19 实现（两个方向都做了）**：
  - **方向一（serve 收尾）**：SIGTERM 的残留源头。`main.rs` 的 `run` 原先只接 `ctrl_c`（SIGINT 走 `instance.shutdown()` 收尾），SIGTERM 缺席——默认信号直接掐死进程，发现文件没人删。修法：SIGTERM 与 Ctrl+C 并进同一条 `select!`，都走 `instance.shutdown()`（核心退出 → 监督任务停接口、删发现文件）。集成测试 `tests/cli.rs` 增 `serve_exits_on_sigterm_and_removes_the_discovery_file`（真二进制 + 真信号 + 文件存在性前后断言）。
  - **方向二（懒重连自愈）**：`kill -9`/崩溃类残留的兜底。实现时发现比票面记录更深一层：`discovery::read_instance` 对死文件返回 `None`（`read_slot` 后 `.filter(is_alive)`），死文件对懒重连是**隐身**的——`ensure_client` 走「没找到发现文件」分支，永远摸不到那份残留，摘文件的逻辑挂在活文件路径上根本不会触发。修法：`discovery` 增 `read_stale`（文件在、主人死了才 Some），`ensure_client` 显式认领死文件——摘掉、触发一次 `maybe_autostart`（配了自拉起才等 2 秒就绪窗）、复位看门狗放弃标志。
  - **测试**：`dbg-mcp` 单测两张——`懒重连对死文件自愈_摘过期文件_复位放弃标志`（无自拉起：文件被摘、放弃标志复位、报错如旧）、`懒重连对死文件自愈_触发拉起后接上新实例`（假 launcher 写回活实例信息：这一把调用直接接上，`pages` 可用）。
  - **附带核实**：`zombie-instance-alive/01`（is_alive 把僵尸算活着）已在 2026-12-08 resolved（`InstanceInfo::is_alive` 读 `/proc/<pid>/stat`，状态 `Z` 视为死）——本票的死文件判定直接踩在这份实现上，`read_stale` 无需另处理僵尸。


- 2026-12-11：single-instance 评审已知边缘「懒重连到同名文件的新进程不清帧记忆」与本票同域，修复时一并核对。
