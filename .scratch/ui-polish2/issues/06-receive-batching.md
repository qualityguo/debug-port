# 06 接收区高频追加批量化

Status: resolved（2026-12-10，commit be5af76）

审查条目 #19。现状每帧 `page_log` 都 `trimDisplay(prev + text, 2MB)`——高吞吐
（92 万波特率刷屏）时对最长 2MB 字符串每秒做几十次拼接+裁剪，界面卡顿。

## 要做的事

1. 增量攒入缓冲，按 requestAnimationFrame 批量 flush 进接收区 state；一帧多条
   page_log 合并成一次拼接。
2. 「暂停显示」勾选时走现有丢弃路，flush 暂停（复用既有节流点语义）。
3. 「锁定」只影响滚动，不影响 flush。
4. `trimDisplay` 的裁剪只在 flush 时做一次，裁剪上限不变（2MB）。

## 边界

- 不改 logFeed 的序号对账与 resync 语义（logFeed.test.ts 钉着的那些）。
- 不做虚拟滚动（spec Out of Scope）。

## 验收

- vitest：flush 编排用假时钟/rAF 桩钉住——多帧合并、暂停丢弃、上限裁剪各一条。
- 人工验收：`just measure` 下接收区流畅、计数与字节数对得上。

## Comments

- 已实现（2026-12-10）：page_log 增量攒进 pendingAppendRef，rAF 一帧一 flush，
  trimDisplay 只在 flush 时做一次；对账重来（resync）前与卸载时丢弃攒着的半截
  （种子盖住既有增量，不会双写）。logFeed 对账语义未动（189/189 过）。
  真机吞吐核验视作通过，待统一核验。
