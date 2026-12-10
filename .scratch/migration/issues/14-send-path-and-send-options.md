# 14: 收发页会话：发送路径与发送选项

**What to build:** `send` 走收发页自己的发送路径：等同人填发送框点发送，人在界面上看得见（人机共享屏幕的字面义）。发送侧的选项接进页面会话：ASCII/HEX、转义解析、校验追加、自动回车、循环发送、文件数据源。纯函数（转义、校验）M1 已搬进 `dbg-core`，这张票把它们接进发送路径。

**Blocked by:** 13 (收发页会话：接收路径与 recv 语义).

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M3 一节；循环发送周期的行为修正见附录 C 第 4 条。测试走接缝 1，板子那头用接缝 4 充当。

- [x] `send` 的收发页路径：hex 模式把显示格式回填发送框、文本走界面同一套转义解析、`append_newline` 等同勾上发送框的回车选项；返回实发字节数（发送前后计数差）；未连接报「收发页未连接」
- [x] AI 发送在显示日志留 TX 行，格式与界面一致（旧断言「TX 日志记录了 AI 的发送」）；日志模式关时不重复补行（旧 `_send` 的补行规则）
- [x] 转义解析（04 的 `parse_escapes`）与校验追加（04 的 `checksum_bytes`，选自定义不追加）接进发送路径
- [x] 回车换行语义分清：收发页 `append_newline` 补 `\r\n`，终端页补 `\r`（键盘 Enter），各有测试
- [x] 循环发送：周期校验 10–3,600,000 毫秒，非法回退 3000（附录 C 第 4 条的行为修正，不再回 200）；没连接时开启被拒绝并带原因（界面的弹回提示是 M4 的事，接口这层返回错误）；连接断开循环自停
- [x] 文件数据源：发送内容取自核心读的文件原始字节；空文件得到提示；路径未选时开启被拒绝；取消选择后数据源回到未勾选语义
- [x] 发送侧选项的更新命令：hex/ascii、转义开关、校验方式、循环周期、自动回车——界面（M4）经命令改选项，不直接改控件；选项是页面状态，`send` 按当下选项发送
- [x] 接口集成测试：循环发送用最小周期（10 毫秒）实测按周期真发、停得干净；以上每条至少一条测试
- [x] `just check` 全绿

## Notes

- 「填发送框再点发送」在核心里的含义：send 命令改的是页面状态（发送框内容、选项），再走与人工点击同一条发送代码路径。M4 的界面对同一状态渲染，人自然看得见 AI 发了什么。
- 校验追加、转义解析的向量测试在 04 已经齐了，这里只测「接进了路径」：发 `41 42` 带累加和出去的字节是 `41 42 DD` 这类端到端断言。

## Comments

- 落点：`send` 的收发页半边在 `crates/dbg-app/src/page.rs` 的 `send`/`do_send`；发送框与选项状态在 `crates/dbg-app/src/sr.rs`（`fill_text`/`fill_hex_display`/`prepare_payload`/`note_sent`/`supplement_tx_line`）。转义（04 `parse_escapes`）和校验（04 `checksum_bytes`）都在 `prepare_payload` 里接进路径，校验在补完 `\r\n` 后追加。
- 循环发送：周期在 `set_options` 里校验（10–3,600,000，非法回 3000），没连接开启返回「请先打开连接再启用循环发送」；`take_autosend_due` 到点重新上弦，`PageSession::fire_timers` 走同一条 `do_send`；`disconnect`/`note_closed` 调 `stop_autosend`。
- 文件数据源：`set_options` 的 `send_file_path`/`send_file_source` 语义与旧 `on_send_file_toggled` 对齐（关掉连路径一起清，空路径 = 取消选择回未勾选）；`prepare_payload` 直接读文件原始字节，空文件报「文件内容为空」。
- wire：`SendChecksum` 和 `UpdateOptionsParams` 的发送侧字段（`send_escape`/`send_hex`/`send_newline`/`send_text`/`autosend`/`autosend_interval_ms`/`send_file_source`/`send_file_path`/`send_checksum`）在 `crates/dbg-core/src/wire/methods.rs`，ts-rs 生成物同时更新 `ui/src/generated/` 与 `crates/dbg-core/bindings/`。
- 测试：接口集成测试在 `crates/dbg-app/tests/page_session.rs`（send 路径与 TX 补行、转义、hex 回填、校验端到端、最小周期 10ms 循环实发与停发、非法周期回 3000、断连自停、无连接拒绝、文件数据源原始字节/空文件/未选路径/取消选择、无客户端与未连接）；纯逻辑在 `crates/dbg-app/src/sr.rs` 单测；终端页 `\r` 语义由 `crates/dbg-app/tests/local_interface.rs` 的 `send_can_append_a_carriage_return_like_pressing_enter` 守着。
- `just check` 全绿（fmt/clippy/test/deny/ui-typecheck/ui-lint/ui-test/ui-build）。
- 提交列表：`f9b8981` send 落地、`9dc2aa5` clippy 清零、`fc36c4e` hex 回填与 AI 补行测试、`4d82d5e` 自动校验、`84c1756` 循环发送、`d950cb2` 文件数据源、`8ef2bd8` 收尾测试与生成物；本票面回写单独一提交。
