# 4: 核心：全局屏蔽 AI 写开关（存核心、不落盘、拒绝写、报错、广播）

**Status:** ready-for-agent

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 3）

**Blocked by:** 02（共用事件通道约定）

- 核心加全局布尔 `ai_write_allowed`（初值 true，**不持久化**，不进 settings，重启复位）。
- 新方法 `set_ai_write_allowed { allowed }`（界面外壳和 MCP 都可调）；拒绝路径在 MCP `send`/`send_and_wait` 的写入口（02 打来源标的地方）：`ai_write_allowed == false` 且来源是 AI 时拒绝，业务层错误文案「人已在界面屏蔽 AI 输入」。
- 只挡写：`screen`/`recv`/`wait_for`/`screen`/`log_export`/只读方法与 `transport_open/close`、`gui_*` 等连接管理全部不受影响；人（界面外壳）的键入与粘贴不受影响。
- 开关变化广播事件 `ai_write_changed { allowed }` 给所有外壳。
- 单测：屏蔽后 MCP send 被拒（文案正确）、人键入照常、recv 照常；解除后恢复；重启核心恢复 true；事件广播到达两个外壳。

## Acceptance

- [ ] 屏蔽态下 AI 写被拒、只读与人操作不受影响。
- [ ] 开关不落盘，重启复位允许。
- [ ] `ai_write_changed` 事件广播。
- [ ] `cargo test --workspace` 全绿。
