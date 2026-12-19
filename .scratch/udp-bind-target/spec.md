# UDP 双地址模型恢复（本机 bind + 发送目标）

Status: resolved（2026-12-16，commit e0683c3，票 01）

## 背景

2026-12 人工核对发现：UDP 的收发页没有「本机IP/端口」，且整条发送链路接错了。

- 设计语义（`crates/dbg-transport/src/net.rs`、docs/功能设计.md、旧版 Qt）：UDP =
  **本机地址:端口 bind 收**（数据报逐条到、带 sender 对端）+ **往远程主机 IP:端口发**，
  两个独立来源。
- 旧版：左栏「本机地址」+「端口」（bind），数据发送顶行「远程主机」可编辑下拉（发送目标，
  ≤8 条历史）；状态行「绑定 {host}:{port}」；发送时 remote 为空弹「请先填写远程主机 IP:端口」。
- 新版错位：UI 只有一个「远程主机」字段，`connect` 时拆成 host/port 发给核心，而核心把它
  **当本机 bind 地址**（`open_udp`）；发送路径 `page.rs` 守护任务里 peer 传 `None`，
  `udp_send` 报「UDP 发送要带目标 ip:port」后被吞——**UDP 发不出去**。

## 决策

1. **`connect` 的 host/port 对 UDP 就是本机 bind 地址**（核心语义已对，协议不动）：
   `""`/`"0.0.0.0"` 绑全部地址（旧 AnyIPv4）。UI 左栏 UDP 补「本机」+「端口」两行，
   与 TCP Server 同款（本机地址共用地址枚举下拉与 `listenAddr` 状态、端口共用 `port`
   输入与 `net.port` 记忆；标签两字「本机」，照 3.2em 标签宽的追加指示）。
2. **发送目标归「远程主机」栏**：值经 `update_options` 的新键 `udp_remote` 存进页面状态
   （运行时选项，随连接建；换连接/核心重启后由界面在打开成功时重推）。send 协议零改动
   ——MCP 的 AI 不需要知道 UDP 目标，页面按存着的远程主机发（旧版 remote_edit 的语义）。
3. **错误语义**：UDP 页 send 时远程主机没填或格式不是 `IP:端口` → 报错回到调用方
   （界面拦一遍，核心侧权威拦截；格式预检与 transport `parse_peer` 同规则）。
4. **TX 日志对端** = 远程主机栏的值（不再是 bind 地址）。RX 的对端照旧来自数据报 sender。
5. **`PageInfo.target`/摘要/tab 标题**仍显示 bind 的 `host:port`（连的是什么 = 本机收口）。
6. **历史记忆**：`net.udp_remotes`（≤8 条）在连接与发送成功时都写回（连接时写回保住
   「填了没连成也记住」的旧行为；发送写回照旧版语义）。

## Testing Decisions

- 核心 `page_session`：UDP bind 后 `update_options udp_remote` 指向本机真端口，send 的
  字节被对面的 UDP socket 实收；未填远程主机时 send 报错。既有「bind 打开即建立」测试不动。
- vitest：左栏 UDP 渲染本机/端口行、远程主机栏仍在发送卡顶行；usability 矩阵 udp 行更新。
- e2e（CI）：连接区场景改 UDP 表单断言；新增 UDP 端到端——node dgram 收端，界面填
  远程主机后发送，字节到得了对面；记忆场景随新表单调整。
- 观感（两行行的松紧、摘要措辞）归人工核对清单。
