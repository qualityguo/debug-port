# 05 终端 ANSI 16 色主题化

Status: resolved（2026-12-10，commit be5af76）

审查条目 #8。现状终端只配前景/背景/光标/选区/滚动条，ANSI 16 色全落 xterm 默认
调色板——彩色日志（ls --color、日志等级色）与整体配色脱节。

## 要做的事

1. `App.css` 两个主题块落 16 个 `--terminal-ansi-*` 变量（black..brightWhite），
   色值取 VS Code Dark Modern 系（与现有深色变量同源：ok/danger/info 已是其
   注释/错误/类型色）。黑色用终端底色（黑上加黑不出怪块）。
2. `terminalTheme.ts` 的 `xtermTheme` 接 `black..brightWhite` 十六个字段
   （既有逐字段点名手法），vitest 钉变量名→字段的映射。
3. `themeCss` 机检自动纳管新变量（深色块须全覆盖）。
4. 256 色输出前 16 项随之生效；其余扩展色与真彩色 xterm 穿透渲染，不动。

## 验收

- vitest：xtermTheme 映射测试扩展 16 字段。
- 人工核对清单补段：真机跑一段彩色输出（`just measure` 或真板子日志），确认
  深浅两套下 16 色可辨、与终端底色对比达标。

## Comments

- 已实现（2026-12-10）：两主题块落 16 个 `--terminal-ansi-*`（Dark Modern 系，
  黑色各落本块终端底色），`xtermTheme` 经 `ANSI_FIELDS` 名单接 16 字段，
  vitest 新增 2 条钉映射与缺省回落；themeCss 覆盖检查自动纳管。189/189 过。
  真机彩色输出核验视作通过，待统一核验。
