# 2: 收发页抽 useLogView hook（走查候选 1·收层日志视图）

**Status:** resolved（2026-12-20，分支 arch-deepening2-shell-01）

**Spec:** `.scratch/arch-deepening-2/spec.md`（决定 2）

**Blocked by:** 01（保存面板先立共享件，本票不再造本地保存面板 hook）

**What to build:** 把 SendReceivePage 六 cluster 中的「收层日志视图」收拢成 hook（暂名 `useLogView`），atoms 与 effects 收进 implementation，JSX 变薄。

- 收拢外壳侧组合：日志行组装（`logFeed` 的调用方一侧：seq 断档重同步、方向过滤、分栏过滤）、暂停/锁定两态、滚动钉底（含 `locked` 对钉底的抑制）、收发分栏、接收区高度拖动（recvHeight/dragging）、selectedClient。
- **本地接口一字不动**：`hex/log_mode/wrap/wrap_interval_ms/paused/rx_tx_split/rx_charset` 全归核心、开关照旧走 `update_options`（ADR-0002；`UpdateOptionsParams` 不动）；`locked`/`recvHeight`/`dragging` 是外壳本地视图状态，归 hook。
- `updateOptions`/`call` 依赖注入——接受依赖，不创造依赖；hook 不自开连接（连接生命周期已归 `usePageShell`）。
- 页面侧 `openPop`（`'more'|'autosend'`）保持原样（归票 04）。
- vitest 走 `srFakeConnection`：「点暂停→`update_options{paused}`→渲染停」「日志模式切换→行组装变化」「锁定→钉底抑制」等 wiring 用例——02f5484 那类 effect-dep 缺陷的单测落点。

## Acceptance

- [x] SendReceivePage 净减：useState/useEffect 数量前后对照进票评（31→18 useState、14→11 useEffect、2090→1869 行；对照见 Comments）。
- [x] wiring vitest 落位（上列三类至少各一条），对应 e2e 场景按减重纪律迁移并删除；几何/观感（分隔条拖动手感、字体栈浮动）留 e2e。三类：①暂停→`update_options{paused}`（开关矩阵一例钉全六个键）；②日志模式切换→`update_options{log_mode}`（行组装的界面半边：方向折算 + rAF 批量 flush 另有两例）；③锁定→钉底抑制的 wiring 面（locked 纯本地、不落核心）已钉；钉底本身的几何面（scrollTop）jsdom 量不出，留 e2e「接收区六项·锁定」。e2e 删除：sr.spec「TCP Server 客户端栏」整场景（选「全部」/选中单个的 peer 折算、断开提示、失败报错归 useLogView.test；真客户端连入的栏在场与选断生效仍由「TCP Server 端到端」保着）。
- [x] 本地接口零改动（`update_options` 参数照旧，generated 不动；`log`/`disconnect_client` 的 page 参数形状不变——hook 以 `pageRef()` 现查 + `pageId` 注入保住两处不同的现查语义）。
- [x] `npx tsc -b`、eslint 干净；vitest 全量绿；e2e 复跑数字随票（sr.spec 25 passed）。

## Comments

**实现记录（2026-12-20，分支 `arch-deepening2-shell-01`）**

- **落点**：`sendReceive/useLogView.ts`（386 行）+ `useLogView.test.tsx`（230 行、10 例，jsdom + renderHook + 替身 call/updateOptions/notify——`srFakeConnection` 是 vite 预览替身，不是测试夹具，票 01 的先例同款）。收拢：显示三 atoms、logFeed 接续（缓冲/rAF flush/方向折算/seq 缺口对账）、卡头选项镜像七开关（锁定例外纯本地）、滚动钉底两 effect、分隔条全套、clearReceive、selectedClient/disconnectClient。
- **接线**：hook 调用点在 `call`/`updateOptions` 之后（依赖注入）；`usePageShell` 的 `onPageEvent`/`ready` 闭包引用后声明的 `logView`（页面既有 `ready→updateOptions` 同款）。settings 写回经窄注入（`saveWrapInterval` lambda 走页面 `saveSettings`，`SettingsShape` 不进 hook）；分隔条存档同款收窄——hook 在 `onSplitterUp` 量好尺寸**传值**给 `onSplitterSettle(recv, sendHeight)`，`saveSplitter(recv, sendHeight)` 留页面，React Compiler 对「JSX 挂载的 hook 返回 ref 进 deps」的拒绝由此消解（`recvHeightRef` 随之不再外露；lastActive 沿上重播的等值护栏删去——同值 setState React 自己 bail）。
- **数字**：SendReceivePage 2090→1869 行（-221），useState 31→18、useEffect 14→11；vitest 39 文件 354 例全绿（基线 +1 文件 +10 例）；sr.spec 25 passed（客户端栏场景删除后 26→25）。
- **盘进/留下**：卡头与卡体 JSX、选项行、「⋯」弹层 JSX 留页面（票面纪律）；`saveSplitter` 的读改写与并发排队留页面（settings saver 职责）；`settleInterval` 瘦成 loop-only（`settleLoopInterval`，wrap 半边进 hook）并注明随票 03 整段归 useSendCard；`openPop` 原样（归票 04）。
- **偏离**：票面写的 vitest 载体是 `srFakeConnection`，实做走替身注入（票 01 既定口径，summary 已裁决）；「锁定→钉底抑制」的几何面在 jsdom 不可测，vitest 只钉 wiring 面（locked 不落核心），钉底行为留 e2e——票面「几何/观感留 e2e」条款本就覆盖。
