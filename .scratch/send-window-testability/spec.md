# Spec: 外壳半边的 send 窗口续问——可测化

Status: resolved（票 01 2026-12-11）
日期：2026-12-11。来自架构评审（本轮，报告存 `/tmp/opencode/architecture-review-20261211-000000.html`）候选 1 的拷问记录。

## 问题

AI 的写命中**审批门**时，外壳（`LocalClient`，MCP 与集成测试共用）在 `crates/dbg-app/src/client.rs:146-186` 按窗口分批续问：

- 每问带 `timeout = ASK_WINDOW = 25s`，调用超时 `CALL_TIMEOUT = 30s`。「窗口必须小于调用超时」这对不变量**只活在常量注释里**，编译器与测试都不知道。
- 循环里 `recv`（同文件 ≈:186 起）与 `send` 两条路径手写同型的「分批问 + 核心没了/业务错」出口。
- `ASK_WINDOW` 路径在真实时钟下不可测：没有注入时钟的缝（`Clock` trait 目前只在 dbg-mcp 的 wait 引擎里）。审批续问的核心半边测得很足（`approval_gate.rs` wire 层 + 门单元测试），**客户端半边的窗口/超时竞态只能靠集成测试慢跑**。

## 决定

- 范围只在 `dbg-app/src/client.rs`（外壳半边）；核心半边已由 `dbg-app/src/approval_gate.rs`（ADR 0007）收走，不动。
- 给客户端引入可注入时钟（形态动工时定：`Clock` trait 或「递 now」与门同款纪律），窗口/调用超时的竞态成为纯可断言的用例：窗口到点、恰在续问瞬间核心断开、调用超时先于窗口到点（不变量被破坏时必须显式报错而非挂死）。
- `ASK_WINDOW < CALL_TIMEOUT` 从注释升级为被测试钉住的不变量（构造性用例或 debug_assert，动工时定）。
- `send` 与 `recv` 的分批问收拢成一处同型循环（`send` 复用 `recv` 的窗口循环骨架，或反之），出口语义（`RecvError::{CoreGone, Reason}`）保持不变——错误分类学的整理是另一笔账，不在本票。

## 有意不做

- wire 形状、`resume` 协议语义、核心半边：零改动。
- `Response.code` 错误接力（评审候选 6）：不动。

## 顺序

独立可做；与 `.scratch/cli-test-isolation/` 都踩 client.rs，动工前看一眼那边的落修避免顶牛。
