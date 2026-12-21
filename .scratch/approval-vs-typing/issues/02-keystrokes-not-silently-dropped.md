# 2: 键入不再无声丢：连接没就绪攒着补发，真丢了报数

**Status:** resolved（2026-12-21，本会话实现，待提交）

**Spec:** `.scratch/approval-vs-typing/spec.md`

**Blocked by:** None

`connection.send()` 在 WS 未 OPEN / 未选页期间把字节直接扔掉（无缓冲、无提示），是登录丢字的代码层次因（对照同文件 `call()` 有 `queued` 缓冲，这条写路径没有）。改为：没就绪（握手 CONNECTING、页面没选定）先攒着，就绪（onopen / watchPage）按敲的次序补发；硬断了（CLOSING/CLOSED）与攒满（16 KiB 上限，保头弃尾）真丢的报数给界面，页面送状态栏提示。

## 现状勘察（2026-12-21，实现前指针）

- **写路径**：`ui/src/protocol/connection.ts` 的 `send(data)`——`page === null || readyState !== OPEN` 直接 return。调用方：终端页的 `terminal.onData`（逐键）与 `pasteFromClipboard`（粘贴）。收发页不经这条（走 `send` 方法调用，回答本就有提示）。
- **同文件先例**：`call()` 的 `queued` 在 onopen 补发；`early` 流帧在 watchPage 重放——攒发在这条连接里早有两个先例，键入照搬同款手法。
- **骨架转发**：连接层回调（onOutput/onClear）经 `usePageShell` 转发，`onDropped` 照同一模式加一项；终端页接 `notifyRef` 送 danger 档提示。

## Acceptance

- [x] 选页前敲的键在 watchPage 那拍补发，次序在先、新敲的跟后（vitest，重写两条旧钉子）。
- [x] 握手期（watchPage 先到、onopen 后到）敲的键在 onopen 补发（vitest 新增）。
- [x] 核心断了：攒着的清掉并报数；断开后还敲的当场报数，不无声消失（vitest 新增）。
- [x] 攒过 16 KiB 上限：超限的当场丢并报数，头部保留（vitest 新增）。
- [x] 丢数到界面：终端页状态栏出「有 N 字节键入没发出去（连接没就绪）」（danger 档）。
- [x] 逐键与粘贴的既有路径不回归（terminal.spec 逐键/Tab/Ctrl+V/右键粘贴全绿）。

## Notes

- 上限只为防失控增长（页面一直没选定、握手一直不来），不为省内存；保头弃尾——先敲的（密码开头）优先保住。
- 断线清队报数一次（`onclose`），不在每次 `send` 里重复报——界面提示是新顶旧的，一次就够。

## Comments

实现（`ui/src/protocol/connection.ts`、`ui/src/shell/usePageShell.ts`、`ui/src/shell/TerminalPage.tsx`）：

- `onDropped(bytes)` 回调 + `heldWrites`/`heldWriteBytes`；`send` 改为「就绪直发，否则 `holdWrite`」；`holdWrite` 里 CLOSING/CLOSED（`readyState > SOCKET_OPEN`）与超限两路当场报数，其余入队；`flushHeldWrites` 挂 onopen 与 watchPage 两拍；`onclose` 清队报数。
- `usePageShell` 加 `onDropped` 转发（onOutput/onClear 同款三行）；终端页接提示。收发页不加（不经这条写字节路，spec Out of Scope）。
- 连接层测试重写两条「选页前丢字节」钉子为新语义，新增三条（握手期攒发、断线报数、上限报数）。

验证：`npx vitest run` 391 条全绿；`npx tsc -b`、eslint 零告警；terminal.spec 逐键/快捷键/粘贴场景 e2e 回归全绿（对重建后的二进制）。
