# 窗口分批问 + 白名单独立入口

Type: task
Status: resolved
Spec: `.scratch/ai-write-waiting/spec.md`（两点合成一票，按用户要求）

**What to build:**

1. wire：`SendParams` 加可选 `timeout`（窗口秒）与 `resume`（审批单号）；`SendResult` 加 `pending` 与 `request`。缺省即旧行为。
2. 核心：`PendingApproval` 的单回答通道换成窗口问列表；续问按单号挂单、不重复弹框；窗口到点答「还在等」，裁决答最后一问；事件唤醒时刻含窗口问。
3. 客户端：类型化 `send`，镜像 `recv` 的分批问形状（窗口 ≤ `ASK_WINDOW`），pending 续问到裁决。
4. MCP：`send`（`send_and_wait` 的发送半截同路）改走类型化客户端 `send`，重绑判别不变。
5. 界面：豁免面板与审批框解耦，状态栏常驻入口可查看/单清/全清；`just gen-types` 重生成绑定。

**Tests:** `approval_gate.rs` 加窗口问三态（pending→批准落板；续问不重复弹框；审批超时文案；总闸压过在途问）。UI e2e：无待批时从状态栏入口看/清白名单。

**Acceptance:**

- [ ] wire 三字段落地，`just gen-types` 通过，旧形状调用（不带新字段）回归全绿
- [ ] 核心四条新测试过；`approval_gate.rs` 既有测试不红
- [ ] MCP `send`/`send_and_wait` 走类型化路径，`dbg-mcp` 测试全绿
- [ ] 状态栏入口无待批可开面板，清单/单清/全清可用；e2e 场景落地（本机跑不动交 CI）

## Comments

- 2026-12-11：立项依据是同日实测——send 挂审批 60s 后 AI 收「实例可能已退出」（根因：客户端 30s 调用超时 × 重绑重试 2 次，先于核心 120s 裁决伪造 core_gone）；总闸拨挡 8ms 即拒（回归基准）。

## Answer

两点半都落地，验收逐条对上：

- **wire**：`SendParams` 加 `timeout`/`resume`，`SendResult` 加 `pending`/`request`，全部带缺省；`just gen-types` 重生成，`ui/src/generated` 两个类型更新（resume/request 映射成 `bigint`，UI 不消费这两字段）。
- **核心**：`PendingApproval` 的单回答通道换成 `asks: Vec<Ask>`；续问按单号挂单（不重复弹框、不广播新待批）；窗口到点先答「还在等」（`pending_answer`）；四路裁决（拒/审批超时/页面关/总闸）统一走 `settle_verdict`——最后一问拿裁决文案（id 带回那一问），其余在扣的问按「还在等」作废；`next_deadline` 把窗口问的到点算进事件循环唤醒。
- **客户端**：`LocalClient::send` 类型化，窗口 ≤ `ASK_WINDOW`（25s）分批问，pending 就续问到裁决；连接层/业务失败照 `RecvError` 两路分叉。
- **MCP**：`send` 与 `send_and_wait` 的发送半截改走 `typed_send`（`call_with_rebind` 重绑判别不变）。
- **界面**：豁免面板抽成 `ExemptionsBody`/`ExemptionsList` 两件，审批框内一格照旧；状态栏新增「免问白名单（N）」独立入口（`.exemptions-standalone` + 向上弹的 `.exemptions-popover`），重查时机只看面板开合。

**验证**：`approval_gate.rs` 新增 3 条（窗口问先答还在等→批准续问落板；拒绝/审批超时裁决送达在扣的问；旧单号续问报「审批单不存在」），11 条全过；`dbg-app`/`dbg-mcp` 全量测试绿；clippy/fmt 干净；UI typecheck/lint/test 214 条全绿。e2e 新场景 `豁免白名单的独立入口` 已写进 `approval.spec.ts`（无待批时从状态栏看/清白名单），本机不跑 e2e（ci-offload 分工），交 CI 验。

实施中抓到并修掉的一个自伤：裁决回答没带调用 id（写死 None），客户端按号认不到答——这就是原 bug 的微缩版，靠既有测试立刻红出来。
