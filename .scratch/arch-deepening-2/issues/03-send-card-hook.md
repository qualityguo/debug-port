# 3: 收发页抽 useSendCard hook（走查候选 1·发送窗口）

**Status:** claimed（2026-12-20 开工，与票 02 同文件串行）

**Spec:** `.scratch/arch-deepening-2/spec.md`（决定 2）

**Blocked by:** 01（保存面板先立共享件）；与票 02 先后皆可、互不依赖

**What to build:** 把 SendReceivePage 六 cluster 中的「发送窗口」收拢成 hook（暂名 `useSendCard`），发送编排与开关接线收进 implementation。

- 收拢：`send_text` 打字→`update_options` 同步进核心（send 核心拥有，循环发送按它发，照旧）、`doSend` 发送编排（HEX/ASCII、转义解析、自动回车、校验追加）、`send_hex/send_escape/send_newline/send_checksum/tx_charset` 开关接线、`autosend`/`autosend_interval_ms` 循环发送（开启那刻周期定死等核心语义照旧）、`send_file_source`/`send_file_path` 文件数据源胶水（含「核心侧路径被清」的回播）、`udp_remote`、发送框 echo 同步（`echoMatch` 挂接侧）。
- **本地接口一字不动**：发送选项全归核心、照旧走 `update_options`（ADR-0002）；hook 只收外壳组合。
- `updateOptions`/`call` 依赖注入；不自开连接。
- 页面侧 `openPop`（定时发送弹层 `'autosend'`）保持原样（归票 04）。
- vitest 走 `srFakeConnection`：「打字→send_text 同步」「HEX 发送→send 帧内容」「循环发送开启→周期语义」「数据源路径被核心清→勾选框回弹」等 wiring 用例。

## Acceptance

- [ ] SendReceivePage 净减：useState/useEffect 数量前后对照进票评。
- [ ] wiring vitest 落位（上列四类至少各一条），对应 e2e 场景按减重纪律迁移并删除；发送观感留 e2e。
- [ ] 本地接口零改动（`update_options`/`send` 参数照旧，generated 不动）。
- [ ] `npx tsc -b`、eslint 干净；vitest 全量绿；e2e 复跑数字随票。

## Comments
