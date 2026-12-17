# 03: 全量设置写的跨写者竞态（tabs 写回 vs saver 写互相顶掉）

**Type:** task
**Status:** needs-triage

Spec: `.scratch/panel-create-draft/spec.md`

## 现象

「各项记忆」e2e（sr.spec）偶发丢键：草稿确认写下的 `net.remote_hosts` / `net.port` 刷新后消失（本机 solo 失败率 ~10-30%），CI 靠 retries 掩盖。同族还见过 `input.loop_interval` 写回丢失。

## 根因

全量设置的「读全量→写全量」写者有多个，彼此无全序：

- 外壳页签写回（App tabs effect）：裸的 `get_settings` → `set_settings`，清单/选中一变就写；
- 每条草稿一个 saver 实例（`createSettingsSaver`，confirm 那拍 `saveFresh`）；
- 每条收发页一个 saver 实例（UDP 远程历史写回等）。

票 23 的 saver 只排**自己实例内**的写；跨实例的读/写两拍可以交错（A 读、B 读、A 写、B 写 → B 拿 A 写之前的快照整份顶回）。草稿确认那拍恰好同时触发两条（确认的参数记忆写 + new_page/选中变化的 tabs 写），窗口最紧。

## 已落的缓解（本次实现）

`logic.ts` 增模块级 `serializeSettingsWrite`（跨写者串行队列），两处接入：

- saver 的 `saveWith` 全体过队列（实例内队列外再套一道全序）；
- App tabs 写回过队列。

浏览器侧全部设置写者跑同一条 JS 线程，这条队列即全序；「各项记忆」solo 14/14 全绿（修复前 ~1/4）。

## 残余风险（本票待裁决的部分）

- core 侧 `update_options` 是单消息按键合并，与客户端队列的「读→写」两拍仍可能交错：队列里某笔 set_settings 的读落在合并前、写落在合并后，会把刚合并的键顶回去（`loop_interval` 偶发丢失即此）。彻底关掉要 core 侧动作（`set_settings` 按顶层键合并 / 或 `update_options` 也走客户端读改写并进队列），动 wire 语义，另票裁决。
- 多客户端（MCP 的 `set_settings`）与本页队列之间仍无全序，同上归 core 侧裁决。

## Comments
