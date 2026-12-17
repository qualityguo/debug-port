# 06: 页面当前的串口参数读不回来

**Type:** bug
**Status:** needs-triage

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
