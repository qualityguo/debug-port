# Spec: 设备下拉弹层限高（自绘候选层回归）

日期：2026-12-17。起因是用户反馈：网页端设备下拉（串口列表）展开后直接占据整个浏览器页面，没有任何高度限制——应该由页面定一个高度，超出的在层内滚动。

**Status:** resolved

## Problem Statement

本机没有 libudev，serialport 的回退扫描把 `/sys/class/tty` 里 `serial8250` 驱动注册的 32 个遗留 `ttyS*` 占位全端进下拉；原生 `<select>` 的候选层高度归浏览器管，CSS 够不着，三十来个选项一展开就近乎占满视口，选项再多（接了多个 USB 串口、或扫描到 PTY）只会更糟。

原生下拉的候选层是浏览器绘制的，页面无法限高。要「限到页面设置的高度」，设备下拉必须回到自绘候选层——`ui-polish3/04` 曾把自绘候选层（device-suggest）退役换成原生 select，本票在「限高」这个新前提下把自绘请回来，但形态不同：不再是输入框上的建议层，而是**触发钮 + 限高弹层**的整体替换。

## Solution

`connFields.tsx` 的 `DeviceSelect` 从原生 `<select>` 换成「触发钮 + 自绘候选层」：

- 候选层是绝对定位弹层，皮肤照卡头弹层同款变量（`--bg-menu`/描边/阴影/`menu-in` 微过渡），锚在触发钮下方。
- **高度归页面定**：`max-height` 钳住（约 7 行），超出内部滚动——这是本票唯一的目的。
- 开合照既有弹层机制：点击开/收、`pointerdown` 外点 + Esc 收（`useOutsideDismiss`）。
- 键盘可达：开层焦点进候选，方向键/Home/End 走候选，Enter 点选，Esc 收。
- 空态、选项文案、「已选路径兜底」的显示语义原样（`deviceOptions` 不动）；value 不在清单里时触发钮亮第一个候选（复刻原生 select 的显示规则）。
- 三处共用不变（收发页/终端页/新建草稿），e2e 的缝（`.conn-device`/`.term-port`）落在触发钮上。

## Acceptance

1. 候选层高度不超过页面定的 `max-height`，超出时层内滚动（e2e 量高）。
2. 点选、外点、Esc、键盘方向键的行为齐备；disabled 照旧置灰。
3. 收发页/终端页/草稿三处同一份组件，`deviceOptions` 兜底与选项文案不变。
4. vitest/tsc/eslint 干净；受影响的 e2e（空态断言等）改写后全绿。
