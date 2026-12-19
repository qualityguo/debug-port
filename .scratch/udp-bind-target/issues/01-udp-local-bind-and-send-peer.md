# 01: UDP 本机 bind 与发送目标接线

Status: resolved（2026-12-16，commit e0683c3）

spec: `.scratch/udp-bind-target/spec.md`（背景与决策全在 spec，本票只列落点）。

- [ ] 协议：`UpdateOptionsParams` 加 `udp_remote`；`ConnectParams` host/port 注释写明 UDP 是本机 bind。
- [ ] 核心：`SendReceiveState` 存 `udp_remote`（空串清掉）；`do_send` UDP 分支预检格式并把对端带给连接守护（`ConnMsg::Data` 加 peer）；未填报错；TX 日志对端改用远程主机值。
- [ ] 界面：左栏 UDP 补「本机」+「端口」行（复用 listenAddr/port 与 usability.listenAddr，矩阵 udp 行更新）；connect 改用本机地址/端口；远程主机栏 onChange 推 `udp_remote`、打开成功后重推；发送前拦未填/格式；udp_remotes 历史在连接与发送时写回。
- [ ] 测试：page_session 实收数据报 + 未填报错；vitest 表单断言；e2e 连接区/置灰/记忆随新表单改，新增 dgram 端到端。
- [ ] 文档：README、docs/功能设计.md、gen-types 生成物。

## Comments

- 2026-12：人工核对直接指出（「UDP 的收发页不应该也有本机 IP 和端口吗」），探查确认发送链路断（peer None 被吞）。实现随本票落地。
