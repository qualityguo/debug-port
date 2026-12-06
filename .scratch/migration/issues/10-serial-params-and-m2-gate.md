# 10: 串口完整参数 + 枚举 + M2 收口

**What to build:** 串口连接补全旧版收发页/终端页的完整参数（ADR 0004，三处拷贝的并集）：数据位 5/6/7/8、校验 无/偶/奇、停止位 1/2、流控 无/硬件 RTS-CTS/软件 XON-XOFF。串口枚举：设备名 + 可得的描述信息（页面的「设备  描述」格式化是 M4 的事）。串口独占与否定案——M0 在串口代码里挂着注释留给 M2 定：旧版 pyserial 默认不独占，沿用。M2 收口：抽象对照三处拷贝并集逐项对拍，两道关卡确认。

**Blocked by:** 08 (连接抽象的事件面), 09 (TCP Client / TCP Server / UDP 三种网络连接).

**Status:** resolved

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M2 一节，测试走接缝 4。

- [x] 全参数进串口 Spec 并设进 serialport 的 builder；打开失败（设备不存在）照旧报错
- [x] 停止位 1.5 照旧版 Linux 的实际行为：pyserial 在 POSIX 上把 1.5 当 2 处理（源码注释「there is no POSIX support for 1.5」），不报错；新版照此映射，差异写进代码注释
- [x] 伪终端回环在完整参数下收发不变（PTY 不校验参数，测的是「能设、打开成功、字节照走」）
- [x] 串口枚举：返回设备名 + 描述信息（USB 设备带上 product/manufacturer 一类可得的信息）；无串口的机器返回空列表不炸
- [x] 独占与否定案写进代码：照旧版不独占，注释里写明依据
- [x] M2 关卡一：TCP/UDP 回环测试全绿
- [x] M2 关卡二：伪终端回环测试全绿（含拔出替身 → 错误事件）
- [x] 并集对拍清单：NetManager 四种信号 × 三种模式、SerialWorker 读写错误、SshWorker established / resize / 远端关闭，逐项对上传输层测试；清单落在本票 Comments
- [x] `just measure` 复跑不退化；`just check` 全绿

## Notes

- serialport 的停止位枚举只有 1/2，没有 1.5——正好和旧版在 Linux 上的实际行为（1.5 按 2 处理）对齐，不算搬丢。旧界面下拉框里的「1.5」要不要在新界面保留，M4 定。
- 波特率、数据位等参数在伪终端上不产生可观察行为，参数测试的断言只有「能设置、打开成功」；协议路径由回环测试覆盖。真 USB 串口的参数生效由维护者在日常机上验，问题当普通缺陷修。
- 串口拔出在 CI 里测不到真 USB 拔插：伪终端主端关闭产生的 EIO 是它的替身（方案第 7 节的既定手段）。
- 指令页（protocol_page）复用收发页的 SerialWorker / NetManager，对并集无新增，对拍清单里注明即可。
- 本机 IPv4 地址枚举（旧版 `local_addresses`，127. 排最后）不在 M2：M3 跟「枚举本机地址」接口方法一起落，引 getifaddrs 一类依赖时按附录 D 记选型。

## Comments

**2026-12-06 实现完成，待 code-review。** 四步小提交，接缝 4 新增 3 条测试（参数全集 72 组、串口枚举、收口补测两条合一计数见下），传输层 32 条全绿（net 17 + serial 9 + ssh 6），`just check` 全绿。

落点：

- `dbg-transport/src/lib.rs`——`SerialSpec` 补 `data_bits`/`parity`/`stop_bits`/`flow_control` 四个字段，类型直接用 serialport 的枚举（crate 根 re-export `DataBits`/`Parity`/`StopBits`/`FlowControl`，旧版界面三组搭配一一对应，不再自造一层映射）。停止位只有 1/2 的依据（pyserial POSIX 把 1.5 当 2，`serialposix.py:458` 的 `# XXX same as TWO.. there is no POSIX support for 1.5`）写在 `stop_bits` 字段文档注释里；旧下拉框保不保留「1.5」是 M4 的事，保留了也落在 2 上。
- `dbg-transport/src/serial.rs`——builder 接上四个参数；`available_ports()` + `SerialPortInfo { port, description }`：USB 设备描述取 product、缺了退 manufacturer，给不出的是 `Option::None`（「设备  描述」格式化是 M4 的事）；没有串口返回空列表。
- `src/main.rs`——根目录 bin 的 `SerialSpec` 构造点按旧版默认 8N1 补齐；命令行的完整串口参数是 M4 页面的事。
- 独占定案 08 已落码（`exclusive(false)` + pyserial 不独占的依据注释），本票核对无误，未改动。

提交列表（`m2/10`，基于 1649d6c）：

- `45bb5cb` 串口参数全集：数据位/校验/停止位/流控进 SerialSpec 并设进 builder，72 组并集在伪终端上全过
- `ecf457d` 串口枚举：设备名 + 可得描述（USB 取 product 退 manufacturer），无串口返回空列表
- `d6be06f` 收口补测：UDP 空数据报跳过、server 客户端 RST 突断只更新列表——对拍清单两处旧行为补钉
- `9ff03be` 根目录 bin 的串口构造点按旧版默认 8N1 补齐，完整命令行参数留给 M4

### M2 收口对拍清单

旧面 → 新面，每项指向钉住它的测试（`net_loopback.rs` / `serial_loopback.rs` / `ssh_loopback.rs`，下同）。

**NetManager 四种信号 × 三种模式：**

| 信号 | 模式 | 旧版形态 | 钉住它的测试 |
|---|---|---|---|
| established | server | listen 成功即发 | `a_client_connecting_to_the_server_exchanges_bytes_and_peers_are_labeled_right`（打开返回即已建立：第一件事是列表变化，没有已建立事件）；listen 失败同步报错由 `a_listen_failure_is_reported_synchronously_at_open` |
| established | client | `connected` → established | `a_tcp_client_returns_at_once_and_establishes_when_the_handshake_completes`（打开立即返回、握手成功出已建立、握手前写落空） |
| established | udp | bind 成功即发 | `a_udp_datagram_arrives_with_its_sender_and_a_reply_reaches_the_target`（打开后直接收数据）；bind 失败由 `a_bind_failure_is_reported_synchronously_at_open` |
| data_received | server | 4096 分片带客户端 "ip:port" | `a_client_connecting_to_the_server_exchanges_bytes_and_peers_are_labeled_right` |
| data_received | client | 分片不带对端 | `a_tcp_client_and_a_tcp_server_exchange_bytes_both_ways_without_cross_talk`（client 侧对端 None） |
| data_received | udp | 每报一条带 sender，空报跳过（`if dg.data():`） | `a_udp_datagram_arrives_with_its_sender_and_a_reply_reaches_the_target`；空报跳过由本票补钉 `an_empty_udp_datagram_is_not_data` |
| clients_changed | server | 全量列表，连上/断开/被踢各发一次 | `the_client_list_tracks_living_clients_and_disconnects_update_it`、`disconnecting_everyone_reports_one_change_and_kicks_all_boards`（断不存在的对端不报也在第一条尾部） |
| error_occurred | client | 远端关闭（含 RST）报「远程主机关闭了连接」 | `the_remote_closing_the_connection_is_a_fatal_error_with_the_old_message`、`a_reset_connection_still_surfaces_the_old_message` |
| error_occurred | client | 连不上按系统报错收场不挂死 | `connecting_to_a_dead_port_ends_in_an_error_without_hanging` |
| error_occurred | server | 客户端套接字错误 Qt 实测归 RemoteHostClosedError（`_on_socket_error` 静默），只更新列表 | 干净断开由 `the_client_list_tracks_...` 覆盖；RST 突断由本票补钉 `a_reset_from_a_server_client_only_updates_the_list` |
| error_occurred | server/udp | listen/bind 失败同步报错（errorString 兜底「监听失败」「绑定失败」） | `a_listen_failure_...` / `a_bind_failure_...` 两条 |
| error_occurred | 三模式 | `_stopping`：主动关闭期间错误不上报 | `closing_the_server_disconnects_every_client_and_reports_nothing_more`、`closing_a_udp_connection_closes_the_socket_and_shuts_the_handle_up` |
| （写） | server/udp/client | `write` 返回 0 = 没得发，不算发送成功也不报致命错 | `writes_go_to_the_named_client_only_or_to_everyone_and_nowhere_is_not_a_success`、`sending_to_an_invalid_target_is_not_a_success`；client 未连上写落空在 `a_tcp_client_returns_at_once_...` 里 |

对不上的两处，如实注明：

- **UDP 读错误上报并收尾**（09 的既定偏离）：旧版 QUdpSocket 的 errorOccurred 没接、错误被吞。测试造不出 UDP 读错误，语义钉在 `net.rs` 的 `udp_pump` 注释里，测试层面未钉。
- **TCP Client 握手中途断**（如 server 半路关）：失败形态与死端口同一条路径（连接任务出错 → 错误事件收尾），由死端口测试覆盖同一分支；没单独造「连上又被踹」的握手竞态。

**SerialWorker：**

| 旧版 | 钉住它的测试 |
|---|---|
| `data_received`（读线程分片） | `bytes_from_the_board_arrive_through_the_connection`、`fragments_arrive_in_order_and_carry_no_peer`（顺序 + 不带对端） |
| 读 `SerialException` → 错误信号 | 拔出替身：`unplugging_the_board_surfaces_an_error_event_with_the_cause`（pty 主端关 → 读到文件尾按异常上报）。真 USB 拔出的 EIO 读错误 CI 造不出，走同一条 pump 出错误事件的路径（EOF 分支钉住了这条路径本身） |
| 写 `SerialException` → 错误信号 + 返回 0 | `a_failing_write_surfaces_an_error_event_too`（写 EIO → `Err` + 错误事件收尾，之后再写直接失败）。**08 挂给本票的写语义定案就在这**：旧版 SerialWorker.write 报错误信号、SshWorker.write 吞 OSError，不统一；新版写失败一律 `Err` + 错误事件收尾（08 已落码，本票对拍确认）。SSH 的写失败没有测试（russh 通道写失败造不出），如实注明 |
| 主动关闭不算错（`_running` 置否） | `closing_the_connection_reports_no_further_errors_and_blocks_writes` |
| 打开失败（设备不存在照旧报错） | `a_serial_port_that_is_not_there_is_reported_as_an_error` |
| 收发参数全集（DATA_BITS/PARITY/STOP_BITS/FLOW_CONTROL） | 本票 `every_parameter_combination_sets_opens_and_passes_bytes`：72 组全开一遍、字节照走 |

**SshWorker：**

| 旧版 | 钉住它的测试 |
|---|---|
| `established`（shell 就绪才发） | open 返回即 shell 就绪（`request_shell` 拿到答复才返回）：`the_board_sees_an_xterm_of_80_columns_and_24_rows`（open 返回时服务器已处理 pty-req）加 `bytes_typed_arrive_at_the_board` / `output_from_the_board_arrives_through_the_connection` 钉通道活着；不发已建立事件（枚举里只有 TCP Client 用） |
| `resize`（channel 变更 pty） | `resizing_the_terminal_reaches_the_remote_pty` |
| 远端关闭 → 「远程主机关闭了连接」 | `the_remote_closing_the_shell_surfaces_the_old_message` |
| connect 失败 → error_occurred(paramiko 文案) | 密码错：`a_rejected_password_is_reported_as_an_authentication_failure`（打开时同步 `AuthFailed`）；10 秒超时是 `ssh.rs` 的 `CONNECT_TIMEOUT` 常量，测试没造超时场景，如实注明 |

**指令页（protocol_page）**：复用 SerialWorker / NetManager，信号面无新增，对拍不新增项（票面 Notes 既定）。

**收口补测说明**：`an_empty_udp_datagram_is_not_data` 和 `a_reset_from_a_server_client_only_updates_the_list` 是对拍时发现「清单上有、测试里没钉」的两处旧行为，本票补钉；钉的是现有实现，生来即绿。

### 两道关卡

- 关卡一 TCP/UDP 回环：`net_loopback.rs` 17 条全绿。
- 关卡二 伪终端回环（含拔出替身）：`serial_loopback.rs` 9 条全绿，拔出替身是 `unplugging_the_board_surfaces_an_error_event_with_the_cause` → 错误事件。

### 量测（`just measure`，无头 Edge，20 MB）

缺口 0；持续吞吐 9.3 MB/s；回显空闲 45 ms / 洪流 44 ms。四项关卡全过（≥5 MB/s、≤50 ms、≤200 ms），对 M0 基线（9.63、48/45）不退化。

### 悬案定案：串口错误文案不逐字对齐 pyserial

查证旧版报错的真实形态（`serial/serialposix.py`）：打开失败 `could not open port {port}: {[Errno N] …}`（325 行）；读失败 `read failed: [Errno N] …`（581/587 行，OSError 插值）；拔出特有形态 `device reports readiness to read but returned no data (device disconnected or multiple access on port?)`（595 行）；写失败 `write failed: [Errno N] …`（655/661 行）。SerialWorker 原样 `str(e)` 上报，页面拼「串口错误：」显示。

**结论：不逐字对齐。** 理由：

1. 旧文案不是应用自己写的台词。「read failed: 」「write failed: 」前缀来自 pyserial 源码，`[Errno N] …` 是 Python 对 OSError 的格式化。对照逐字保留的「远程主机关闭了连接」——那是 net.py/terminal.py 里我们自己的字符串字面量——性质不同。
2. 拔出那句「device reports readiness to read…」是 pyserial select()+read() 轮询结构特有的诊断条件，新栈（tokio 异步读）没有这个条件，逐字复刻只能靠编造错误分类去凑——合成的对齐，不是行为的搬运。何况旧版在 pty 拔出场景实际表现是拿到 `b''` 空转、根本不报错（08 Comments 已核实），这句文案到不了用户面前。
3. 信息内容等价：新版带 errno 的系统报错原文（`Input/output error (os error 5)`）对照旧 `[Errno 5] Input/output error`，含义和 errno 都在，页面照常可读。
4. 应用自己写的固定文案照旧逐字保留（TCP/SSH 的「远程主机关闭了连接」）；串口「读到文件尾」是旧版没有的分支（旧版空转），新版自拟的新台词，钉在 `unplugging_the_board_...` 里。

### 对票面的偏离与说明

- **串口枚举不加 libudev 依赖**：本机没装 libudev-dev（票 01 记过账，装要 sudo），serialport 的 `libudev` 特性维持不开；其 Linux 回退路径扫 `/sys/class/tty`，USB 的 product/manufacturer 照样从 sysfs 读得到，本票要的描述信息不缺，不值得为新依赖动系统包。
- **枚举返回 `Vec` 不返回 `Result`**：旧版 `comports()` 在 Linux 上不报错，枚举失败当一个都没有（对拍一致）；底层错误吞进空列表的取舍写在 `available_ports` 的文档注释里。
- **描述给不出是 `None` 不是旧版的 "n/a"**：旧版 pyserial 给描述缺失的设备填 "n/a"，这是显示层的兜底；这层只带信息，显示成什么是 M4 的事。
- **停止位 Spec 只有 One/Two**：1.5 → 2 的映射依据写在 `SerialSpec::stop_bits` 文档注释（pyserial POSIX 源码出处），票面 Notes 既定「不算搬丢」。
- **参数生效的边界**照票面 Notes：伪终端测不出参数差异，断言只有「能设、打开成功、字节照走」；真 USB 串口上参数是否生效由维护者日常机验，当普通缺陷修。

**2026-12-06 双轴评审（Standards/Spec）完成，修复已合入集成分支（m2-transport `c14b3e8`）。实现、评审、修复、对拍清单、量测数字齐备，待维护者自己过一遍验收。**

**2026-12-06 维护者验收通过，工单关闭。**
