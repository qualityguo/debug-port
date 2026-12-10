# 17: M3 收口：test_gui_ipc 对拍与关卡

**What to build:** 对照旧 `test_gui_ipc.py` 的 50 条断言逐条对上接口集成测试，映射总表落在本票 Comments。然后确认 M3 关卡：接口集成测试全绿、两实例并存时 MCP 找到活着的那一个、不带令牌或来源不对的连接被拒、空闲退出三种情况各有测试。

**Blocked by:** 11 (页面会话骨架), 12 (终端页会话), 13 (收发页会话：接收路径与 recv 语义), 14 (收发页会话：发送路径与发送选项), 15 (记录文件、log 导出与本地文件选择), 16 (设置落盘、枚举接口与实例生命周期).

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M3 一节的关卡；测试分流的去处见方案第 7 节（`test_gui_ipc.py` 进 `dbg-app` 接口集成测试，进程内起服务）。

- [x] 50 条断言的映射总表落在本票 Comments：每条旧断言对上 11–16 的哪条测试；属于 Qt 界面的断言标明去 M4 的 Playwright 对齐清单；对不上的写明原因
- [x] 旧断言里协议层混杂的部分（MCP 工具经接口驱动页面那几条）标明 M5 复验，接口层的等价断言在这张票先立
- [x] 关卡一：接口集成测试全绿，覆盖 `test_gui_ipc.py` 里属于接口的断言
- [x] 关卡二：两个实例并存时 MCP 能找到活着的那一个（16 的测试回归）
- [x] 关卡三：不带令牌或来源不对的连接被拒（M0 访问控制测试回归）
- [x] 关卡四：空闲退出三种情况各有测试（16 的测试回归）
- [x] `just measure` 复跑：M0 关卡数字不退化（缺口 0、持续吞吐不低于 5 MB/s、回显时限不变）（debug 口径下曾退化到 1.3–1.8 MB/s、繁忙回显 null，数字与诊断见 Comments；量测口径按第 10 节第 16 条追认改 release 后四项全过：缺口 0、吞吐 9.56 MB/s、洪流 2.09 秒、回显 44/53 ms，与 M0 基线重合）
- [x] `just check` 全绿
- [x] 过关时打标签 `m3-gate`；推送前跟维护者确认（按方案约定，平时不推送）（2026-12-07 维护者确认两项追认并放行推送；`m3-gate` 打在本次追认落档提交上）

## Notes

- 旧 `test_gui_ipc.py` 是线性脚本、Qt 离屏平台加 4 个伪终端加 `AF_UNIX`（附录 A.2）；写法不继承，只继承断言。它的 UDP 一步不封闭（附录 C 第 8 条），新测试用临时端口。
- 每条新测试都对得上一条旧断言、一条对齐要点或一条补测项（spec Testing Decisions）；总表就是这道工序的产出。

## Comments

**2026-12-07 收口对拍完成（子代理）。** 四道关卡全绿；第五道（`just measure` 不退化）未过，`m3-gate` 未打，见下。`Status:` 保持 ready-for-agent。

### 关卡证据（工作区 wt-m3-17，分支 m3-t17，基于 m3 顶端 e92b866；全程 `CARGO_INCREMENTAL=0`，本地 target）

- **关卡一 / `just check` 全绿**：fmt、clippy `-D warnings`、`cargo test --workspace`、`cargo deny --offline`、ui typecheck / lint / vitest 34 passed / vite build，全过。
- **关卡二（两实例并存，MCP 找活实例）**：`cargo test -p dbg-mcp --test discovery` 1 passed（`with_two_instances_alive_the_mcp_service_serves_the_first_and_falls_to_the_next`）；`cargo test -p dbg-app --test instance_lifecycle` 7 passed。
- **关卡三（访问控制回归）**：`cargo test -p dbg-core --test access` 8 passed；`cargo test -p dbg-app --test local_interface` 33 passed（不带令牌 401、错令牌 401、异源 403、非回环 Host 403、每实例独立令牌、只肯听回环）。
- **关卡四（空闲退出三种情况）**：`instance_lifecycle.rs` 7 passed——到时退出（`an_instance_with_no_shell_exits_after_the_idle_timeout`，含退出前收尾：板子看到挂断、发现文件删掉、接口停）、有外壳连着不退（`an_instance_with_a_shell_connected_does_not_exit`）、计时从最后一个外壳断开算（`the_idle_clock_starts_when_the_last_shell_leaves`）；另有 `zero_idle_exit_disables_the_exit`、`quit` ×2、`shutdown` 收尾。
- **接口测试总数（全绿）**：dbg-app page_session 59 / local_interface 33 / record_files 12 / discovery 7 / settings 5 / instance_lifecycle 7；dbg-mcp tools 5 / discovery 1；dbg-core access 8。

### 关卡五（`just measure` 复跑）：数字退化，关卡未过

三跑（同机原生 Linux，Edge 151.0.4129.86 无头，debug 构建——`just measure` 的口径本来就是 `cargo build`）：

| 跑 | 缺口 | 持续吞吐 | 空闲回显 | 繁忙回显 |
|---|---|---|---|---|
| 1 | 0 | 1.81 MB/s（洪流 11.03 s） | 54 ms | null |
| 2 | 0 | 1.29 MB/s（洪流 15.55 s） | 53 ms | null |
| 3 | 0 | 1.61 MB/s（洪流 12.46 s） | 34 ms | null |
| M0 基线（2026-12-06，方案第 5 节） | 0 | 9.63 MB/s（洪流 2.08 s） | 48/49 ms | 45/43 ms |

- 缺口 0 保持；吞吐退化到基线的 1/6 左右，洪流时长 2 s → 11–15 s；**繁忙回显三跑全部 null**（洪流期间键入的标记等 1 秒余不见回显，基线 45/43 ms）；空闲回显 34–54 ms 贴着 50 ms 的线抖。
- 诊断（量测进行中采样 CPU）：洪流期间核心进程（debug 构建）吃满一个核，是链路上最忙的进程。M0 量测时核心是纯转发；m3 合入票 11–16 后，终端页每个字节都要过核心里的仿真屏幕（`vt100::Parser`，ADR 0002），debug 构建下这就是新增的每字节成本，20 MB 全量过一遍仿真是主要嫌疑。
- **release 对照（同一脚本 `scripts/measure.mjs`，仅把两个二进制换成 `cargo build --release` 的产物，跑完还原）**：缺口 0、吞吐 **9.56 MB/s**（洪流 2.09 s）、空闲回显 44 ms、繁忙回显 53 ms——四项全过，与 M0 基线（9.63 / 2.08 s / 48–49 / 45–43）几乎逐字重合。结论：m3 的链路本身没有退化，退化的只是 debug 构建口径下新添的每字节仿真成本。
- 处置：按本票约定全绿才打标，**关卡五未过，`m3-gate` 未打**（现有标签仍止于 m2-gate）。`just measure` 的口径怎么定（改 release 构建重测、给仿真屏幕调整口径、或接受 debug 新基线）是维护者决策，本票不擅自改脚本；release 对照数字供决策用。**口径提案已照 GBK 0x80 的先例落进方案第 10 节第 16 条**（关卡量测改 release 构建，待确认）：本节的数字就是那边的依据，裁决在哪里。

### M3 收口：`test_gui_ipc.py` 50 条断言 → 新测试映射总表

**主流程（pages / send / recv / screen 与 gui: 路由）**——`page_session` 指 `crates/dbg-app/tests/page_session.rs`，`local_interface` 指 `crates/dbg-app/tests/local_interface.rs`，`record_files` 指 `crates/dbg-app/tests/record_files.rs`，`lifecycle` 指 `crates/dbg-app/tests/instance_lifecycle.rs`，`app-disc` 指 `crates/dbg-app/tests/discovery.rs`，`mcp-tools` 指 `crates/dbg-mcp/tests/tools.rs`，`mcp-disc` 指 `crates/dbg-mcp/tests/discovery.rs`：

| # | 旧断言 | 去处 |
|---|---|---|
| 1 | 客户端线程正常结束 | **无对等对象**：旧脚本的线程自检（主线程泵事件让子线程 30 秒内跑完），不涉产品行为；新测试全是 async 直接 await，检查对象不存在 |
| 2 | pages 列出两个页面 | `page_session::pages_reports_terminal_pages_truthfully`（gui:0/gui:1 按位置编号） |
| 3 | 页面连接状态与目标正确 | 同上（connected=true、target=从端设备路径） |
| 4 | 收发页字符集 gbk | `page_session::pages_reports_a_send_receive_page_truthfully`（charset 默认 "gbk"） |
| 5 | AI 发送成功（sent=9） | `page_session::send_on_a_send_receive_page_fills_the_box_and_walks_the_interface_send_path`（AT+TEST+\r\n=9，板子收到） |
| 6 | AI 输入在界面发送框可见 | 接口层等价已立：发送框是页面状态（`page_session::the_send_side_options_are_page_state_and_the_loop_sends_by_them` 的 send_text；补行正文=发送框原文见 `hex_send_backfills_the_display_format_into_the_box`）；Qt 控件肉眼可见 → **M4 Playwright 对齐清单** |
| 7 | TX 日志记录了 AI 的发送 | `page_session::ai_sends_leave_exactly_one_tx_line_whether_log_mode_is_on_or_off`（日志模式开关两种情况各恰好一行）+ 第 5 条测试里的 `[TX][GBK]AT+TEST` 断言 |
| 8 | recv 收到板子输出 | `page_session::recv_decodes_incrementally_per_reader_across_calls`（"board ready\n"） |
| 9 | 游标消费后不重复 | 同上（紧接着再读 bytes==0） |
| 10 | 终端页 AI 键入成功（sent=6） | `local_interface::send_writes_text_to_the_ssh_board_and_reports_how_many_bytes` + `send_can_append_a_carriage_return_like_pressing_enter`（补 \r 语义）；MCP 路径 `mcp-tools::the_client_can_list_send_and_recv`（键入到板子） |
| 11 | 终端屏幕含提示符（去 ANSI） | `page_session::the_terminal_screen_shows_the_prompt_with_ansi_stripped_and_reports_its_size`（root@board:~# 无 ESC，尺寸 80x24） |
| 12 | transport_list 携带 gui_pages | 接口层已立：`local_interface::pages_lists_the_pages_with_the_ids_the_other_methods_take`；gui_pages 字段在 transport_list 工具载荷里 → **M5 复验** |
| 13 | gui_note 提示共享模式 | 同上 → **M5 复验** |
| 14 | MCP status 路由到 GUI 页面 | 接口层 PageInfo 已立（同 12 的 pages）；transport_status 工具 → **M5 复验** |
| 15 | MCP wait_for 命中 GUI 数据 | 接口层 recv 异步等待已立：`page_session::recv_answers_the_moment_data_arrives_within_the_timeout`；wait_for 工具 → **M5 复验** |
| 16 | MCP send_and_wait 走界面并收到回显数据 | send/recv 各自已立（第 10、15 条）；组合工具 → **M5 复验** |
| 17 | OSC 帧定界：帧边界结束并带退出码 | 帧机单元层已立（`crates/dbg-core/tests/osc.rs`，票 06 对拍向量）；经工具的等待 → **M5 复验** |
| 18 | 帧返回文本已去噪（无 ESC/CR） | 清洗器已立（`crates/dbg-core/tests/scrub.rs` + `page_session::recv_clean_uses_a_persistent_scrubber_for_take_and_a_fresh_one_for_peek`）；工具返回文本 → **M5 复验** |
| 19 | recv clean 去噪保留正文 | `page_session::recv_clean_uses_a_persistent_scrubber_for_take_and_a_fresh_one_for_peek`（RED plain 无 ESC）+ `local_interface::recv_with_clean_washes_ansi_and_keeps_the_raw_bytes` |
| 20 | recv raw 仍含原始控制序列 | 同上两条（clean peek 之后原样读取仍见 ESC） |
| 21 | wait_for 帧结束早退且不误报命中 | 等待机语义已立（`crates/dbg-core/tests/osc.rs` 的认领/早退向量）；工具路径 → **M5 复验** |
| 22 | MCP screen 路由 GUI 终端页 | 接口层 screen 已立（同第 11 条）；screen 工具 → **M5 复验** |
| 23 | gui: 远程断开等同按关闭按钮 | `page_session::connect_toggles_the_connection_open_and_closed`（关后板子看到挂断） |
| 24 | gui: 远程重开（选中指定串口） | `page_session::connect_switches_devices_disconnecting_the_old_connection_first`（device 参数补进列表、先断旧连接、键入走新设备） |
| 25 | 未知页面报错 | `local_interface::send_to_a_page_that_does_not_exist_is_an_error`（"页面不存在: gui:9(共 2 个页面)"，旧版 _find_page 的话） |
| 26 | 无头 kind 在协议层被拒绝 | 已立：`mcp-tools::a_connection_id_that_is_not_a_page_is_refused_with_a_reason`（非 gui: 的 conn_id 拒）；serial/udp 等无头 kind 的完整护栏随 13 个工具 → **M5 复验** |
| 27 | log_export 从界面导出收发日志（含 AI 的 TX） | 接口层 `log` 已立：`record_files::log_returns_the_full_send_receive_log_not_just_the_screen_tail` + `record_files::sent_frames_are_recorded_too_with_the_tx_direction_in_log_files`；写盘导出是 log_export 工具 → **M5 复验** |
| 28 | log_export 返回统计（chars） | 新接口 `LogResult` 只有 text/note，没有 chars 字段（`dbg-core/src/wire/methods.rs`）；统计随工具 → **M5 复验** |
| 29 | gui_new_page 远程新建终端页 | `page_session::new_page_defaults_to_send_receive_and_names_by_kind`（plugin=terminal 的命名与编号） |
| 30 | 新建后页面列表为 3 个 | 同上（pages 编号 gui:0..gui:3） |
| 31 | 终端断开后画面保留 | `page_session::reconnecting_keeps_the_screen_until_the_target_changes` |
| 32 | 终端重连同串口保留历史 | 同上 |
| 33 | 换串口重开才清屏重来 | 同上（换目标的清屏也通知已订阅外壳） |
| 34 | gui_close_page 删除连接中的标签页 | `page_session::close_page_closes_the_connection_and_the_rest_renumber`（closed/had_connection） |
| 35 | 删除后页面数量 -1 且序号前移 | 同上（余下页面重编号，原 gui:2 占 gui:1） |
| 36 | 被删页面连接已随 shutdown 断开 | 同上（SSH 那头看到断开） |
| 37 | 停止后 gui_pages 为空 | 机制取代（gui_client 单例在新架构不存在）：等价断言已立——实例退出后发现文件删掉、接口停（`lifecycle` 各条的 `assert_exited`，如 `quit_ends_the_instance_and_removes_the_discovery_file`）；无实例时工具答"没有在运行"（`mcp-tools::without_a_running_instance_the_tools_can_still_be_listed_and_say_why_they_fail`） |

**多实例（旧版候选套接字路径 → 新版实例发现文件）**：

| # | 旧断言 | 去处 |
|---|---|---|
| 38 | 候选路径：环境变量显式指定时不扩展 | **机制取代，无对等对象**：`DEBUG_ASSISTANT_GUI_SOCK` 由实例发现文件取代、不再读该变量（方案第 5 节 M3 明文）；新契约是槽位探测，见下条 |
| 39 | 候选路径：主路径 + -2 后缀 | 同上机制取代；新契约已测：`app-disc::slots_are_instance_json_then_instance_2_to_8_and_no_more`（instance.json + instance-2..8，第九个报"没有空槽位"） |
| 40 | 第一实例绑主路径 | `app-disc::a_second_instance_takes_the_next_slot` + `mcp-disc::with_two_instances_alive_...`（found[0] 是先来的实例） |
| 41 | 第二实例自动落 -2 候选路径 | 同上（found[1] 是后来的） |
| 42 | 主路径实例 ping/pages 正常 | `mcp-disc::with_two_instances_alive_the_mcp_service_serves_the_first_and_falls_to_the_next`（主槽位 gui:0 send 真通） |
| 43 | 关掉主路径实例后 MCP 仍可连（用户场景） | 同上（primary 关掉后 MCP 重连成功） |
| 44 | MCP 自动落到存活实例（w2） | 同上（"共 0 个页面"证明是 -2 槽位在回答） |
| 45 | 陈旧套接字残留被新实例接管 | `app-disc::a_file_left_by_a_dead_instance_is_not_mistaken_for_a_live_one`（死实例占的槽位让给新实例） |
| 46 | 接管后正常服务 | 同上（新实例占位成功、find_alive 找到它）；服务真的可连由 `app-disc::an_instance_writes_a_file_saying_where_it_is_and_its_token`（addr/token 如实）兜住 |

**P0 回归（append_newline 的 \r 语义与 conn_type/target 字段）**：

| # | 旧断言 | 去处 |
|---|---|---|
| 47 | 终端页 append_newline 实发 内容+\r（键盘 Enter 语义） | `local_interface::send_can_append_a_carriage_return_like_pressing_enter`（板子收到 `ls\r`，不是 \r\n） |
| 48 | 收发页 conn_type=serial | `page_session::a_serial_send_receive_page_logs_without_a_peer`（conn_type=="serial" 且 plugin=send_receive） |
| 49 | 终端页 conn_type=serial（未切 SSH） | `page_session::pages_reports_terminal_pages_truthfully` |
| 50 | 终端页 SSH 模式 target 为 ssh://user@host:port | `page_session::pages_reports_terminal_pages_truthfully`（ssh://root@127.0.0.1:port）+ `connect_switches_a_terminal_page_between_serial_and_ssh_with_credentials`（带着凭据切换）+ `local_interface::pages_lists_the_pages_with_the_ids_the_other_methods_take` |

**分布**：直接对上 m3 测试 34 条；接口层等价已立、协议层本体 M5 复验 12 条（第 12–18、21、22、26–28 条）；去 M4 Playwright 对齐清单 1 条（第 6 条，接口层等价已立）；机制取代/无对等对象 3 条（第 1、38、39 条，原因见行内）。合计 50 条，无遗漏。设置（settings.rs 5 条）与记录文件（record_files.rs 12 条）的补测没有旧断言可对，不在本表。

**2026-12-07 M3 双轴评审修复（子代理，工作区 wt-m3-fix，分支 m3-fix，基于 m3 顶端 65f6079）。** 双轴评审的问题清单逐条执行情况如下，每条一提交，信息以 `M3-fix` 开头：

1. **GLOSSARY「插件」用词（硬违规，已修）**：`new_page` 报错改「未知页面种类: …(可选: ['send_receive', 'terminal'])」，`page_session` 的断言跟上；`methods.rs` 的参数注释同改，ts-rs 生成物重新入库；GLOSSARY「页面种类」条目照「连接/transport」先例补豁免——「本地接口字段名 `plugin` 是历史命名，保留不动」（wire 字段、前端与测试里的字段名都未动）。dbg-mcp 与前端没有同一文案。
2. **方案 §4 与实际流程冲突（硬违规，已修）**：「只在 `main` 上开发，不设分支流程」改成如实的流程描述——里程碑在集成分支上推进、票分支并行，评审过关合回 `main` 并打 mN-gate 标签；注明 M0–M2 已是此流程（例：M2 评审修复经 `m2/review-fix` 合回，c14b3e8）。文档校准，不是新约定，提交信息写明。
3. **量测口径（行为裁决待追认，已落档）**：方案第 10 节新增第 16 条，照第 15 条格式——M0 关卡数字原以 debug 构建量得；M3 加 vt100 屏幕仿真后 debug 口径 1.29–1.81 MB/s 不过关，release 对照 9.56 MB/s 与基线重合；提案关卡量测一律 release 构建、历史数字不重测，待维护者确认。本 Comments 关卡五的处置段补了一行指向第 10 节第 16 条。不改脚本、不改行为。
4. **日志文件前缀偏离（未授权偏差，已落档 + 测试锁定）**：并进第 10 节，作第 17 条（与前一条分开，两件事互不相干）：旧版 `_write_log` 的前缀跟显示日志模式走、新版无条件带，票 15 按票面验收合同处理但未经第 10 节追认；两个选项写清（维持解耦恒带前缀 / 裁回旧版跟显示模式走），待确认。`record_files` 新增 `log_files_keep_the_prefix_even_when_display_log_mode_is_off` 锁定现状（显示模式关、记录选日志类型，落盘仍带前缀而屏幕无前缀），测试注明「行为待第 10 节第 17 条追认，若裁回旧版行为，改此测试与 write_record 一处」。实现未动。
5. **dispatch 去重（已修）**：十一个「参数解析→找页面→执行→包装回答」的方法收进 `page_request` 泛型骨架（`PageParam` trait 宏登记十一个参数类型）；`clear_screen` 的清屏广播（只在真清了屏幕时）也收进骨架。未知方法报错的方法名清单收成 `METHODS` 常量、文案由它 join 生成，与 match 臂注释互指；既有的 `an_unknown_method_error_lists_every_method_name` 测试继续锁两边一致。`recv`/`connect`/`new_page`/`close_page`/`list_dir`/`set_settings` 形状不同，保持原样。
6. **`sr.rs` 改名（已修）**：`sr.rs`→`send_receive.rs`、`SrState`→`SendReceiveState`、`SrMode`→`SendReceiveMode`、`SrRecord`→`SendReceiveRecord`。纯机械改名，行为不变。
7. **RecordFile 收敛（已修）**：「写不进去就停记录」收进 `record.rs` 的 `write_line_or_stop`/`write_text_or_stop`，收发页 `write_record` 与终端页 `note_data` 只剩组行和放回，两处原先各抄一份的停止语义归文件自己。
8. **settle_parked_recvs 家族（已修）**：能安全抽——「swap-过滤」半边抽成 `drain_where`，fire_due（按 deadline）、settle_parked_recvs、settle_parked_recvs_as_gone、settle_connects 四处共用；应答本体留在各处（要用整个 `self`，过滤与应答只能分两步）。放回与拿走的顺序不变，生命周期语义不牵动。
9. **轻项（不修，接受）**：`PageCommand` 返回无类型 JSON（`Result<Value, String>`）、`write_record` 五参结伴——评审已知，接受，不在本次动。

收尾：`CARGO_INCREMENTAL=0 just check` 全绿（fmt、clippy `-D warnings`、`cargo test --workspace`、`cargo deny --offline`、ui typecheck/lint/vitest/build）；全绿后合回 m3。

### 追认落档（2026-12-07，维护者）

- **第 10 节第 16 条（量测口径）确认**：按提案执行，关卡量测一律 release 构建，历史数字不重测；`just measure` 与 `scripts/measure.mjs` 已切 release，justfile 加 `build-release` / `build-release-fake-board`。
- **第 10 节第 17 条（日志文件前缀）确认**：维持新版——记录与显示解耦，日志类型恒带前缀；`record_files` 锁定测试与 `write_record` 的注释更新为已追认。
- 关卡五按确认后的 release 口径全过（缺口 0、9.56 MB/s、44/53 ms），五道关卡齐绿，`m3-gate` 打在本次追认落档提交上并随 main 推送。
