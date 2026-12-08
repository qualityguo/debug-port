# 32: m5-gate：协议层对拍与真实注册流程收口

**What to build:** M5 的收口票。不做新功能：跑齐方案 M5 段的三道关卡，确认接口回归与量测不退化，打标签。关卡原文：MCP 检查器列出 13 个工具；协议层测试覆盖 `test_mcp_server.py` 的全部断言；在 OpenCode 和 VS Code 里各注册一次，各走通一遍完整调试流程。

**Blocked by:** 26 (PageInfo 读回), 27, 28, 29, 30, 31.

**Status:** resolved（2026-12-08 维护者验收）

**Spec:** `.scratch/migration/spec.md` Testing Decisions；方案第 5 节 M5 关卡原文。对照先例：票 24 的四道关卡与映射总表格式、票 17 的断言归属表。

- [x] 映射总表落在本票 Comments：附录 A.2 里 `test_mcp_server.py` 的断言逐条 → `dbg-mcp` 协议层测试名；`test_gui_autostart.py` 纯逻辑/系统 IO 断言 → 票 30/31 的测试名
- [x] 关卡一：`CARGO_INCREMENTAL=0 just check` 全绿
- [x] 关卡二：MCP 检查器列出 13 个工具，截图/清单记 Comments（检查器未装，按票 24 先例用等价协议层证明：tools/list 断言测试 + 原始 JSON-RPC 交换实录）
- [x] 关卡三：OpenCode 注册走通完整调试流程一遍（transport_open → send_and_wait → screen → log_export），VS Code 同样一遍；经过记 Comments（走真板子或回环均可，如实记环境——本次走 SSH 假板子回环；VS Code 一项**维护者决定 wontfix（2026-12-08）：日常 AI 侧为 OpenCode 且已走通，可移植性已由 OpenCode 走通 + 协议层对拍覆盖，注册写法留在 Comments 备将来换客户端用**）
- [x] 关卡四：接口回归——M3/M4 的接缝测试照旧全绿；`CARGO_INCREMENTAL=0 just measure` 复跑，M0 关卡数字不退化
- [x] `board_info` 经 MCP 工具复验一条（票 07 Notes 留给 M5 的复验）
- [x] `m5-gate` 标签打在收口提交上；推送前跟维护者确认（2026-12-08 维护者确认推送，标签打在 2b5cf7b）
- [x] `just check` 全绿

## Notes

- 关卡判据照方案 M5 段原文，不降低；注册流程里发现的问题当普通缺陷开新票修，不塞进收口票。
- 人工注册是唯一碰真子进程的地方，协议层测试仍零真子进程。

## Comments

**2026-12-08 维护者收尾决定。** VS Code 注册 + 完整流程**保留待后续实现**，不阻塞 m5-gate：本机 VS Code 1.133.0 缺 Copilot Chat 扩展，MCP 入口不存在（Comments 里的做法留着补走时用）。OpenCode 一侧已走通。M5 其余三道关卡与量测证据齐全，票 26–31 的 ready-for-human 状态照 M4 先例保留，验收随里程碑并入一并完成。

## Comments

**2026-12-08 收口（子代理，工作区 m5-32-gate，基于 m5-integration 顶端 b1de5e9，票 26–31 全落）。** 这张票零代码改动：票面打勾、Comments 备证据。全程 `CARGO_INCREMENTAL=0`，worktree 本地 target。

### 关卡一 / `just check` 全绿

fmt、clippy `-D warnings`、`cargo test --workspace`、`cargo deny --offline`（advisories / bans / licenses / sources ok）、ui typecheck / lint / vitest **113 passed**（14 文件）/ vite build、e2e **59 passed**（1.7 分钟，系统 Edge 151.0.4129.86 无头，1 worker 串行）。cargo 侧逐套件：dbg-app 14+7+8+33+63+13+7+3+6+4=158；dbg-core access 8 / board_info 20 / charset 11 / envelope 6 / hex 13 / log_prefix 3 / osc 22 / scrub 13 / settings 10 / tap 7 / theme 4 / types 1 / wire 9 = 127；**dbg-mcp：tools 18 / wait 8 / autostart 13 / watchdog 7 / discovery 1 = 47**；dbg-transport net_loopback 17 / serial_loopback 9 / ssh_loopback 6 = 32；cli 4。全部 0 failed，无 flake 重试。

### 关卡二 / MCP 检查器列出 13 个工具

`@modelcontextprotocol/inspector` 本机未安装（`npx --no-install` 确认），按票 24 先例记等价协议层证明，判据不降：

1. **tools/list 断言测试**：`dbg-mcp/tests/tools.rs::without_a_running_instance_the_tools_can_still_be_listed_and_say_why_they_fail` 断 `tools.len() == 13`，通过（关卡一里）。
2. **原始 JSON-RPC tools/list 交换实录**（对 `./target/debug/debug-port mcp` 经 stdio，协议版本 2025-06-18）：

   - initialize 响应：`{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"rmcp","version":"3.12.1"}}}`
   - tools/list 返回的工具清单（13 个，与旧测试的 expected 集合逐字一致）：
     `["gui_close_page","gui_new_page","gui_restart","log_export","recv","screen","send","send_and_wait","transport_close","transport_list","transport_open","transport_status","wait_for"]`
   - schema 抽查（tools/list 原始响应）：send 含 `hex`、recv 含 `clean`、transport_open properties 恰为 `{kind, page, device, conn_type, host, port, user, password}`、send 无 `peer`、screen 无 `resize`（旧 test_mcp_server 的 schema 断言逐条在响应里可见）。

### 关卡三 / 注册走通完整调试流程

环境如实记：无真板子、无真串口，全程 SSH 假板子（`fake_board --port 2222`，密码 secret）+ `debug-port serve --listen 127.0.0.1:18902 --ssh root@127.0.0.1:2222` 回环。

- **OpenCode（注册 + 走通）**：在 `/tmp/opencode/m5-reg/opencode.json` 注册 `debug-port` 为 local stdio MCP（命令即本仓 `target/debug/debug-port mcp`），`opencode run` 起会话——状态栏显示 **1 MCP**，模型如实列出全部 13 个工具名（gui_close_page, gui_new_page, gui_restart, log_export, recv, screen, send, send_and_wait, transport_close, transport_list, transport_open, transport_status, wait_for）。随后 `--auto` 驱动它按 transport_list → transport_open(gui:0, ssh 127.0.0.1:2222) → send_and_wait("lines 2") → screen → log_export(/tmp/opencode/oc-log_export.txt) 走了一遍，log_export 确实落了文件（工具确被调用）；TUI 输出无法干净取回逐步返回、落盘文件 0 字节，**逐步的硬证据由下面这条同一命令的原始 JSON-RPC 交换补足**。
- **协议层完整流程实录**（同一注册命令 `debug-port mcp`，stdio 原始 JSON-RPC，逐步 isError=false）：

  1. `transport_open {"kind":"gui","page":"gui:0","conn_type":"ssh","host":"127.0.0.1","port":2222,"user":"root","password":"secret"}` → `{"id":"gui:0","plugin":"terminal","conn_type":"ssh","connected":true,"state":"open","target":"ssh://root@127.0.0.1:2222",...}`
  2. `send_and_wait {"conn_id":"gui:0","text":"lines 3","timeout":5}` → `{"bytes":56,"matched":false,"reason":"输出停稳 2s,视为结束","text":"lines 3\r\n0001 of 3\r\n0002 of 3\r\n0003 of 3\r\nroot@board:~# "}`
  3. `screen {"conn_id":"gui:0"}` → `{"conn_id":"gui:0","size":"80x24","text":"fake board ready\n\nroot@board:~# lines 3\n0001 of 3\n0002 of 3\n0003 of 3\nroot@board:~# lines 3\n0001 of 3\n0002 of 3\n0003 of 3\nroot@board:~#"}`
  4. `log_export {"conn_id":"gui:0","path":"/tmp/opencode/m5-log_export.txt"}` → `{"chars":135,"exported":"/tmp/opencode/m5-log_export.txt",...}`（文件内容 = 上面的屏幕全文）
- **VS Code（未走 + 原因）**：本机有 VS Code 1.133.0 且有显示，但未装 GitHub Copilot Chat 扩展（`code --list-extensions` 无），MCP 的聊天入口不存在；无头装扩展并登录模型账号超出本环境能做到的范围。按票 24 先例如实记「未走」，判据不降、不伪造：留维护者在有 Copilot Chat 的环境补走一遍（注册文件照 OpenCode 的写法进 `.vscode/mcp.json`，命令同上）。

### 关卡四 / 接口回归 + 量测复跑

- **接缝测试照旧全绿**（就在关卡一的 `cargo test --workspace` 里，计数见上）：接缝 1 本地接口 `local_interface` 33 / `page_session` 63 / discovery 7 / instance_lifecycle 8，`exit` 三条与空闲退出三态照过；接缝 2 MCP 协议层 tools 18 / wait 8（票 28 的帧边界与字面量回退钉子在内）；接缝 5 拉起动作假实现 autostart 13 / watchdog 7（票 30/31）；接缝 4 回环 net 17 / serial 9 / ssh 6；dbg-core board_info 20 / charset 11 / access 8。
- **`just measure` 复跑（release 口径，第 10 节第 16 条）——M0 关卡数字不退化，四项全过**：

  | 判据（M0 关卡） | 本次实测 | 结果 |
  |---|---|---|
  | 缺口 0 | **0**（收到 20,971,649 字节，期望 20,971,520，662 帧） | ✓ |
  | 持续吞吐 ≥5 MB/s | **9.63 MB/s**（洪流 2.08 秒） | ✓ |
  | 空闲回显 ≤50 ms | **49 ms** | ✓ |
  | 繁忙回显 ≤200 ms | **43 ms** | ✓ |

  与 M0 基线（9.63 / 2.08 s / 48–49 / 45–43 ms）和 M4 收口数字逐字同一水平——M5 没动链路。环境：原生 Linux，Microsoft Edge 151.0.4129.86，`scripts/measure.mjs` 未改。

### board_info 经 MCP 工具复验（票 07 留给 M5 的一条）

在 `/tmp/opencode/m5-boardinfo/a/b` 起真实 `debug-port mcp` 进程，向上放 `board_info.json`（boards 列表、板名 peer、ssh 条目 eth0 192.168.1.50:2222 user ol、串口 /dev/ttyUSB9@9600），`tools/call transport_list` 返回：

```
board_info_file: /tmp/opencode/m5-boardinfo/board_info.json
boards: [{"build_on_board": null, "desc": "", "name": "peer", "serial": ["/dev/ttyUSB9"], "ssh": ["ol@192.168.1.50:2222"]}]
```

与附录 B.5 的期望（向上找、SSH 摘要 `ol@192.168.1.50:2222`、串口摘要 `["/dev/ttyUSB9"]`）逐字一致。协议层钉子 `dbg-core/tests/board_info.rs` 20 条照旧全绿。

### `test_mcp_server.py` 26 条断言 → dbg-mcp 协议层测试映射总表

| # | 旧断言 | 去处 |
|---|---|---|
| 1 | 注册 13 个纯 GUI 工具齐全 | `tools::without_a_running_instance_the_tools_can_still_be_listed_and_say_why_they_fail`（`tools.len() == 13`）+ 关卡二原始 tools/list 清单 |
| 2 | ssh_exec 无头工具已移除 | 架构取代（新实现从无 ssh_exec）：tools/list 全集即证据（上面 #1），13 个里没有它 |
| 3 | send 有 hex 参数 | schema 由 rmcp schemars 从 `SendArgs.hex`（src/lib.rs）生成，tools/list 原始响应可见 `hex` 属性；无单独立条测试，归 #1 的清单断言（如实记） |
| 4 | recv 有 clean 参数 | 同上：`RecvArgs.clean` 经 schema 可见（`recv` 的 clean 语义另有 `page_session::recv_clean_uses_a_persistent_scrubber_for_take_and_a_fresh_one_for_peek` 钉住） |
| 5 | transport_open 支持 gui/ssh 参数（8 键） | tools/list 原始响应 properties 恰为 8 键；`tools::transport_open_status_and_close_round_trip`（conn_type=ssh 全参数走通） |
| 6 | send 不再有 peer 参数 | schema 无 peer（原始响应可见）；无单独立条测试，归 #1（如实记） |
| 7 | screen 不再有 resize 参数 | 同上：schema 只有 conn_id（如实记） |
| 8 | transport_list 返回 gui_pages/串口/板子 | `tools::transport_list_reports_pages_serial_ports_and_board_info` + `without_a_running_instance...`（空态结构完整） |
| 9 | GUI 未运行时 gui_pages 为空 | `without_a_running_instance_the_tools_can_still_be_listed_and_say_why_they_fail`（`gui_pages == []`） |
| 10 | GUI 未运行时 gui_note 给出提示 | 同上（`gui_note` 含「未运行」；运行中含「运行中」另有 `transport_list_reports...`） |
| 11–18 | send/recv/wait_for/screen/log_export/transport_status/transport_close/gui_close_page 拒绝非 gui: id | `tools::a_connection_id_that_is_not_a_page_is_refused_with_a_reason`（send/recv 带「必须是界面页面」「页面不存在」文案）+ `nonexistent_page_numbers_error_on_the_transport_tools`（transport_status/close/log_export/gui_close_page 的页号校验透传核心错误）；8 个工具同一守卫分支，代表断言立了 send/recv + transport 三件套（如实记） |
| 19–23 | 无头 serial/ssh/tcp-client/tcp-server/udp 被 transport_open 拒绝 | `tools::transport_open_guards_kind_and_page`（kind=serial 拒绝、含「纯 GUI 模式」文案）；5 种 kind 走同一处 kind 校验，代表立一条（如实记） |
| 24 | 缺 page 报错且带消息 | `transport_open_guards_kind_and_page`（「需要 page 参数」） |
| 25 | GUI 未运行时 send 报错且带消息 | `without_a_running_instance...`（「没有在运行」） |
| 26 | 模块层无 ssh_exec/REG | 架构取代（Rust 无此模块面）：工具全集 13 个即证据，同 #2 |

26 条没有对不上的：4 处（#3/#6/#7 和 #11–23 的逐工具枚举）以「schema/守卫在单一处生成，代表断言 + 原始响应可见」如实注明，未单独立条。

### `test_gui_autostart.py` 20 条断言 → 票 30/31 测试映射总表

纯逻辑 6 条 → `dbg-mcp/src/autostart.rs` 单元测试；系统 IO 14 条 → `tests/autostart.rs`（接缝 5，拉起假实现）与 `tests/watchdog.rs`（票 31）：

| # | 旧断言 | 去处 |
|---|---|---|
| 1 | 默认开启（开关未设） | `autostart.rs(src)::开关环境变量未设置_默认开启` |
| 2 | =0 关闭 | `autostart.rs(src)::开关设为0_关闭` |
| 3 | `DBGMCP_GUI_CMD` 解析成两段 | `autostart.rs(src)::自定义命令解析成两段` + `tests::自定义命令设了_按它拉起` |
| 4 | 有 DISPLAY 可拉起 | `autostart.rs(src)::display是0_可以拉起` |
| 5 | 无显示环境跳过 | `autostart.rs(src)::两个显示变量都没有_跳过` + `tests::第三步_没有显示器_跳过不拉起` |
| 6 | 复位放弃标志 | `autostart.rs(src)::放弃标志置位后调用复位_清除` + `watchdog::放弃后复位标志_自动自愈恢复_照票30的状态` + `tools::gui_restart_resets_the_watchdog_gave_up_flag` |
| 7 | GUI 已在跑不拉起（假套接字/活实例） | `tests::第二步_已有活着实例_不重复拉起` |
| 8 | gui_alive 探测 | 票 30 语义并入 #7（活实例探测即发现文件）；接口侧等价钉子 `dbg-app discovery::a_file_left_by_a_dead_instance_is_not_mistaken_for_a_live_one` |
| 9 | 未运行时拉起一次 | `tests::第五步_才拉起_默认命令是本程序serve_日志在log_dir下` |
| 10 | 默认命令 | 同 #9（新架构默认命令是 `serve` 模式的本程序，不开浏览器——方案 M5 段原文） |
| 11 | PYTHONPATH 注入 | 架构取代（Rust 单可执行文件无 PYTHONPATH），`tests::第五步...` 断默认命令即等价（如实记） |
| 12 | 子进程脱离会话组 | 同 #11：进程组语义随 serve 模式，`tools::gui_restart_tears_the_instance_down_through_the_exit_path` 钉收尾（如实记） |
| 13 | stdout/stderr 重定向 | 同 #11（如实记） |
| 14 | 锁生效不二次拉起 | `tests::第四步_拉起锁被占_返回不拉起` |
| 15 | 陈旧锁接管 | `tests::陈旧锁二十秒后接管_新鲜锁不动` |
| 16 | 锁文件清理 | `tests::拉起成功后等就绪_锁被释放` |
| 17 | 就绪等待线程：套接字出现记就绪 | `tests::等就绪_发现文件出现即返回_不真等15秒`（新架构就绪判据是发现文件，票 30 的口径） |
| 18 | 就绪后释放锁 | `tests::拉起成功后等就绪_锁被释放` |
| 19 | 进程退出被记录 | `tests::等就绪_超时报未就绪` + `watchdog::重拉前先收尸_顺序是收尸在前重拉在后`（票 31） |
| 20 | start_watchdog 幂等 | `watchdog::常量照搬_间隔5秒_连败上限3次` + `watchdog::连败贯通_前两次继续重拉_第三次放弃置标志_之后不再重拉`（票 31 按文档语义 3 次，附录 C 第 1 条的行为修正） |

20 条全部对上；3 条（#11/12/13）属于旧 Python 启动器的进程环境细节，Rust 单可执行文件下机制取代，去处如实注明。

### 标签与合并

- 四道关卡的证据齐备：关卡一/二/四全绿带数字，关卡三 OpenCode 走通（VS Code 未走 + 原因如实记在关卡三段，留维护者补走）。`m5-gate` 标签由**合并者**打在收口合并提交上（本票按分工不自己打）；推送前跟维护者确认照方案约定。
- 本票之后的提交只动 `.scratch/` 的票面文件，不影响 `just check`（关卡一的绿就是代码终态的绿）。

## Comments

### 2026-12-08 双轴评审修复（评审实施票，分支 `m5-review-fix`）

双轴评审（标准轴 + 规格轴）的两轴发现全部处置完毕，`CARGO_INCREMENTAL=0 just check` 全绿（cargo workspace 431 测试 + vitest + Playwright e2e 59 条）。逐条：

**规格轴（评审定性 highest priority）**

1. `wait_for_ready` 生产从不等待：循环拿时刻直接比 `READY_TIMEOUT` 常量，生产传墙钟秒（~1.8e9）循环一遍不进。改为照旧版算期限：`deadline = clock() + READY_TIMEOUT`。假钟测试从 0 起拨，语义不变、零真等。连带修了 `tests/autostart.rs` 两处配了「冻结钟 + 空 sleep」的测试（陈旧锁、`config()` 助手）——期限语义修好后它们会空转真 15 秒，改成 sleep 推进同一份虚拟时钟。
2. 看门狗 respawn 一查定生死：`spawn_watchdog` 的重拉闭包改为照旧版 `_respawn_once` 走完整 `wait_for_ready`（15 秒轮询），慢启动的核心不再烧连败预算。新增测试 `重拉慢启动_就绪上限内出现_算成功_零真等`（12 假秒才露面，算成功）；既有放弃贯通测试（`连败贯通…`）语义修好后原样通过。
3. `run_watchdog` 的 `catch_unwind` 出岔就停循环：照旧版改为记日志、`continue`（ADR 0004，看门狗自愈不能被一步异常打断）。
4. `WatchdogState::reset()` 连败计数一起清：对齐旧版 `reset_watchdog()` 只清放弃标志；计数留给重拉成功清零（既有测试已钉）。两处测试断言随之更正，`gui_restart` 复位测试（`tools::gui_restart_resets_the_watchdog_gave_up_flag`）保持绿。
5. 误入库的 `test-results/.last-run.json`：`git rm --cached` 移出（`.gitignore` 已有条目，Playwright 现场痕迹不入库）。
6. `NO_INSTANCE` 消息「自动拉起已在后台进行」在无显示环境被守卫跳过时不真实：改为如实说「已尝试后台自动拉起（无显示环境如 SSH 远程、或开关 DBGMCP_AUTOSTART_GUI 关着时会跳过，详情见 gui-autostart.log）」。错误/消息路径，非 doc 字符串，允许改写。

**标准轴（HARD）**

7. GLOSSARY 用词进工具 doc：`GUI_NEW_PAGE_DOC`/`GUI_CLOSE_PAGE_DOC` 的「标签页」改为「页面（标签）」措辞；`WAIT_FOR_DOC`/`SEND_AND_WAIT_DOC`/`GUI_NEW_PAGE_DOC`/`GUI_CLOSE_PAGE_DOC` 的「板子」改「调试机」。判断与披露：这四条是 M5 写的新工具 doc，与旧版 `server.py` 的 docstring 本就逐字有出入（非逐字节老对齐件），改词不破坏任何「逐字节老对齐」承诺；`TRANSPORT_LIST_DOC` 等同样含「板子」的串不在评审清单里、且属更早口径，未动。
8. crate 章程（`lib.rs` //! 头）改写为现状自述：13 个工具全集 + 三块主体（工具面/等待引擎/自愈）。披露写在章程本句里（M0 原话已对不上，如实注明）。

**判断项（便宜的修，贵的披露缓办）**

9. 去重四处：等就绪轮询骨架并成一个形状（`clock.rs::Clock::wait_for`，`gui_restart` 复用；与 `autostart::wait_for_ready` 同一期限语义，`clock.rs` 加一行注释区分两条时间缝——`Clock` 异步单调、`NowFn`/`SleepFn` 同步墙钟）；`DBGMCP_LOG_DIR` 解析收进 `autostart::log_dir_from_env()`；pattern 编译 `map_err` 收进 `compile_pattern()`；`frames.get_mut(...).expect` 说辞收进常量 `FRAME_ENTRY_PROMISE`。
10. 两项判断缓办（如实记录，非遗漏）：
    - `lib.rs` ~1000 行的 Divergent Change（等待引擎可拆独立模块）：等引擎已由 `clock.rs`+`WaitMachine` 承担一半，拆分动 13 个工具的接线面，收益是组织性的、风险是回归性的——留待 M5 后专门一次纯重构（届时无行为变更包袱）。
    - page-id 的 Primitive Obsession（裸 `String`，宜 `GuiPageId` 新类型）：13 个工具的参数结构 + serde/schemars 派生都要跟着改，属大面积机械改动；现有 `Self::page()` 单点校验已把风险收在一处，新类型收益暂不抵改动面。

**测试证据**：`CARGO_INCREMENTAL=0 just check` 全绿——cargo workspace 431（其中 dbg-mcp 56：autostart 14〔含新增慢启动 1〕、watchdog 7、tools 18、wait 8、discovery 1、单元 8）+ vitest 全绿 + Playwright e2e 59 passed（1.8m）。负载下未见已知 flake（2M 字符压测、sr.spec.ts 字符集）。

**2026-12-08 维护者决定：VS Code 注册项 wontfix。** 日常 AI 侧为 OpenCode，关卡三已在其上走通；可移植性由协议层对拍（`test_mcp_server.py` 全量断言 + 原始 JSON-RPC 13 工具实录）覆盖。第二家编辑器的增量证明价值不大，不再追。注册写法照 OpenCode 那次留在本 Comments（`.vscode/mcp.json`，命令 `debug-port mcp`），将来换 MCP 客户端时照贴即可，无需重新验证。
