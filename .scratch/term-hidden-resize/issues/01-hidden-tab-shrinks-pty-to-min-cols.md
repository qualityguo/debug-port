# 1: 切走的终端标签被缩到最小行列：回来时提示符按 4 列碎成竖条

**Reporter:** 用户报告 + 截图（2026-12-08）：开两个终端页，在 A 页 `clear` 后切到 B 页再切回，画面残留被按约 4 列宽度换行的提示符碎片（`in@l`/`ocal`/`host`/`704`/`wor`/`kspa`/`ce]$`），上方另有一行完好的提示符。

**Status:** resolved（2026-12-08 清账：修复已落地，commit 6185423）

## 现象

- 终端页在后台（标签切走）待过一阵后，屏幕上新输出的文本按极窄的列宽（约 4 字符）换行。
- `gridFromViewport` 的下限正好是 4 列 2 行（`ui/src/shell/termGrid.ts`），与截图碎片宽度吻合。

## 根因

`TerminalPage` 的连接与 xterm 实例在标签切走后**不卸载**（「看过闩」`everActive`，外壳用 `hidden` 属性藏槽位，`ui/src/App.tsx` 的 `.page-slot[hidden]`）。隐藏槽位的 `clientWidth`/`clientHeight` 掉到 0，`ResizeObserver` 照样触发，150 毫秒后：

1. `terminal.resize(4, 2)`——xterm 自身按 4 列把缓冲重排；
2. `set_term_size { cols: 4, rows: 2 }`——核心把远端 pty（SSH 时）也缩成 4 列。

此后远端 shell 打印的每个提示符都被 pty 按 4 列真正折行（这些换行是字节流里的真 `\r\n`，回来时放大列宽也无法还原）；界面这半边 xterm 缓冲也被按 4 列重排。切回来时 ResizeObserver 虽然把行列调回正常，但碎掉的提示符已经留在两边的缓冲里。

`clear` 只是触发条件：清屏后 shell 重打提示符，此时页面正藏在后台（或恰在切换瞬间），新提示符按 4 列折行——任何在后台标签里到达的输出都会中招。

## 修复方向

隐藏（非选中）或量不到尺寸（宽高 ≤10px，与挂载时的守卫一致）时不重算行列：ResizeObserver 回调里先看页面是否 `active`，不 active 直接返回；xterm 与核心的行列保持切走前的值。切回来时 ResizeObserver / 现有的「回来喊一次 resize」路径会把画面按当前行列重画（票 19 的既有行为），不需要新逻辑。

## Acceptance

- [ ] ResizeObserver 回调在页面非选中时不调用 `terminal.resize`、不发 `set_term_size`。
- [ ] 宽或高 ≤10px 时不重算行列（与挂载守卫同口径）。
- [ ] 现有测试全绿：ui vitest、Playwright e2e、cargo workspace。
