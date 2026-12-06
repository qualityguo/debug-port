# 03: 量吞吐、核对 vt100、依赖选型定稿

**What to build:** 拿到 M0 关卡的数字并写进迁移方案。在真实浏览器里，SSH 中 `cat` 一个 20 MB 的文件，记录字节流有没有缺口、持续吞吐量、按键回显在空闲和大量输出时各是多少。用同一条字节流喂 vt100 和 xterm.js，比对屏幕内容，判断 vt100 够不够用。据此把依赖选型定稿。没过关就按方案的退路顺序处理，把经过和结论记下来。

**Blocked by:** 01 (工作区骨架 + 最小核心), 02 (最小前端 + 最小 MCP).

**Status:** ready-for-human

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M0 的第 6、8 步和关卡。

- [x] 测量可以重复：一条命令生成 20 MB 的测试数据，一条命令跑测量。（数据由 `scripts/measure.mjs` 内部生成；`just measure` 一条命令起全套，两遍数字一致）
- [x] 前端的字节流传输层能报告收到的字节数、缺口次数和按键到回显的延迟。（cc5aa58 的 ByteStreamStats 加量测页面里的计数连接：帧、字节、缺口；回显靠 DOM 轮询）
- [x] 三个数连同测量环境（浏览器及版本、WSL 的网络模式）写进方案：缺口次数，目标 0；持续吞吐，目标不低于 5 MB/s；按键回显延迟，目标空闲时不超过 50 毫秒、大量输出期间不超过 200 毫秒。（环境是原生 Linux 无 WSL，浏览器 Edge 151.0.4129.86；数字见方案 M0 关卡一节）
- [x] 伪终端回环和 MCP 两项关卡各有一条证据，引用 01、02 的结果。（伪终端回环：`crates/dbg-transport/tests/` serial 3 + ssh 4 条，01 记录；MCP：`crates/dbg-mcp/tests/tools.rs`，02 记录。今天的 `just check` 里都绿）
- [x] vt100 的结论：喂含全屏程序、256 色、宽字符的字节流，vt100 给出的屏幕和 xterm.js 显示的是否一致，够不够用。（一致：24 行文本和 42 个颜色格 0 差异，够用；流里含 vim/htop 式的备用屏幕缓冲进出，退出后主屏恢复两边一致；`just screen-compare`）
- [x] 依赖选型定稿写进方案附录 D：SSH 用 russh 还是 ssh2，终端仿真用 vt100 还是换，类型导出用 ts-rs 还是 specta。（russh 0.66.1、vt100 0.18.1、ts-rs 11，三条都在附录 D 打了定稿标记）
- [x] 结论三选一写进方案：过关；走退路后过关，退路依次是 russh 换 ssh2、WebSocket 换 Tauri 的二进制通道；止损，停止迁移，回到 Python 版加严格类型检查。（过关，退路没用上）
- [ ] 过关时打标签 `m0-gate`，按方案约定推送；这是首次推送，推之前跟维护者确认。（等维护者确认）

## Notes

- 终端这一关连退路也过不了就止损，不硬撑。
- 过关之后再拆 M1 的 ticket。

## Comments

**2026-12-06 量测完成，过关，待维护者验收。** 环境换了主机：从 WSL 搬到日常 Linux 主机，`scripts/measure.mjs` 相应从「调 Windows 的无头 Chrome」改成「调本机的无头 Edge」（`/usr/bin/microsoft-edge`，资料目录放临时目录，进程归脚本管，删掉了 PowerShell 的清理路子）。数字和 vt100 比对的结论都写进了方案 M0 关卡一节；russh / vt100 / ts-rs 三条选型在附录 D 打了定稿标记。

这一段顺手修的三件事：

- `just check` 在这台机上暴露了一个竞态：`static_ui.rs` 三条并行测试共用真实的 `$XDG_RUNTIME_DIR/debug-port` 抢槽位（`5e80a9c`：测试用临时目录 + `claim()` 写撞时让格重试，`9fcdbb9`：帮手收进 `dbg-app::testutil`）。WSL 的慢盘把申请错开了，所以以前没炸。
- 量测脚本的收尾原来等「字节停稳」，但假板子每 2 秒报时，字节永远在涨，脚本根本跑不完（旧机器上从没跑到过这一步，所以没暴露）。改成页面计数器记猝发段末帧，吞吐只算洪流窗口。
- vt100 比对的新基建：`examples/vt100_screen`（印屏幕和颜色网格）+ `scripts/screen_compare.mjs`（生成 ANSI 流、无头 Edge 里 xterm.js 吃同一条流、逐行比对），`just screen-compare` 一条命令。

**遗留一件事**：打标签 `m0-gate` 和首次推送都做完了本地部分（标签已打在过关的提交上），推送 `origin` 等维护者点头。

**2026-12-06 维护者确认两件事**：方案「运行环境」一行改成本机 Linux（迁离 WSL）追认；`m0-gate` 标签和首次推送放行。M1 的 ticket 先不拆，等维护者发话。
