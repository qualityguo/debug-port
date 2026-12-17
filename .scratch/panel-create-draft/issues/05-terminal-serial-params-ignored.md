# 05: 终端页的串口五参数不生效

**Type:** bug
**Status:** needs-triage

Spec: `.scratch/panel-create-draft/spec.md`（票 02 写票时读代码发现的既有缺口）

## 现象

终端页串口模式下，表单里的波特率、数据位、停止位、校验、流控五样改了不影响连接：串口连接始终按核心默认建立（115200、8 位、无校验、1 停止位、无流控）。五参数行可编辑，但不生效。

读代码得出，没有实测（PTY 不体现波特率）。

## 根因

两头都没把参数送到位：

- 外壳 `ui/src/shell/TerminalPage.tsx` 的 `toggleConnection`，串口分支的 `connect` 只带 `device`。注释原话：「本页的串口连接只发设备（参数由核心按默认建立，页面的既有语义不变），五样照旧只作表单态展示」。
- 核心 `crates/dbg-app/src/page.rs` 的 `PageSession::connect` 经 `refill_send_receive` 套用串口参数，这个函数对终端页直接返回「没动」；`SerialSide::apply_params` 只有这一个调用点。终端页的串口参数没有任何写入路径。

## 影响

- 界面误导：五参数行看着能改，改了没用。
- 票 02 的「改参数即重连」只能给收发页；终端页的弹层里这五样仍是摆设。

## 待裁

- 旧行为是不是有意：ADR 0004 以旧代码为准，旧代码不在本仓库，没核对。
- 修法候选：核心给终端页也套用 `connect` 带来的串口参数，外壳终端页的串口分支带上五样（`serialConnectParams`，与收发页同一份折算）。

## Comments
