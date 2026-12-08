# 27: MCP 工具全量上齐（13 个里除 wait_for / send_and_wait / gui_restart 外的 10 个）

**What to build:** `dbg-mcp` 现有 `send`、`recv` 两个最小工具的基础上，把工具面补齐到旧版的全部语义：`transport_list`、`transport_open`、`transport_close`、`transport_status`、`send`、`recv`、`screen`、`log_export`、`gui_new_page`、`gui_close_page`。名字和语义不变（ADR 0004）：工具参数、返回结构、错误文案对照旧 `mcp/server.py`。`recv` 的游标语义照旧：只消费新数据，历史不重复匹配；每个读者一份游标（M3 已落）在工具层不破坏。行为修正一处（附录 C 第 2 条）：`recv` 改走增量解码，跨块的半个多字节字符不再变替换符——界面那条路径的解码器（票 04）在这里共用。`screen` 走核心里的屏幕状态，`log_export` 走页面的记录数据。`transport_open` / `gui_new_page` 的建页、连接参数照旧版形状；关页命令校验页号（附录 C 第 13 条，接口侧已有，工具层透传错误）。

**Blocked by:** None (M4 已收口，接口面在 main).

**Status:** resolved（2026-12-08 维护者验收）

**Spec:** `.scratch/migration/spec.md` User Stories MCP 段；方案第 5 节 M5 原文、第 8 节 13 工具清单、附录 A.2（`test_mcp_server.py` 断言归属）、附录 C 第 2、13 条。先例：票 02 的工具壳与命名、`dbg-mcp/tests/tools.rs` 现有 5 条。

- [x] 10 个工具上齐，名字、参数、返回、错误文案对照旧 `mcp/server.py` 逐个对拍
- [x] `recv` 增量解码：跨块半个字符的向量落在工具层一条（C 第 2 条行为修正）
- [x] 游标语义：只消费新数据、紧接着再读 0 字节、历史不重复匹配——协议层测试各一条
- [x] `transport_*` 对不存在页号 / 未连接页的错误路径有测试
- [x] `just check` 全绿

## Notes

- `wait_for`、`send_and_wait`、`gui_restart` 不在本票：前两个依赖帧等待接线（票 28），后者单独立票（票 29）。
- 工具层测试全部走内存客户端打协议层，不起真子进程、不碰真实串口（接缝沿用，不新增）。

## Comments

**2026-12-08** — 工具面从 2 个补齐到 10 个，落在 `crates/dbg-mcp/src/lib.rs`，测试在 `crates/dbg-mcp/tests/tools.rs`（接缝 2：内存 MCP 客户端打真核心，15 条全绿）。逐工具对拍旧 `mcp/server.py`：

| 工具 | 旧版出处（server.py） | 新实现 |
|---|---|---|
| `transport_list` | L140 `transport_list`：gui_pages / gui_note / serial_ports / board_info_file / boards | `pages` + `list_serial_ports`（映成 device/description 旧形状）+ `dbg_core::board_info::find_board_file`/`load_boards`/`summarize`；board_info.json 解析坏了按旧版吞掉列空；实例不在也能回答（gui_pages 空 + note） |
| `transport_open` | L177：kind 护栏、缺 page 报错、connect open:true、带 hint | kind≠'gui' 和缺 page 的错误文案照旧；建页/连接参数（device/conn_type/host/port/user/password）原样透传核心 `connect`；页号不存在透传核心的「页面不存在」（C 第 13 条） |
| `transport_close` | L215：connect open:false，回 `{closed, connected}` | 同 |
| `transport_status` | L257：pages 里找 id，找不到「GUI 页面不存在: X(现有 N 个)」 | 同 |
| `send` / `recv` | L272 / L288 | 已有（票 02）；本票改 `recv` 文档口径：clean 已支持、文本按页面字符集增量解码（解码器每读者一份，M3 已落，工具层透传） |
| `screen` | L437：`screen` 方法回 text/size，补 conn_id | 走核心屏幕状态（票 12 的半边） |
| `log_export` | L451：`log` 取文本写文件，回 `{exported, conn_id, chars}` + note；写入失败「写入失败: …」 | 走页面记录数据（`log` 方法）；chars 按字符数 |
| `gui_new_page` | L204：`new_page`，plugin 省略开收发页 | plugin 透传（None 时核心开默认种类收发页）；hint 由核心带旧版原话 |
| `gui_close_page` | L223：`close_page` + 「其余页面的 gui: 序号已前移…」note | 页号校验在接口侧（C 第 13 条），工具层透传核心错误 |

有意差异（票内已列）：`recv` 增量解码（C 第 2 条，跨块半字符向量 `recv_decodes_split_multibyte_characters_incrementally`：`你好` 6 字节按 4+2 块读，第一块出「你」无替换符、第二块出「好」）；页号错误透传核心文案而非旧工具层文案（C 第 13 条）。另有两处口径修正：`gui_note` 的「已自动拉起」一句照旧文案保留（自动拉起在票 30 落地后即成真）；`send` 文档按新语义写（收发页填发送框，append_newline 补 `\r`）。

游标语义三条协议层测试：`a_new_reader_starts_from_the_current_end_of_the_stream`（新读者从末尾，历史不端上来）、`recv_consumes_only_new_data_and_never_repeats`（只消费新数据、紧接着再读 0 字节、历史不重复）、加上向量那条。transport_* 错误路径：`nonexistent_page_numbers_error_on_the_transport_tools`（status/close/close_page 对 gui:99）、`transport_open_guards_kind_and_page`（kind 护栏、缺 page、未知页号）。

测试证据：`cargo test -p dbg-mcp` 15 条全绿（tools.rs 14 + discovery.rs 3 合计 17 条协议层用例）；`CARGO_INCREMENTAL=0 just check` 全绿（fmt/lint/clippy/依赖检查/单测/前端类型检查/e2e 56 条）。注：e2e 首跑偶发 1–2 条界面场景红（每次不同用例），与本票改动无关（dbg-mcp 不碰前端与核心），复跑即绿。

**deviation from ticket text**: none beyond the two口径 notes above; no real subprocesses or serial ports touched.
