# 1: 审批门——AI 写默认必问 + 免问白名单 + 黑名单红警示

**Status:** resolved

**Spec:** `.scratch/ai-operation-modes/spec.md`

**Blocked by:** None

AI 的写目前直达板子（总闸全放时）。在核心 AI 写入口（总闸拒绝点同一缝，`WriteSource::Ai` 的 send 路径）实现统一判定链，所有页面种类、所有写形态（终端命令、文本帧、hex 帧）一致：

```
① 总闸挡了？→ 拒
② 免问白名单命中？→ 静默放行
③ 黑名单命中？→ 审批框 + 红警示
④ 其余 → 审批框，人点一下 → 放行
```

- **挂起语义**：命中审批的写挂起并广播「待批」事件，MCP `send` 阻塞等待（复用既有等待超时先例，超时视同拒绝）；外壳批准/拒绝后核心放行/落拒并广播结果。
- **审批框决定**：`允许`（默认；可勾「本次不再询问（「<class>」类）」折算成本会话此类免问，按命令首词或帧特征归类，核心内存）/ `拒绝` / `暂不处理`（收起，单据仍挂、状态栏提示唤回）；快捷键 Enter 批准、Esc 拒绝。黑名单命中时框面加红警示行。框上显示原文（文本或 HEX）。
- **黑名单（best-effort 荧光笔，只警示不拦截）**：`rm -rf /`、`reboot`/`shutdown`/`poweroff`、整盘 `dd` 与块设备重定向、`mkfs`、烧写工具名、装卸驱动、写 `/sys` `/proc`、`devmem`。不承诺完备。
- **白名单**：会话级内存态（重启清空）；会话内可查看与清除豁免条目。
- **边界**：人自己的写与界面 send 不过审批门；总闸压过白名单与待批（拨挡即全停）。

## Acceptance

- [ ] send 默认挂起：不批准不落板；批准后落板、拒绝后 AI 收指路文案；超时视同拒绝。
- [ ] 判定链顺序有测试：总闸 > 白名单 > 黑名单警示 > 默认审批；总闸拨挡压过白名单与在途待批。
- [ ] 决定交互：允许只放当前条；勾「本次不再询问」再允许后同类不再弹框；会话内可查看/清除豁免；暂不处理单据仍挂。
- [ ] 黑名单命中走审批且红警示，不单独拦截；人写与界面 send 不受审批约束。
- [ ] hex/二进制帧同样过审批门（框上 HEX 原文可读）。
- [ ] `cargo test --workspace` 全绿。

## Comments

实现（分支 `aiom/01-approval-gate`，基线 c8751b7）：

- **判定链在核心 `Core::send`**（总闸拒绝点同一缝，`WriteSource::Ai` 的入口）：①总闸 → ②免问白名单（`exemptions`，会话内存态）→ ③④进审批（黑名单命中只多带警示行，不拦截）。归类与黑名单荧光笔是纯函数，在 `crates/dbg-app/src/approval.rs`（含单元测试）：终端页文本按首词归，文本帧/hex 帧按整段原文归（保守不放）。
- **挂起语义**：命中审批的 send 扣在核心 `pending_approvals`（`parked_recv` 同一模式：回答押着、deadline 纳入核心定时器）。`resolve_approval`（allow-once / allow-class / deny）、超时（默认 120 秒，测试用 `DEBUG_PORT_APPROVAL_TIMEOUT_SECS` 缩短）、总闸拨挡、页面关闭，四条落定路都答原调用方并广播 `approval_resolved`（先于回答，收银台次序）。落拒文案指路（拒绝/超时/总闸三句），不拒之门外。
- **wire 全增量**：`CoreEvent` 加 `approval_pending`/`approval_resolved`；方法加 `list_pending_approvals`/`resolve_approval`/`list_exemptions`/`clear_exemptions`；`just gen-types` 已重生成 TS 生成物（u64 单号标 `ts(type = "number")`）。
- **MCP**：`send` 工具说明立审批规矩；send 阻塞至批准、拒绝收指路文案（`crates/dbg-mcp/tests/approval.rs`）。授权面（resolve/白名单增删）不在 MCP 工具清单里。
- **外壳**：`ui/src/shell/approval.ts`（单据状态机：连上查 `list_pending_approvals`，之后事件跟随；vitest 3 条）+ `App.tsx` 审批框（原文/HEX 标注、黑名单红警示行、三选按钮，一屏一张）。
- **既有测试**：AI send 默认必问后原先直达的测试会挂，统一给不测审批的夹具挂 `dbg_app::testutil::auto_approve`（后台替界面点放行）。
- **边界兑现**：人写与界面 send（带 Origin 的界面外壳）不过门；总闸拨挡压过白名单与在途待批（有测试）。

验证：

- `cargo test --workspace` 全绿（approval_gate 7 条 + dbg-app approval 单元 6 条 + dbg-mcp approval 2 条 + 既有全量）。
- ui：`npm run typecheck`/`vitest`（187 条）绿；`npm run lint` 仅剩基线既有的两处 error（SendReceivePage，stash 后在基线上同样存在）。
- e2e 未跑：票据验收口径只要求 `cargo test --workspace`；外壳侧审批框的 e2e 归实机联调（票 02 的意图字段是框的输入，联调时一并验）。

### 2026-12-11 评审修复轮 Comment（hex 帧的口径裁决）：

评审确认：hex 帧不解读、不进黑名单层。帧是字节不是 shell 语法，黑名单荧光笔（`danger_reason`）只认文本命令；hex 帧统一走审批门默认层（照常挂单等人批），框上以带空格的 HEX 原文展示（解析失败退回原串）。免问归类（`write_class`）对 hex 帧按整段原文归——保守不放，不因"看起来像某命令"而放宽。
