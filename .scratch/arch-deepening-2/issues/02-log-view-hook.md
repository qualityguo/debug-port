# 2: 收发页抽 useLogView hook（走查候选 1·收层日志视图）

**Status:** ready-for-agent

**Spec:** `.scratch/arch-deepening-2/spec.md`（决定 2）

**Blocked by:** 01（保存面板先立共享件，本票不再造本地保存面板 hook）

**What to build:** 把 SendReceivePage 六 cluster 中的「收层日志视图」收拢成 hook（暂名 `useLogView`），atoms 与 effects 收进 implementation，JSX 变薄。

- 收拢外壳侧组合：日志行组装（`logFeed` 的调用方一侧：seq 断档重同步、方向过滤、分栏过滤）、暂停/锁定两态、滚动钉底（含 `locked` 对钉底的抑制）、收发分栏、接收区高度拖动（recvHeight/dragging）、selectedClient。
- **本地接口一字不动**：`hex/log_mode/wrap/wrap_interval_ms/paused/rx_tx_split/rx_charset` 全归核心、开关照旧走 `update_options`（ADR-0002；`UpdateOptionsParams` 不动）；`locked`/`recvHeight`/`dragging` 是外壳本地视图状态，归 hook。
- `updateOptions`/`call` 依赖注入——接受依赖，不创造依赖；hook 不自开连接（连接生命周期已归 `usePageShell`）。
- 页面侧 `openPop`（`'more'|'autosend'`）保持原样（归票 04）。
- vitest 走 `srFakeConnection`：「点暂停→`update_options{paused}`→渲染停」「日志模式切换→行组装变化」「锁定→钉底抑制」等 wiring 用例——02f5484 那类 effect-dep 缺陷的单测落点。

## Acceptance

- [ ] SendReceivePage 净减：useState/useEffect 数量前后对照进票评。
- [ ] wiring vitest 落位（上列三类至少各一条），对应 e2e 场景按减重纪律迁移并删除；几何/观感（分隔条拖动手感、字体栈浮动）留 e2e。
- [ ] 本地接口零改动（`update_options` 参数照旧，generated 不动）。
- [ ] `npx tsc -b`、eslint 干净；vitest 全量绿；e2e 复跑数字随票。

## Comments
