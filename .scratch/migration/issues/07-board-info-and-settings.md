# 07: board_info + 设置模型

**What to build:** `board_info.py` 搬进 `dbg-core`：向上查找 `board_info.json`、两种顶层格式（`{'boards': [...]}` 和单板对象）、ssh/serial 条目解析、密码回退文件（一行密码，旧路径 `~/.config/scon/pass/<名字>`）、列表摘要格式（串口设备数组、SSH `user@host:port`）。查找起点和密码目录做成参数注入，测试用临时目录，不再写真实 `~/.config`（附录 C 第 7 条）。设置模型：旧版 QSettings 用到的键全部建模成有类型的字段，历史列表规则（去重、最新在前、最多 8 条）做成纯函数；序列化成 JSON（第 10 节第 2 条：设置改存 JSON 文件，不迁移旧 QSettings）。文件读写不在这张票，M3 的读写设置接口落盘。

**Blocked by:** None (can start immediately).

**Status:** resolved

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M1 清单里的 `board_info.py`、设置模型两项。

- [x] 附录 B.5 六条向量：从 `<临时目录>/a/b` 向上找到板级文件、解析 `peer` 的 ssh 条目 `eth0`（`192.168.1.50:2222`，用户 `ol`）、密码回退文件生效、serial 条目（`/dev/ttyUSB9`，`9600`）、不存在的板名报错、列表摘要（串口 `["/dev/ttyUSB9"]`，SSH `["ol@192.168.1.50:2222"]`）。
- [x] 旧 `test_mcp_core.py` 的 board_info 五条断言逐条对上新测试（向上查找、ssh 解析、回退密码、serial 解析、未知板名报错）。
- [x] 错误路径各有测试：多板不指定 `board` 报错并列出名字；单板对象顶层格式能读；ssh 缺 `host`、serial 缺 `device` 报错；密码回退的优先级（配置里有密码不读文件；ssh 按板名 → 条目名回退，串口按板名 → 设备名回退——拆票时写成「条目名」是笔误，旧版串口链是 `fallback_password(name) or fallback_password(picked["device"])`，条目名只用于 iface 匹配）。
- [x] 设置模型：旧 QSettings 的键全建模（`net/port`、`net/remote_hosts`、`net/udp_remotes`、`input/wrap_interval`、`input/loop_interval`、`window/splitter`、`tabs/keys`、`tabs/titles`、`tabs/current`、`protocol/last_file`、`protocol/port`、`protocol/remote_hosts`、`protocol/udp_remotes`、`protocol/vsplit`、`protocol/hsplit`），各有类型和默认值。
- [x] 历史列表规则：去重、最新在前、上限 8 条，纯函数加测试。
- [x] JSON 往返：序列化再反序列化等于原值；未知字段不报错（向前兼容）。
- [x] M1 收口：旧版纯逻辑断言（附录 A.1 的 35 条 + 游标行为）到新测试的映射总表落在本票 Comments；对不上的两条结构断言（`无头入口已移除`、`session/transports 已删除`）写明由架构保证、不设对等测试。
- [x] `just check` 全绿。

## Notes

- `window/size` 不建模：浏览器管窗口大小（方案 M4 约定，旧版「窗口大小记忆」不适用）；`window/splitter` 照旧记忆。
- 设置的键以旧代码实际读写过的为准（`main_window.py`、`send_receive.py`、`protocol_page.py` 三处），不是 README 或设计文档里的键。2026-12-06 全文核对后把拆票时漏掉的四个键补进清单：`input/wrap_interval`、`input/loop_interval`（周期类输入）、`protocol/vsplit`、`protocol/hsplit`（指令页分隔条）。
- 新版设置文件放哪、叫什么，M3 定（跟着实例目录走）；这张票只定内存模型和 JSON 形状。
- 附录 B.7（自动拉起纯逻辑）在 M5 落，不在 M1 收口表里。

## Comments

**2026-12-06 实现完成，待 code-review。** `board_info.rs`：查找/装载/解析/摘要，查找起点和密码目录都是参数注入（附录 C 第 7 条）。`settings.rs`：15 个旧键全建模成嵌套字段，`remember_history` 收拢旧版两处一模一样的三行。

对拍时钉住的三处旧细节：

- 串口密码回退链是「板名 → **设备名**」（条目名只用于 iface 匹配）；且旧版 `join` 对带 `/` 的设备名会变成绝对路径直接读设备文件，怪癖保留。
- 密码空串按没配算（旧版 `or` 的真值语义），回退文件生效。
- 单板对象顶层格式解析成单元素列表（旧版 `boards = [data]`）。

---

## M1 收口：旧版纯逻辑断言 → 新测试映射总表

**`test_debug_assistant.py` 的 13 条**（ticket 04 Comments 有全表）：hex 4 条 + 非法字符 1 + 显示 1 → `crates/dbg-core/tests/hex.rs`；转义 3 → `escapes_turn_n_into_newline` 等；校验 4 → `checksum_sum8_appends_one_byte` 等。

**`test_mcp_frame.py` 的 12 条**（全部）：

| 旧断言 | 新测试 |
|---|---|
| 帧起始/结束各解析出一条 | `a_full_command_frame_parses_into_two_markers` |
| 起始标记 type=command 且带 uuid | `the_start_marker_carries_type_command_and_uuid` |
| 结束标记带 uuid 与退出码 | `the_end_marker_carries_uuid_and_exit_code` |
| 无 type 的标记不误判为命令起始 | `a_marker_without_type_is_not_adopted_as_command_start` |
| BEL 终止符同样可解析 | `bel_terminated_markers_parse_the_same` |
| 记忆收走起始与结束 uuid | `memorize_collects_the_frame_uuid` |
| 无 OSC 的文本不影响记忆 | `text_without_osc_leaves_memory_untouched` |
| 去噪保留正文与换行 | `cleaned_frame_keeps_body_and_newlines` |
| 去噪移除 OSC/CR/ESC | `cleaned_frame_has_no_esc_cr_or_marker` |
| 去噪保留制表符 | `cleaning_keeps_tabs` |
| 普通文本原样通过 | `plain_text_passes_through_untouched` |
| 纯控制序列清洗后为空 | `pure_control_sequences_clean_to_empty` |

**`test_mcp_core.py` 的 16 条**（A.1 记 10 纯 + 6 IO；按性质归类如下）：

| 旧断言 | 去向 |
|---|---|
| 向上查找 board_info | `finds_board_info_from_a_subdirectory` |
| ssh 解析 host/port/user | `ssh_entry_resolves_host_port_user` |
| 回退密码文件生效 | `password_falls_back_to_the_pass_file` |
| serial 解析 device/baud | `serial_entry_resolves_device_and_baud` |
| 未知板名应报错 | `unknown_board_name_is_an_error_listing_the_boards` |
| 板子带串口与 SSH 摘要 | `the_board_summary_matches_the_old_shape`（摘要部分；完整工具在 M5） |
| 无头 kind 拒绝 ×2、非 gui: id 拒绝 ×4 | M5 的 dbg-mcp 工具层（护栏随工具一起搬） |
| 无头入口已移除、session/transports 已删除 | **架构保证，不设对等测试**：新版 MCP 从不包含直连传输（方案第 10 节第 1 条的纯 GUI 模式），这两条检查的对象在新代码里不存在 |
| transport_list 列出板子、gui_pages 为空 | M5 的 dbg-mcp 工具层 |

**游标行为（附录 B.6 前两条）**：`a_reader_gets_exactly_what_arrived_and_the_next_read_is_empty`（charset.rs，ByteTap + 解码器组合）。**B.6 后三条（清洗经接口）**：`peek_clean_sees_readable_text_while_raw_keeps_escapes`、`terminal_record_survives_a_osc_string_split_across_writes`（scrub.rs，05 落的）。

**设置**：旧版没有直接断言设置的纯逻辑测试（QSettings 的读写都在界面断言里），15 个键的建模测试是新增的（`tests/settings.rs`）。

**合计**：上表逐条对完，无遗漏。M1 已覆盖 30 条对等测试（debug_assistant 13 + mcp_frame 12 + board_info 5），摘要 1 条部分覆盖（格式已测，工具本体在 M5）；其余按性质分流——护栏 6 条和 transport_list/gui_pages 3 条随工具在 M5，mcp_server 的工具清单 1 条也在 M5，结构断言 2 条由架构保证，autostart 纯逻辑 6 条在 M5 落（附录 B.7）。A.1 按文件统计的分栏（纯逻辑 59、其中迁移范围 42）是粗估口径，逐条重分以此表为准。

**2026-12-06 双轴评审修复。** Spec 轴：验收逐条落实；抓到票面第 13 行的文字错误（「板名 → 条目名」应为串口回退到「设备名」，实现和测试本来就对，票改回留痕）、ssh tag 回退链缺测试（补上条目名和 `"ssh"` 兜底两级）、收口表合计算术不通（已改成逐条重分的精确口径）、B.6 后三条去向补进表。Standards 轴一处硬违规——lib.rs 的 crate 章程「纯逻辑，无 IO」被 board_info 的文件读取打破却没披露（章程加了一句例外说明）；四处**未披露的行为分歧全部对齐旧版**而不是披露：空串 host/device 按没配算（旧版 `not picked.get(...)`）、ssh tag 链空名字面量跳过（旧版 `or` 真值）、`boards: null` 走单板路径（旧版 `.get` 对 null 返回 None）、摘要缺 host 渲染字面量 `"None"`（旧版 f-string）；另把坏 UTF-8 归「解析失败」（旧版 UnicodeDecodeError ⊂ ValueError）、默认值提成具名常量（22/root/115200）、serde 容器级 default、装载走 take 免克隆。BoardSummary 的 `desc` 补不了旧测试（旧版没断言过它），类型上忠实保留。

**2026-12-06 维护者验收通过，工单关闭。**
