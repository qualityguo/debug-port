# 25: 收发页连接语义补口：换型、串口全参数、发送框绑定页面状态

**What to build:** 票 20 实测的三处接口/接线缺口收口。核心侧（接缝 1）：`connect` 的连接语义对收发页生效——切型（serial/tcp_client/tcp_server/udp）与网络目标、串口全参数（波特率/数据位/停止位/校验/流控）真正传到串口打开；发送框绑定页面状态（M3 已立的 send_text 页面状态语义），替换票 20 的 txBodyOf 日志近似。界面侧（接缝 3）：收发页四种类型表单真正驱动连接；TCP Server 客户端栏端到端；AI 发送在发送框可见原文（票 17 留给 M4 的那条，按页面状态渲染）。

**Blocked by:** 20 (收发页界面).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md` User Stories 13–20、81。对应方案第 6 节对齐清单「收发页」段连接区条目、票 17 映射表第 6 条。测试走接缝 1（接口）+ 接缝 3（场景，板子那头接缝 4 充当）。

- [ ] 接口（接缝 1 测试）：收发页 connect 换型生效——serial/tcp_client/tcp_server/udp 四型都开得出、关得掉、换了型旧连接断
- [ ] 接口（接缝 1 测试）：串口全参数进 `ConnectParams` 并落到串口打开（按现有测试风格断言传参到位）
- [ ] 接口（接缝 1 测试）：发送框页面状态读回——AI send 后页面状态/回答可取回发送框原文；hex 发送回填显示格式的 M3 语义（`hex_send_backfills_the_display_format_into_the_box`）不回归
- [ ] 收发页表单接线：切型换表单、参数进 connect，替换禁用显示；非法端口拦截照旧
- [ ] TCP Server 端到端场景：起 TCP Server 页，本机 client 连入，客户端栏可见、选断生效
- [ ] AI 发送可见原文场景（票 17 映射表第 6 条）：AI 经接口发送后发送框显示原文
- [ ] 记忆不变：设备历史、远程主机历史照 20 落的键，`just check` 全绿

## Notes

- 缺口的实测记录在票 20 的 Comments（三处降级的理由与现状）；`ui/src/generated/ConnectParams.ts` 与 `crates/dbg-core/src/wire/methods.rs` 的 `SendParams` 是缺口现场。
- 旧版语义对齐点：`ipc.py` `_connect` 的全语义（ConnectParams 文档注释自称已照它，实际只对终端页开了换型）。
- 核心现状：`crates/dbg-app/src/send_receive.rs`（set_options/连接状态）、`crates/dbg-app/src/page.rs`（页面状态）；发送框页面状态语义先例 `page_session::the_send_side_options_are_page_state_and_the_loop_sends_by_them`。
