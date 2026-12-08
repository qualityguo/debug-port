# 01: MCP 自动拉起后，网址要容易拿到

**What to build:** opencode 场景下 MCP 自动拉起的是无头 serve（不开浏览器），网址只落在 `gui-autostart.log` 里，人想围观时不容易拿到。改进（维护者定稿：`debug-open` 单行为、只打印网址不开浏览器）：

1. `transport_list` 的回答里带上本实例的 `gui_url`（addr + `#` 片段令牌，MCP 侧拼好）——AI 被"网页地址是什么"时一句 `transport_list` 就能答。
2. `debug-open` 收编进仓库（`scripts/debug-open`）：**只打印网址，不打开浏览器**——打开网页是用户拿着网址后的下一步，工具不替他做；README 写明用法。

**Blocked by:** None.

**Status:** resolved

**Spec:** 无独立 spec，本票自足。对应 2026-12-08 的实际痛点：opencode 自动启动 debug-port 后，用户拿不到网页地址。

- [x] `transport_list` 回答带 `gui_url`：有实例时是 `http://addr/#token`，没实例时字段在、值为 null；工具描述说明用途。
- [x] `scripts/debug-open`：只打印网址，不开浏览器；无活实例时报错退出非零。
- [x] README 写明两个入口。
- [x] 测试：transport_list 两个形状（有/无实例）都有断言；`debug-open` 手验。（tools.rs 18 个测试全过；`debug-open` 手验输出网址、无实例时报错退出 1）

## Notes

- 发现文件在 `$XDG_RUNTIME_DIR/debug-port/instance*.json`，`InstanceInfo::url()` 已有拼网址的方法（`crates/dbg-app/src/discovery.rs`），方案 1 基本是顺手的事。
- `gui_url` 加在 MCP 工具的临时 JSON 上，不在本地接口的 wire 类型里，不用重跑 `gen-types`。
