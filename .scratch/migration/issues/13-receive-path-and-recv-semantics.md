# 13: 收发页会话：接收路径与 recv 语义

**What to build:** 收发页会话的接收路径：分片合并、显示日志（核心状态）、计数与暂停，以及 `recv` 的最终语义（等待、增量解码、clean）。显示日志是核心状态（ADR 0002），增量怎么推给外壳在这张票定型并导出类型给 TypeScript。

**Blocked by:** 11 (页面会话骨架).

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M3 一节；行为常量见附录 A.3（`RX_BURST_MS` 50 毫秒、`MAX_TEXT_LEN` 两百万字符、自动换行间隔默认 200 毫秒范围 10–3,600,000）。测试走接缝 1，板子那头用接缝 4 充当。

- [x] 分片合并：50 毫秒窗口内的分片并成一帧，字节持续到达则不断顺延；来源对端变了先落旧帧，不和别的对端混成一行（旧 `_handle_rx` 语义）
- [x] 显示日志是核心状态：日志模式（默认开）每帧占一整行，前缀用 04 的 log_prefix（时间戳、RX/TX、字符集，网络连接带对端）；日志模式关时按 ASCII 或 HEX 显示，HEX 整帧一行 `DE AD 01` 格式
- [x] 自动换行：只在日志模式关时生效，数据静默超过间隔补一个换行；间隔非法回默认 200 毫秒
- [x] 显示日志上限两百万字符，超限裁掉前一半；裁剪后对外壳的增量推送不重复、不跳字
- [x] 暂停显示：显示、计数、记录全停，暂停期间到点的帧直接丢弃（显示冻结）；游标照常喂、字节流照常推（补测项：暂停期间 `recv` 照常读到数据）
- [x] RX/TX 计数进页面状态；清零计数的接口方法
- [x] 接收、发送字符集各一份，默认 GBK 可切 UTF8；切字符集后已有内容保持原样，新字节用新字符集解码（增量解码器每页面一份，跨帧连续）
- [x] 显示日志的增量以文本事件推给订阅的外壳；事件格式定型、类型从 Rust 导出给 TS；暂停期间不推
- [x] `recv` 最终语义：timeout 内等新数据（旧版 30 毫秒轮询改成异步等待）；`text` 按页面字符集增量解码、解码状态每读者一份跨调用连续（附录 C 第 2 条的行为修正：跨片的半个字符拼起来）；`clean` 用 05 的字符级清洗器（take 用读者级持久清洗器、peek 用一次性的——旧 `_scrub_bytes` 语义）；`hex` 字段始终是原始字节；`pending` 是取完后剩的
- [x] `screen` 的收发页半边：接收日志尾部 40 行（`size: "rx_tail"`）
- [x] 附录 B.6 的解码、清洗向量落在 recv 路径上各有测试
- [x] 接口集成测试：以上每条至少一条测试
- [x] `just check` 全绿

## Notes

- 锁定（不自动滚底）是纯显示行为，归前端滚动逻辑，不进这张票；暂停（显示/计数/记录全停）是核心状态，进这。
- 记录文件的落盘在 15，这里只保证「暂停期间记录停」的页面状态正确。
- 显示日志的推送格式是这张票要定型的接口决定：按页的追加文本、带序号防缺口，实现时和字节流的二进制帧并列。

## Comments

### 落点（2026-12-07）

- **显示日志实体的家**：`crates/dbg-app/src/sr.rs`（新文件）。`SrState` 是收发页的实体状态：接收选项（HEX/ASCII、日志模式、自动换行、暂停）、双字符集、页面级增量解码器、显示日志 `DisplayLog`（追加文本、超限裁前一半、序号）、分片合并缓冲（50 毫秒窗口顺延、对端变先落旧帧）、计数。裁剪和尾部 40 行的逻辑在 `DisplayLog`，有纯逻辑单元测试（含三字节汉字的字符边界）。
- **推送事件的定型**：`dbg-core::wire::CoreEvent`（`wire/events.rs`），文本帧 JSON，`{"event":"page_log","page":<页号>,"seq":<序号>,"text":<追加文本>}`。页号和字节流二进制帧同一套（位置 + 1）；`seq` 每页从 1 起单调递增，外壳发现缺口用 `screen` 对账。与字节流二进制帧并列：字节走二进制，显示日志增量走 JSON 文本事件。ts-rs 生成物入库（`ui/src/generated/CoreEvent.ts` 等），`PageId` 因此也导出（`number`）。暂停期间核心不产生追加，自然不推。
- **核心消息循环**：`run` 改成 `tokio::select!`——收消息 + 睡到全核心最早的定时器（合并窗口、自动换行、扣着的 recv 超时）。旧版 30 毫秒轮询由此改掉：recv 手头没数据就扣一条 `ParkedRecv`，新数据落到该页（`on_board_data`）或超时到了再答；timeout ≤ 0 照旧马上答。页面关闭时欠条按「页面不存在」答掉，外壳断开时欠条作废。
- **recv 语义**：每读者（每外壳 × 每页面）一份 `ReaderState`：游标 + 增量解码器 + `LogScrubber`，都记着字符集标签，页面切字符集就重建。take 推进状态、peek 一律用一次性解码器/清洗器（旧 `_scrub_bytes` 的语义）。`conn_id` 用扣条时解析的页面写法，页号重排不吃掉在途的回答。`LocalClient::recv` 的客户端轮询循环简化成分批问（单批 25 秒，留出调用超时的余地），等待在核心那边。`dbg-app/tests/local_interface.rs` 里「clean 还没做」的占位测试换成行为断言。
- **接口方法**：`screen`（收发页半边 `rx_tail`，终端页半边是票 12 的仿真屏幕，`page.rs` 里一个 `screen()` 出两半）、`update_options`（接收设置 + 双字符集，间隔出界回 200；回答是页面信息）、`clear_counters`。`PageInfo` 加 `rx_count`/`tx_count`（终端页恒 0），收发页 `charset` 从硬编码 utf-8 改成如实报 `gbk` 默认值，`supported` 加 `screen`（send 仍等票 14）。
- **本地接口关 Nagle**（`tap_io` 里 `set_nodelay`）：不关的话回答粘在没确认的流帧后面吃 40 毫秒延迟 ACK，recv 的「数据一到马上答」名存实亡。板子那一头的连接行为没动。
- **与票 12 的合并**：`screen` 收敛成一条类型化命令，`PageSession::screen()` 出终端（仿真屏幕）和收发（rx_tail）两半；`ToShell::Stream` 随票 12 改名 `ToShell::Frame`（流帧 + 清屏帧），日志事件并列成 `ToShell::Event`。断开连接前把合并中的尾包先落日志（旧 `_close_port` 的做法）。

### 与票面的两处解释

- `update_options` 的间隔参数是类型化的 `u32`：文本框里填出非法文本（非数字）是 M4 界面的事，接口层收到出界数字按票面「非法回默认 200」处理，范围 10–3,600,000 内照收。
- 「暂停期间到点的帧直接丢弃」的两条路径（暂停先于帧到、帧在合并窗口里时暂停落下）在接口层都收敛成同一个可测契约：暂停期间显示冻结、内容不推不计数；测试用确定性的「先暂停后写」覆盖，窗口中途落暂停的时序路径由同一条契约兜住。

### 提交列表

- `aa9d132` M3-13 wire：显示日志增量事件 CoreEvent、screen/update_options/clear_counters 的参数与结果、PageInfo 带计数，类型导出入库
- `5cfa26f` M3-13 收发页实体：分片合并进显示日志、50 毫秒窗口顺延、对端变先落旧帧、暂停冻结、字符集切换、计数与选项；核心定时器 select、日志增量按序号推事件
- `26dfe68` M3-13 接收路径的接口测试：分片合并/顺延/对端先落、日志与 HEX/ASCII 显示、自动换行、暂停冻结、计数、screen 尾部；本地接口关 Nagle，回答不再吃延迟 ACK
- `ecbb20f` M3-13 recv 最终语义的接口测试：异步等待、每读者增量解码跨调用连续、clean take 持久/peek 一次性（附录 B.6 落在 recv 路径）、hex 与 pending
- `cba7b66` M3-13 字符集切换与跨帧半字符、串口无对端前缀、选项报错面、两百万字符裁剪后推送不重复不跳字的端到端测试
- `f0c9a63` M3-13 clean 落地：local_interface 的占位测试换成洗净 ANSI、hex 留原始字节的行为断言
- `4de37d0` M3-13 收尾 check：fmt/clippy 建议、计数与序号的 TS 类型当 number、local_interface 的 clean 行为断言
- `34a849c` M3-13 合并票 12：screen 两半并成一条命令，ToShell 帧/事件并列，clear_screen/set_term_size 保留
- `ff1e148` M3-13 250 万字符推送测试加固：静默窗口放宽，失败时报总长与首个差异位置

### 验收对照（接缝 1，`crates/dbg-app/tests/page_session.rs`）

- 分片合并：`fragments_within_the_burst_window_merge_into_one_frame`、`bytes_keep_arriving_defer_the_frame_end`、`a_new_peer_flushes_the_pending_frame_before_mixing`
- 显示日志：`log_mode_prefixes_every_frame_with_timestamp_direction_and_charset`、`a_serial_send_receive_page_logs_without_a_peer`、`log_mode_off_shows_ascii_and_hex_whole_frames`
- 自动换行：`silence_past_the_wrap_interval_appends_a_newline_only_outside_log_mode`（间隔非法回 200 在 `sr.rs` 单元测试 + `illegal_wrap_interval_falls_back_to_the_default`）
- 两百万裁剪与推送：`the_display_log_pushes_two_million_characters_without_repeats_or_gaps`（250 万字符端到端，序号连续、逐字节可比对）
- 暂停：`pausing_freezes_display_and_counting_but_not_the_cursor_or_the_stream`
- 计数：`counters_show_up_in_the_page_state_and_clear_counters_zeroes_them`
- 字符集：`charset_defaults_to_gbk_switches_to_utf8_and_existing_content_stays`、`the_page_decoder_carries_a_half_character_across_frames`、`options_reject_the_wrong_page_kind_and_unknown_charset_labels`
- 事件格式：各显示测试断言 seq/页号；类型导出由 `dbg-core/tests/types.rs` 与 `just gen-types` 产物把关
- recv：`recv_answers_the_moment_data_arrives_within_the_timeout`、`recv_decodes_incrementally_per_reader_across_calls`（B.6 第一条 + 附录 C 第 2 条）、`recv_clean_uses_a_persistent_scrubber_for_take_and_a_fresh_one_for_peek`（B.6 第二、三条）、`recv_hex_is_always_the_raw_bytes_and_pending_is_whats_left`
- screen：`screen_returns_the_last_40_lines_of_the_receive_log`；`just check` 全绿
