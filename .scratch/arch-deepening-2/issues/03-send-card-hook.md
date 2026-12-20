# 3: 收发页抽 useSendCard hook（走查候选 1·发送窗口）

**Status:** resolved（2026-12-20，分支 arch-deepening2-shell-01）

**Spec:** `.scratch/arch-deepening-2/spec.md`（决定 2）

**Blocked by:** 01（保存面板先立共享件）；与票 02 先后皆可、互不依赖

**What to build:** 把 SendReceivePage 六 cluster 中的「发送窗口」收拢成 hook（暂名 `useSendCard`），发送编排与开关接线收进 implementation。

- 收拢：`send_text` 打字→`update_options` 同步进核心（send 核心拥有，循环发送按它发，照旧）、`doSend` 发送编排（HEX/ASCII、转义解析、自动回车、校验追加）、`send_hex/send_escape/send_newline/send_checksum/tx_charset` 开关接线、`autosend`/`autosend_interval_ms` 循环发送（开启那刻周期定死等核心语义照旧）、`send_file_source`/`send_file_path` 文件数据源胶水（含「核心侧路径被清」的回播）、`udp_remote`、发送框 echo 同步（`echoMatch` 挂接侧）。
- **本地接口一字不动**：发送选项全归核心、照旧走 `update_options`（ADR-0002）；hook 只收外壳组合。
- `updateOptions`/`call` 依赖注入；不自开连接。
- 页面侧 `openPop`（定时发送弹层 `'autosend'`）保持原样（归票 04）。
- vitest 走 `srFakeConnection`：「打字→send_text 同步」「HEX 发送→send 帧内容」「循环发送开启→周期语义」「数据源路径被核心清→勾选框回弹」等 wiring 用例。

## Acceptance

- [x] SendReceivePage 净减：useState/useEffect 数量前后对照进票评（票 02 后基线 18/11 → 本票后 10/8；2090→1869→1699 行；对照见 Comments）。
- [x] wiring vitest 落位（上列四类至少各一条），对应 e2e 场景按减重纪律迁移并删除；发送观感留 e2e。四类：①打字→send_text 同步（节流一发 + 自家回声不动框 + 别人写的跟走 + 关闭丢弃路，4 例）；②HEX 发送→send 帧内容（hex/text 互斥、转义加倍、自动回车、失败报错，3 例）；③循环发送开启→周期语义（开关落 autosend、周期落定三路齐落、非法回默认、autosendOff 只翻本地）；④数据源路径被核心清→勾选框回弹（沿语义两例）+ 挑/取消/关勾连路径清。e2e 删除：sr.spec「发送区六项」的文件数据源段（对话框开合/取消不点亮——hook vitest 接管；选中的完整流程仍由「文件图标与小片」场景保着）。发送观感（HEX 字节、校验和追加、置灰、Ctrl+Enter、断开自停、弹层收放）全留 e2e。
- [x] 本地接口零改动（`update_options`/`send`/`select_path` 参数照旧，generated 不动；键名 send_hex/send_escape/send_newline/send_checksum/tx_charset/autosend/autosend_interval_ms/send_text/send_file_path/send_file_source/udp_remote 逐一核对原页面）。
- [x] `npx tsc -b`、eslint 干净；vitest 全量绿；e2e 复跑数字随票（sr.spec 25 passed）。

## Comments

**实现记录（2026-12-20，分支 `arch-deepening2-shell-01`）**

- **落点**：`sendReceive/useSendCard.ts`（333 行）+ `useSendCard.test.tsx`（271 行、10 例，假定时器钉节流路；替身 call/updateOptions/notify——updateOptions 替身与真页面同构：内部走 call、失败如实带回）。收拢：发送框节流同步（setSendBox/syncSendBox/sendSyncTimer/echoRef + 读回 effect + dropPendingSync）、doSend 编排、五开关镜像（编码/转义/自动回车/校验和/发送字符集）、循环发送（toggleAutosend/周期落定/autosendOff）、文件数据源簇（fileDialog 'source'、openFileDialog/toggle/pick/cancel、lastPath 沿、send_file 沿对齐）。
- **udpRemote 的 atom 留页面**（连接簇的 connectWithForm/doSend 两处共用）：hook 注入只读值 `udpRemote` + `isUdp` 折算 + 窄化写回 `rememberUdpRemote`（net.udp_remotes 读改写与历史列表 setState 留页面）；设置写回同款窄注入 `saveLoopInterval`。`SettingsShape` 不进 hook。
- **接线**：hook 调用点在 useLogView 之后；`usePageShell` 的 ready dispose 改调 `sendCard.dropPendingSync()`；断开弹回 effect 留页面、落点换 `autosendOff()`（解构稳定引用进 deps——对象成员表达式会被要求整对象进 deps，沿上 effect 每渲染重跑）；settings 播种 effect 走解构的 `setAutosendInterval`。
- **数字**：SendReceivePage 1869→1699 行（本票 -170；两票合计 2090→1699），useState 18→10、useEffect 14→11→8；vitest 40 文件 364 例全绿（基线 +1 文件 +10 例）；sr.spec 25 passed。
- **留下**：定时发送弹层的开合（openPop 'autosend'）原样（归票 04）；卡头图标/弹层/发送框 JSX 留页面；「校验和追加在核心侧（send_checksum 选项）」——票面「校验追加」按接口现状落在开关接线，不在 send 参数。
- **偏离**：票面 vitest 载体 srFakeConnection → 替身注入（票 01/02 既定口径）；「开启那刻周期定死」是核心语义，外壳侧只钉开关与周期的 update_options 接线——票面「等核心语义照旧」条款即此。
