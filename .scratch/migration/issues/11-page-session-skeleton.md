# 11: 页面会话骨架：页面种类、类型化命令与连接开关

**What to build:** 把 M0 的「页面 = 一条连接」骨架升级成页面会话。核心里每个页面是一个会话对象，页面种类（收发页、终端页）在本地接口上各有自己的类型化命令集，外壳只能用命令操作页面，不再靠属性猜页面种类。连接守护（M0 的 `spawn_connection`）挪进页面会话，08/09 的事件面照吃，页面状态机三态：已关闭、连接中、已打开（TCP Client 的连接中挂在 established 事件上）。接口方法补齐旧版 `ipc.py` 的 `connect`、`new_page`、`close_page` 全语义。字节流订阅定稿：二进制帧照旧推，补一个按偏移取字节的方法，外壳发现缺口从这里补，不静默丢字节。

**Blocked by:** None (can start immediately).

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M3 一节；测试走接缝 1（板子那头用接缝 4 充当：伪终端对、本机回环、进程内 SSH 测试服务器）。

- [x] 页面种类抽象落地：收发页、终端页各自实现自己的命令集；命令路由按种类分发，给错命令报错而不是静默忽略；终端页作为第一个实体种类先立起来（M0 的键入路径迁进去），收发页实体在 13/14 落
- [x] 页面三态（已关闭/连接中/已打开）在 `pages` 可见；TCP Client 打开立即返回、握手成功才转已打开；串口拔出、远端断开的错误事件把页面带回已关闭并留原因
- [x] `pages` 的页面信息按种类如实填写：`id`、`title`、`plugin`、`connected`、`conn_type`、`target`、`charset`、`supported`
- [x] `connect` 全语义：开/关、指定设备（不在枚举列表里就补进去再选）、终端页切 serial/ssh 并填 host/port/user/password、换设备或换模式先断旧连接；返回切完之后的页面信息
- [x] `new_page`：默认种类、按种类依次命名（收发、收发 2、终端、终端 2）；未知种类报错并列出可选；指令页种类明确拒绝（迁移范围不含指令页）
- [x] `close_page`：页号不存在报「页面不存在」而不是崩（附录 C 第 13 条的行为修正）；关页断开连接并收尾（记录文件的收尾挂点留给 15）；删除后余下页面按位置重新编号（旧断言「删除后序号前移」）
- [x] TCP Server 的客户端列表变化进页面状态；断开指定客户端的接口方法（空串 = 全部，断不存在的对端不出错）
- [x] 字节流订阅定稿：按页的二进制帧（页号 + 流偏移）照旧推；新增按偏移补字节的方法；MCP 服务和界面走同一份订阅
- [x] `ping` 回 `{"pong": true, "gui": true}`（旧断言）；未知方法的报错文案照旧列出全部方法名
- [x] 接口集成测试：以上每条至少一条测试（接缝 1，进程内起服务用 WebSocket 客户端打）
- [x] `just check` 全绿

## Notes

- M0 原型的 `core.rs` 里页面字段是终端页特化的（`describe`、键入 send）。这张票把它改造成会话对象时，`send` 的终端页语义不动：等同键入、未连接报错、`append_newline` 只补 `\r`（键盘 Enter 语义，pty 的 icrnl 注释照搬）。
- 页号按位置编（`gui:N`）是旧版约定，`close_page` 之后前移。MCP 工具层（M5）拿到的 id 语义不变。

## Comments

落点：

- `crates/dbg-app/src/page.rs`（新）：页面会话与种类。`PageSession`（三态 `Phase`、连接守护 `spawn_guard`、字节流、TCP Server 客户端、connect 全语义）；`PageKind`（收发页骨架 / 终端页实体，键入 `send` 在终端页实现里）；类型化命令入口 `command()`，给错命令按种类报错。
- `crates/dbg-app/src/core.rs`：消息循环改按会话稳定键路由；`dispatch` 补 `connect`/`new_page`/`close_page`/`read_at`/`disconnect_client`；页面查找照旧版 `_find_page` 三种文案；`connect` 的扣答机制（`PendingConnect`，见下面第 3 条）。
- `crates/dbg-core/src/wire/methods.rs` + `ui/src/generated/`（`just gen-types` 生成物入库）：`PageInfo` 加 `state`/`reason`/`clients`；新增 `ConnectParams`、`NewPageParams/Result`、`ClosePageParams/Result`、`ReadAtParams/Result`、`DisconnectClientParams/Result`，全部 ts-rs 导出并登记在 `crates/dbg-core/tests/types.rs`。
- `crates/dbg-core/src/tap.rs`：`StreamLog`——核心替页面保留的字节流（2 MiB / 裁 512 KiB 照旧），`read_at` 的后端；单元测试在 `crates/dbg-core/tests/tap.rs`。
- 接缝 1 集成测试：`crates/dbg-app/tests/page_session.rs`（21 条，每条验收项至少一条）；`crates/dbg-app/tests/local_interface.rs`、`tests/cli.rs`、`crates/dbg-mcp/tests/tools.rs`、`ui/src/protocol/pages.test.ts` 随行为对齐小改。
- `ui/src/generated/PageState.ts`：`"closed" | "connecting" | "open"`（小写，与 `conn_type` 的风格一致）。

提交：

- 595457b 页面会话骨架：种类、三态与 pages 如实填写
- b02b97a 类型化命令按页面种类分发：收发页给 send 报错不静默
- d834d86 connect 全语义：开关、补设备、切 serial/ssh 填凭据
- fff000e new_page 全语义：默认收发页、按种类依次命名、未知种类报错
- f0a9dc5 close_page 全语义：断连收尾、余页前移、页号不存在报错不崩
- 2f65e3b TCP Server 客户端列表进页面状态，断开指定客户端接口落定
- eab49a0 字节流订阅定稿：read_at 按偏移补字节，两种外壳同一份订阅
- c083ed5 收尾 lint：测试里的 clippy 建议照单全收

验收项之外的取舍与解释：

1. **三套编号**：方法参数的引用 `gui:N` 按位置编（旧约定，close 后前移）；流帧头上的页号 = 位置 + 1（票 01/02 定的换算，界面 `pageNumberOf` 照旧）；核心内部路由用会话自己的稳定键（`PageKey`，关页不回收）。三套换算只在无关页关闭时恰好相等，`core.rs` 顶部有说明。关页后界面要重新拉 `pages` 对齐页号，归 M4。
2. **启动页的种类判定**：启动 spec 是 serial/ssh → 终端页（M0 起的约定，键入路径在）；tcp-client/tcp-server/udp → 收发页（旧版只有收发页有网络模式）。据此 TCP Client 页是收发页，其写入走二进制写入帧（键盘/连接的写路径，种类无关）；旧 TCP Client 测试里 `send` 的两处改走写入帧。
3. **connect 的回答时机**（票面「返回切完之后的页面信息」的落地解释）：旧版连接开关在动作完成后才回话——串口是同步打开，回答里 connected 已是真；SSH 起线程但 `is_connected` 同步算真；只有 TCP Client 打开立即返回。新版照此：同步建立的四种扣下回答，等连接事件（已建立/错误）来了再答，错误也如实答（旧版 `report_page_error` 后 connected=false）；TCP Client 马上答「连接中」。旧版 `is_connected` 在 SSH 握手期间为真的旧账由三态字段如实化：`state` 是握手事实。
4. **`supported` 按种类如实填**：填的是接口此刻真的会回答的命令集——终端页 `["send","recv"]`（`screen` 随票 12 落地补上，到时即旧版全量 `["send","recv","screen"]`），收发页 `["recv"]`（13/14 补 `send`）。M0 两条旧断言（`["send","recv"]`）未动。
5. **`state`/`reason`/`clients` 是 `PageInfo` 的新字段**：三态和原因「在 pages 可见」需要载体；`connected` 照旧保留（= state 为 open 的布尔影子）。TS 侧 `reason` 可选，`clients` 非 TCP Server 页恒空。
6. **指令页的 key 取 `"protocol"`**：旧插件注册表里没有它（类名 `ProtocolPage`，从未注册），按类名取 key，明确拒绝并说明不在迁移范围；未知种类的报错照旧版格式列出可选 `['send_receive', 'terminal']`。
7. **SSH 页 target 修成旧版形状**：`ssh://[user@]host:port`（旧版 `current_device` 原话；M0 曾是 `host:port`，按 ADR 0004 改回）。收发页网络 target 显示配置的地址（旧版 `port_combo` 语义的对应物），不是实际绑定的端口。
8. **收发页骨架期的 `send`**：报「收发页暂不支持远程发送：发送路径随收发页会话（票 14）落地」，不是静默忽略也不假装发出——类型化命令集在骨架期如实为空。
