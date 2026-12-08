# 27: MCP 工具全量上齐（13 个里除 wait_for / send_and_wait / gui_restart 外的 10 个）

**What to build:** `dbg-mcp` 现有 `send`、`recv` 两个最小工具的基础上，把工具面补齐到旧版的全部语义：`transport_list`、`transport_open`、`transport_close`、`transport_status`、`send`、`recv`、`screen`、`log_export`、`gui_new_page`、`gui_close_page`。名字和语义不变（ADR 0004）：工具参数、返回结构、错误文案对照旧 `mcp/server.py`。`recv` 的游标语义照旧：只消费新数据，历史不重复匹配；每个读者一份游标（M3 已落）在工具层不破坏。行为修正一处（附录 C 第 2 条）：`recv` 改走增量解码，跨块的半个多字节字符不再变替换符——界面那条路径的解码器（票 04）在这里共用。`screen` 走核心里的屏幕状态，`log_export` 走页面的记录数据。`transport_open` / `gui_new_page` 的建页、连接参数照旧版形状；关页命令校验页号（附录 C 第 13 条，接口侧已有，工具层透传错误）。

**Blocked by:** None (M4 已收口，接口面在 main).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md` User Stories MCP 段；方案第 5 节 M5 原文、第 8 节 13 工具清单、附录 A.2（`test_mcp_server.py` 断言归属）、附录 C 第 2、13 条。先例：票 02 的工具壳与命名、`dbg-mcp/tests/tools.rs` 现有 5 条。

- [ ] 10 个工具上齐，名字、参数、返回、错误文案对照旧 `mcp/server.py` 逐个对拍
- [ ] `recv` 增量解码：跨块半个字符的向量落在工具层一条（C 第 2 条行为修正）
- [ ] 游标语义：只消费新数据、紧接着再读 0 字节、历史不重复匹配——协议层测试各一条
- [ ] `transport_*` 对不存在页号 / 未连接页的错误路径有测试
- [ ] `just check` 全绿

## Notes

- `wait_for`、`send_and_wait`、`gui_restart` 不在本票：前两个依赖帧等待接线（票 28），后者单独立票（票 29）。
- 工具层测试全部走内存客户端打协议层，不起真子进程、不碰真实串口（接缝沿用，不新增）。
