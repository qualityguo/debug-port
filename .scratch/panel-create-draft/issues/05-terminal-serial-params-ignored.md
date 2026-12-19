# 05: 终端页的串口五参数不生效

**Type:** bug
**Status:** resolved（2026-12-19，按修法候选落地；旧行为已核实——参数生效是旧语义）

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

- **2026-12-19 悬案告破**：票面「待裁：旧行为是不是有意（旧代码不在本仓库没核对）」——旧版就在本机 `/home/ghq/qt/debug-assistant`，`terminal.py:620-631` 的 `open_port` 用表单五控件建连接（`baud_combo`/`databit_combo`/`parity_combo`/`stopbit_combo`/`flow_combo` 逐项读）。参数生效是旧语义，新版不送是**回归**不是有意，ADR 0004「以旧代码为准」支持修。
- **现象精确化**：不是「始终按默认」——`--serial` 带 spec 起的页，核心一直按 spec 参数连（`from_startup_spec` 落进 `SerialSide.params`，`connection_spec` 用它）；表单既看不见也改不了（永远显示默认值）。`new_page` 新开的页才是纯默认。真正缺的是「人改参数」这条通路：`refill_send_receive` 对终端页返回没动（`apply_params` 全库唯一调用点在收发页路径）。
- **实现（两头）**：核心——`refill_send_receive` 加终端页分支，串口模式套用 `apply_params`，走票 04 的 `Refilled` 判定（参数变了且连接开着 → 断旧重连，与收发页同一语义）；SSH 模式不收（凭据照旧「下次打开才生效」，M0 语义）。外壳——`TerminalPage` 的 `connectWithForm` 串口分支带 `serialConnectParams(serialParams)`（与收发页同一份折算）；五参数行改动置改动标记（「按新参数重连」为它们出）；表单初值从核心读回播种（票 06）。`功能设计.md`「五参数只作展示、不进 connect（票 05 待裁）」翻正。
- **测试**：`page.rs` 单测两张——`connect_changing_only_serial_params_reopens_an_open_terminal_page`（本票场景）、`connect_serial_params_on_an_ssh_terminal_page_change_nothing`（SSH 页不受串口参数影响）。缝同票 04（`from_startup_spec` 建会话 + `core::test_handle`）。

