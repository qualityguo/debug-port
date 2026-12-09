# 1: cli 测试整二进制跑会被 serve 测试的真实实例目录绊倒

**Status:** needs-triage

**Type:** task（测试基建修复，无功能变化）

## 问题

`debug-port/tests/cli.rs` 的 `mcp_lists_its_tools…` 用例在**整个测试二进制一起跑**时挂、**单跑**时过。根因是隔离缺口：serve 类测试的真实例占了默认实例发现目录，cli 测试全量扫描时把它当成自己的发现结果。

## 证据（2026-12-09，票 02 实现过程中发现）

- 整二进制 `cargo test -p debug-port` 挂；`cargo test -p debug-port --test cli mcp_lists_its_tools` 单跑过。
- 基线 79bdfd9（ai-input-visibility 动工前）同样挂——**预存问题，非本次引入**。
- 复现路径与现场记录见 `.scratch/ai-input-visibility/issues/02-core-ai-input-event.md` 的 Comments（票 02 收尾备注）。

## 修复方向（供 triage 参考）

给测试实例发现目录做隔离（如测试专用 `DEBUG_PORT_INSTANCE_DIR`，serve 与 cli 测试各用各的），而不是改测试跳过逻辑绕过去。

## 备注

- 与 ai-input-visibility 特性无关，建议独立修复；修复后 `cargo test --workspace` 的整二进制口径应稳定全绿。
