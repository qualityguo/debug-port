# 25: 收发页连接语义补口：换型、串口全参数、发送框绑定页面状态

**What to build:** 票 20 实测的三处接口/接线缺口收口。核心侧（接缝 1）：`connect` 的连接语义对收发页生效——切型（serial/tcp_client/tcp_server/udp）与网络目标、串口全参数（波特率/数据位/停止位/校验/流控）真正传到串口打开；发送框绑定页面状态（M3 已立的 send_text 页面状态语义），替换票 20 的 txBodyOf 日志近似。界面侧（接缝 3）：收发页四种类型表单真正驱动连接；TCP Server 客户端栏端到端；AI 发送在发送框可见原文（票 17 留给 M4 的那条，按页面状态渲染）。

**Blocked by:** 20 (收发页界面).

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md` User Stories 13–20、81。对应方案第 6 节对齐清单「收发页」段连接区条目、票 17 映射表第 6 条。测试走接缝 1（接口）+ 接缝 3（场景，板子那头接缝 4 充当）。

- [x] 接口（接缝 1 测试）：收发页 connect 换型生效——serial/tcp_client/tcp_server/udp 四型都开得出、关得掉、换了型旧连接断
- [x] 接口（接缝 1 测试）：串口全参数进 `ConnectParams` 并落到串口打开（按现有测试风格断言传参到位）
- [x] 接口（接缝 1 测试）：发送框页面状态读回——AI send 后页面状态/回答可取回发送框原文；hex 发送回填显示格式的 M3 语义（`hex_send_backfills_the_display_format_into_the_box`）不回归
- [x] 收发页表单接线：切型换表单、参数进 connect，替换禁用显示；非法端口拦截照旧
- [x] TCP Server 端到端场景：起 TCP Server 页，本机 client 连入，客户端栏可见、选断生效
- [x] AI 发送可见原文场景（票 17 映射表第 6 条）：AI 经接口发送后发送框显示原文
- [x] 记忆不变：设备历史、远程主机历史照 20 落的键，`just check` 全绿

## Notes

- 缺口的实测记录在票 20 的 Comments（三处降级的理由与现状）；`ui/src/generated/ConnectParams.ts` 与 `crates/dbg-core/src/wire/methods.rs` 的 `SendParams` 是缺口现场。
- 旧版语义对齐点：`ipc.py` `_connect` 的全语义（ConnectParams 文档注释自称已照它，实际只对终端页开了换型）。
- 核心现状：`crates/dbg-app/src/send_receive.rs`（set_options/连接状态）、`crates/dbg-app/src/page.rs`（页面状态）；发送框页面状态语义先例 `page_session::the_send_side_options_are_page_state_and_the_loop_sends_by_them`。

## Comments

**2026-12-07 实现（代理，worktree m4-25-sendrecv-connect，分支 ccode/m4-25-sendrecv-connect，基于 main tip a0fdfb5）。** Checklist 逐条落点，提交按 TDD 红-绿小步走（63bb8b0 → b9df67c 共 6 个提交），`just check` 九步全绿（fmt / clippy -D warnings / cargo test --workspace / cargo deny --offline / ui-typecheck / ui-lint / vitest 62 条 / ui-build / e2e 20 条——票 18 的 6 条冒烟 + 票 20 的 13 条 + 本票 1 条新增，其中两条改写了断言）。

1. **收发页 connect 换型**（63bb8b0）：`PageSession::connect` 按 `PageKind` 分路——收发页的 `conn_type` 走 `switch_send_receive`（page.rs）：换型先断旧连接，网络三型的目标从 host/port 来（端口必填，`connect_net_port` 把 0 和缺失按「端口非法：端口必须是 1..65535 的整数」拦下——旧版界面打开前拦非法端口的接口侧等价）；标签下划线（票面/旧版写法 `tcp_client`）与连字符（PageInfo 的 `tcp-client`）都认，不认识的报错列出四型。同型下给 host/port/串口参数走 `refill_send_receive` 补填，目标或参数变了且开着也先断旧连接（`changed` 判定；终端页的凭据改动不算换，M0 起的语义一行没动）。落点测试 `page_session::connect_switches_a_send_receive_page_between_the_four_types_breaking_the_old_connection`：tcp_client（对本机监听口开）→ tcp_server（旧 client 连接看到 EOF、本机 client 连入进 clients）→ udp（server 的 client 看到 EOF、绑定打开即建立）→ serial（PTY 板子双向字节）→ open:false 关掉（板子看到挂断），一条链走完四型。
2. **串口全参数**（25ea956）：`ConnectParams` 加 `baud/data_bits/stop_bits/parity/flow_control` 五个可选字段（u32/u8/u8/String/String；parity `none|odd|even`、flow `none|rtscts|xonxoff`——dbg-transport 的 serialport 枚举变体 Hardware/Software 映射到 rtscts/xonxoff 两个旧界面名）。`SerialSide` 带 `SerialParams`（默认 115200 8N1 无流控），`spec()` 按它建 SerialSpec——启动页顺带把 CLI `--serial` 的完整参数带进页面（原先 CLI 解析完参数也被默认值盖掉，一并修了）。`SerialParams::apply` 只填给的那几样、非法值报错且状态一个不动（「波特率必须是正整数」「数据位必须是 5、6、7 或 8」等），动了返回变化让 connect 断旧连接。落点测试：`page::tests::serial_params_from_connect_land_in_the_spec_that_gets_opened`（connect 后 `connection_spec()` 六个字段逐一对）+ `serial_params_fill_only_the_given_fields` + `illegal_serial_params_are_rejected_and_change_nothing`。**「落到串口打开」的断言在 src 单元测试不在接缝 1**：PTY 板子对波特率/校验没有可观察行为（termios 设置了也不改变字节流），spec 是 `dbg_transport::open` 收到的东西，断言它到位就是这条链最诚实的观察点；接缝 1 的换型测试里串口一段钉了连接真开真关。另注：`crates/dbg-app/src/core.rs` 加了个 `#[cfg(test)] test_handle()`（页面会话的纯配置 connect 用不着真核心）。
3. **发送框页面状态读回**（65b68a0）：`PageInfo` 加 `send_text`（收发页是 `SendReceiveState::send_edit`，终端页恒空串；`#[serde(default)]`）——`pages`、`update_options`/`clear_counters` 等所有带 PageInfo 的回答都带它。落点测试 `page_session::send_text_is_page_state_readable_back_after_an_ai_send`：send 命令后 `pages` 带原文、hex 发送后 `send_text` 是回填的显示格式 `AA 0B 05`（M3 的 `hex_send_backfills_the_display_format_into_the_box` 语义经读回不回归）、update_options 写的与回答本身都取得回。
4. **发送框绑定页面状态（界面半边）**（f19e593 + 99e55aa）：`logic.ts` 加 `receiveSendText`（SendBoxEcho 状态机：核心那份变了、又不是自己同步在路上的才跟随；自己的回声不动），向量落 vitest；组件删掉 `selfSend` 记号与 `txBodyOf` 反推（函数与向量一并退役），人打字经节流 `update_options` 同步、回答翻新观察值，AI 写的经 App 500 毫秒轮询的 `page.send_text` 跟过来；自己 send 成功后观察值翻新成发出的那份（转义关着预加倍的那份恰好等于核心框，框不动；HEX 发送核心回填显示格式，轮询会把框对齐成显示格式——与接口语义一致，界面如实跟随）。
5. **收发页表单接线**（99e55aa）：串口五控件解锁（波特率文本框 + 数据位 5/6/7/8 + 停止位 1/2 + 校验 无/奇/偶 + 流控 无/RTS-CTS/XON-XOFF，默认 115200 8N1 无流控），波特率正整数拦法照端口拦法的样式；connect 参数带 `conn_type`（四型）、串口参数或网络目标。场景改写 `sr.spec.ts` 连接区那条：控件 enabled 断言 + 端口拦截照旧 + **表单驱动 connect 的端到端**（本机 node:net 起真服务填进表单，点打开核心换型连上，发送框的字节对面真收到，关掉回已关闭）。
6. **TCP Server 端到端**（b9df67c）：新场景「起 TCP Server 页，本机 client 连入，客户端栏可见、选断生效」——表单选本机地址（**明确选 127.0.0.1：`list_addresses` 回环排最后、默认选第一个枚举地址，那往往是本机网卡地址，绑在它上面 127.0.0.1 连不进——场景踩过这个坑**）、占端口点打开、node client 连入、客户端栏可见（轮询的 PageInfo.clients）、选中断开真断（client 看到 close，列表少它）。
7. **各项记忆照旧**：票 20 的记忆场景改了一处点击次序——tcp-client 的「打开」点击现在是真的发起连接（127.0.0.1:1 马上被拒），等页面回已关闭再换型，否则「连接中」会把下一次点击吃成关闭；记忆键与断言一字未动（历史首项改成了场景里填的 127.0.0.1）。
8. **给合并者/后续票的三则**：其一，票 18 的 `pageArea.test.ts` 夹具补了 `send_text: ''`（PageInfo 新必填字段，类型层的连锁，一行）；其二，`SendReceivePage` 的读回依赖 App 的 500 毫秒轮询带 `page.send_text`，票 19 的页面列表事件若替换轮询，事件载荷里必须继续带 PageInfo（含 send_text），不然读回断流；其三，**共享 target 的坑（本机多人并发时）**：多个 worktree 共用一个 CARGO_TARGET_DIR 时，同元数据的 rlib 与最终二进制的规范名互相踩（后链的盖先链的，dep-info 也被改写），本票 e2e 一度跑在别的 worktree 的核心上——`just e2e`/`just check` 的 e2e 步骤要用 worktree 自己的 target（本票把 CARGO_TARGET_DIR 留空、CARGO_INCREMENTAL=0，本地 target 约 1.7G）。

**2026-12-08 M4 收口：接口三缺口全落、双轴评审与修复全落（77a09f1 已并入 main，复跑 check 全绿 vitest 113 / e2e 54）。评审修复 A/C 触及本票表单与解析（serialOptions/portInput 共享模块），回归全绿。翻 ready-for-human，待维护者验收。**
