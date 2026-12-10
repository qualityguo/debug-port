# 12: 终端页会话：核心里的屏幕、清屏与行列同步

**What to build:** 终端页会话在核心里养一份 vt100 屏幕（选型已定稿：vt100 0.18.1，M0 里程碑核对过够用）。屏幕吃和界面同一条字节流：MCP 的 `screen` 读核心这份，界面（M4）用 xterm.js 渲染字节流，两处所见一致。清屏、终端行列同步两个接口方法落在这。重连语义照旧版：重连同目标保留画面，换了目标才清屏重来。

**Blocked by:** 11 (页面会话骨架).

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M3 一节；「终端屏幕在核心里也有一份」是 spec 的 Implementation Decisions。测试走接缝 1，板子那头用接缝 4 充当。

- [x] vt100 屏幕随字节流推进：增量喂入、随时可读；屏幕状态不影响字节流本身（游标、订阅照常）
- [x] `screen` 的终端页半边：返回屏幕文本（去尾空行）加 `size`（列x行）；收发页半边在 13 落
- [x] 清屏接口方法：核心屏幕清空，已订阅外壳同步收到，人和 AI 看到同一份
- [x] 终端行列同步接口方法：行列写进核心屏幕尺寸；SSH 连接走 08 的 resize 控制操作同步远端 pty（测试服务器回读 winsize 确认真变了）
- [x] 重连语义：同目标重连保留画面；换了目标（串口设备或 SSH 主机变了）才清屏重来（旧版 `_reset_terminal` 的触发条件）
- [x] 终端页字符集固定 UTF-8、增量解码，跨片的半个字符不出乱码
- [x] 旧 test_gui_ipc 的两条终端屏断言对上接口测试：屏幕含提示符（去 ANSI 后）、断开重连画面保留
- [x] 接口集成测试：以上每条至少一条测试
- [x] `just check` 全绿

## Notes

- 终端仿真库不做接缝（spec Testing Decisions）：vt100 在页面会话里当实现细节用，测试断言的是 `screen` 返回的文本和尺寸。
- 「换目标」的判定用页面的连接目标字符串，和旧版一样；目标相同的重开不算换。

## Comments

落点：

- `crates/dbg-app/src/page.rs`：`TermScreen`（vt100 解析器，80x24 起步、无回滚历史——`screen` 只要当前屏）挂在 `PageKind::Terminal` 里（装 Box，别撑大枚举）；`note_data` 让屏幕吃与订阅同一份字节流，屏幕状态不影响字节流本身；`PageCommand` 补 `Screen`/`ClearScreen`/`SetTermSize`，收发页给错一律报错；`last_target` 记上次连接目标，`open_connection` 里照旧版 `_reset_terminal` 的触发条件清屏（换目标才清，同目标重开不算换）；`ConnMsg::Resize` 把行列交给连接守护，`note_open` 建立时把当前行列同步给远端（旧版 `on_ssh_established` 的语义）。
- `crates/dbg-app/src/core.rs`：`dispatch` 补 `screen`/`clear_screen`/`set_term_size`（未知方法的报错清单跟着长）；`on_board_data` 顺手喂屏幕；`broadcast_screen_clear` 给每个外壳发清屏帧；换目标清屏走会话上的 `screen_cleared` 旗标，核心确认后在回答 connect 之前广播（外壳先清再收到回话）；启动页首开也看一眼摘旗，不留误报。
- `crates/dbg-core/src/wire/frame.rs` + `ui/src/protocol/frame.ts`(+test)：二进制帧新增清屏帧 `0x03 | 页号`，金标准向量两边同组（`crates/dbg-core/tests/wire.rs`）；`ToShell::Stream` 改名 `ToShell::Frame`（流帧和清屏帧都走它）；`LocalClient` 把回答之前到的帧全攒进 `next_frame` 队列，清屏帧不再被丢。
- `crates/dbg-core/src/wire/methods.rs` + `ui/src/generated/` + `crates/dbg-core/bindings/`：`ScreenParams/Result`、`ClearScreenParams/Result`、`SetTermSizeParams/Result`，ts-rs 生成物入库并登记在 `crates/dbg-core/tests/types.rs`。
- `crates/dbg-app/Cargo.toml`：vt100 0.18.1 从 `testutil` 特性里转正为正式依赖（票面选型定稿，这次真的用起来了）。
- `crates/dbg-transport/src/testutil/ssh_server.rs`：补 `window_changes(n)` 按序回读全部 winsize（原来的 `window_change()` 只给第一条，接缝 4 的既有面没动）。
- 接缝 1 集成测试：`crates/dbg-app/tests/page_session.rs` 新增 6 条（提示符去 ANSI + 尺寸 + read_at 原样、跨片 UTF-8、清屏 + 清屏帧 + 字节流不动、行列同步（核心尺寸 + 回读远端 winsize）、串口页行列只动核心屏幕、参数校验 + 收发页拒绝、重连三条历史断言 + 换目标清屏帧）；受 `supported` 全量影响的既有断言三处对齐（page_session、local_interface、dbg-mcp tools）。

提交：

- 4ae0197 screen 的终端页半边：核心里的 vt100 屏幕随字节流推进
- b1f2b7a 终端字符集固定 UTF-8 增量解码：跨片的半个字符不出乱码
- a2aaacb 清屏接口：核心屏幕清空，已订阅外壳同步收到清屏帧
- ab9fb47 终端行列同步接口：行列写进核心屏幕，SSH 同步远端 pty
- 67fd618 重连语义：同目标重连保留画面，换了目标才清屏重来
- a2e87af 收尾 lint：MCP 工具测试里的 supported 断言跟上 screen 全量

验收项之外的取舍与解释：

1. **清屏通知走二进制帧（`Frame::Clear`），不走 JSON 广播**：字节流订阅本来就是外壳常挂的通道，清屏是屏幕状态的变化通知，顺着这条通道走，界面（M4）收到就清自己的 xterm.js。字节流本身一字节不动——清屏帧只说「屏幕清了」，流偏移照旧。这层线格式是票面没定的，票 13/界面对接时照这个来。
2. **换目标清屏也广播清屏帧**：票面只要求清屏接口广播，但换目标清屏同样是核心里屏幕状态的变化，人那半边（界面）不跟着清就脱节了。故两条路径都走同一个旗标 + 广播，connect 的回答在广播之后。
3. **`snapshot` 每行 rstrip**：vt100 的 `rows()` 只省略「从未写过」的格子，显式写进格子的行尾空格会留下来；旧版 `_screen` 是逐行 `rstrip` 的，所以对齐旧版补了 `trim_end`（重连测试的第一次红就暴露的这处）。
4. **vt100 的 UTF-8 增量解码直接用**：vte 状态机自带跨 `process()` 调用的半个字符攒留（接缝不包终端仿真库），集成测试喂了真跨片的「你」「好」钉住；字节流那边照旧是原始分片。
5. **连接建立时同步一次行列**：旧版 `on_ssh_established` 在握上之后把最终行列 resize 给远端（连接期间窗口可能已变）；新版在 `note_open` 里照做，`pages` 翻到已打开之前一定发过。测试服务器按序回读：80x24（建立）→ 120x40（`set_term_size`）。
6. **`screen` 的收发页半边报错**（「随票 13 落地」）：骨架期照 `send` 的先例给明说，不假装能读；`supported` 这时候就是全量 `["send","recv","screen"]`（旧版两页同款），13 落地时不再动它。
7. **`crates/dbg-core/bindings/` 里那六个新 .ts** 是 ts-rs `#[ts(export)]` 自带测试在 `cargo test` 下的落盘，仓库一直入库这份，随类型一起提交。
