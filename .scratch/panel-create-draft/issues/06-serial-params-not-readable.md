# 06: 页面当前的串口参数读不回来

**Type:** bug
**Status:** resolved（2026-12-19，随票 05 一并落地——表单播种需要它）

Spec: `.scratch/panel-create-draft/spec.md`（票 02 写票时读代码发现的既有缺口）

## 现象

页面的串口参数（波特率等五样）只活在外壳的表单 state 里。`SendReceivePage` 挂载时是默认值，只有人在这个表单里改过才变。页面信息不带串口参数，设置里也不记。

会显示不准的情形：

- 草稿用 9600 建出的页，连的是 9600，页面表单里却是 115200；
- 刷新网页后回默认值；
- AI 经 MCP 改过之后，外壳还显示旧值。

读代码得出，没有实测。

## 根因

- `ui/src/shell/sendReceive/SendReceivePage.tsx`：`serialParams` 初值是 `DEFAULT_*`，唯一的写入点是表单的 `onChange`。`conn_type` 有「跟随核心」的对齐效果（panel-create-draft/01 偏离 7），串口参数没有同款。
- 核心 `SerialSide.params` 存着生效中的参数，但 `PageInfo` 不带，`get_settings` 里也没有串口相关键（`ui/src/generated/` 里只有 `ConnectParams` 有 `baud`）。

这也是 ADR 0002（状态归核心）的一处漏：核心有一份，外壳读不到，只好自己另记一份。

## 影响

票 02 的「⋯」弹层声称显示本页的连接参数，在上面几种情形下显示的是陈旧值。人在弹层里改一次之后才对上。

## 修法候选

- `PageInfo` 带上生效中的串口五参数，外壳表单照 `conn_type` 的做法跟随核心（先例：panel-create-draft/01 偏离 7）。核心与本地接口各加几个字段。
- 或在设置里记一份最近一次的串口参数——只修「刷新后回默认」，修不了 MCP 改过的情形。

## Comments

- **2026-12-19 实现（修法候选一，与票 05 同批）**：`PageInfo` 增可选 `serial_params`（wire 新类型 `SerialParamsInfo`：baud/data_bits/stop_bits 数值，parity/flow_control 用 `connect` 收的同一套标签——读回的值可以原样喂回去；`serde(default)` + 缺省不序列化，旧客户端无感）。串口模式的页面才带（收发页/终端页的串口连接），网络与 SSH 页是 `null`。折算在 `page.rs` 的 `serial_params_info`，生成物经 `just gen-types` 落 `ui/src/generated/SerialParamsInfo.ts`。
- **外壳**：`connTarget.ts` 增 `seedSerialParams(page)`（与 `seedFromTarget` 同住的播种折算，单测钉住），`SendReceivePage` 与 `TerminalPage` 挂载时从 `page.serial_params` 播种，非串口页保持表单默认。**范围收窄**：只做挂载时一次播种，不做票面候选的「跟随核心」沿上跟随——表单是人的编辑面，轮询驱动的方法回写会把人正在打的字顶掉（`send_text` 有「自己的回声不动」的护法，串口参数没有对应概念）。AI 改参数后表单陈旧的窗口留在刷新/重开弹层时自愈；真要做沿上跟随得先有「改动归属」的记号，另案。
- **测试**：集成 `page_session.rs` 增 `serial_params_read_back_from_the_page_info`——启动页按 spec 的 115200 8N1 读回如实、SSH 页不带、connect 改 9600 后读回跟着翻新；纯折算单测在 `connTarget.test.ts`。修复前的说谎情形（草稿 9600 连着、表单 115200）自此由读回堵住。

