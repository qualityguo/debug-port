# 1: ui_shell 测试在全量负载下撞 pty 读超时（基线可复现，非新引入）

**Status:** ready-for-agent

**Type:** task（测试稳定性，无功能变化）

## 问题

`crates/dbg-app/tests/ai_input.rs` 的 `ui_shell_typing_and_sending_stay_human` 在全量 `cargo test --workspace` 负载下偶发 pty 读超时挂掉；单跑稳定全绿（6 连全过）。

## 证据（2026-12-09，票 06 实现过程中发现）

- 全量跑挂、单跑 6/6 过。
- 在基线 `828e6c6`（integration 含票 01/02/03 时）stash 后复现同样挂——**预存问题，非票 06 引入**。
- 现场记录见 `.scratch/ai-input-visibility/issues/06-record-ai-prefix.md` 的 Comments。

## 修复方向（供 triage 参考）

- 测试内的 pty 读取超时/重试参数按测试意图放宽（等的是确定性事件，不是竞速）；或参照 e2e 的先例（commit 3fbc25f 对时序敏感用例做受控重试）在 Rust 测试层定一个口径。
- 不建议简单调大全局超时掩盖问题；先确认超时发生在等哪一步。

## 备注

- 与 `.scratch/cli-test-isolation/` 立的票同属「测试在全量负载下不稳」家族，但失败模式不同（那边是发现目录隔离缺口，这边是 pty 时序），分开立票。

## 分诊（2026-12-09，转 ready-for-agent）

**结论：低频但真实的负载抖动，按原方向收窄后转 ready-for-agent。**

- **证据补充**：2026-12-09 全天两个特性（ai-input-visibility、reorder-stable-identity）施工与评审修复共十余次整 workspace 运行，本用例**零复现**（原始一次复现与基线 828e6c6 复现见上，仍成立）——判定为负载相关的低频抖动：本地难复现，CI 满载环境是主战场。
- **修复口径收窄为两步**：第一步只读诊断——确认超时发生在等哪一步（票面已要求，先做这步再动代码）；第二步按结论落修——若属测试侧等待窗口过窄，改写成确定性等待（对齐 e2e harness `waitPageState` 的思路）；确有竞速需求的用例才上受控重试（先例：commit 3fbc25f）。不动全局超时。
