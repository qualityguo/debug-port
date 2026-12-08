# 1: MCP 源头拆分软约束：工具说明立规矩 + send 返回拆分 hint

**Status:** ready-for-agent

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 2）

**Blocked by:** None

AI 发长命令（多管道、`&&` 链）时回显难读。约束放在输入源头，软约束两半：

- `send`/`send_and_wait` 的工具说明（`SEND_AND_WAIT_DOC` 等，`crates/dbg-mcp/src/lib.rs`）补一条规矩：优先拆成多条命令分条发送；仅在必须保留管道 `|` 或短路 `&&` 语义时才连写。
- `send` 检测文本里含 `&&` 或 `;` 时，返回值附 `hint` 字段（非致命，不拒绝、不改动内容）：「命令含 &&/;，若语义允许建议拆成多条发送」。注意只对终端页提示（收发页不是 shell，不提示）；hex 发送不提示。

## Acceptance

- [ ] 工具说明更新，`transport_list`/tools list 断言测试相应更新。
- [ ] 含 `&&` 的终端页 send 返回带 hint；不含则无；收发页/hex 无 hint。
- [ ] `cargo test -p dbg-mcp` 全绿，workspace 不回退。
