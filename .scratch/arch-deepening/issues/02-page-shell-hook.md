# 2: 页面骨架抽成共享 hook（C3）

**Blocked by:** 无（与票 03 可并行）

**Status:** resolved（2026-12-09，分支 arch-deepening-shell-02，commit 5d46db2）

**Spec:** `.scratch/arch-deepening/spec.md`（决定 2）

**What to build:** 把 TerminalPage 与 SendReceivePage 逐字双写的「接线骨架」抽成第二个共享 hook（暂名 `usePageShell`），页面组件只留差异。

- **动工前先盘点**：对 `TerminalPage.tsx`（804 行）与 `SendReceivePage.tsx`（1468 行）做一轮逐字相同段盘点，产出清单进票评——只有两页完全一致的段才进骨架；貌合神离的段留在页面里。
- 骨架收拢的候选段（以盘点为准）：自开 `CoreConnection` 的生命周期（Terminal:261 / SR:268）、pages 轮询循环、`onEvent` 里 `pages_changed→follow` 路由（Terminal:289-294 / SR:296-300）、`ai_input|page_log` 按帧页号认领（Terminal:295 / SR:302）、串口枚举接线、记录开关 + FileDialog + listDir 胶水。
- 骨架挂接既有的 `usePageFollow`（不重写它）；**接口保持小**：页面差异（终端页仿真/逐键，收发页日志视图/发送六项/计数）不塞进骨架，经参数/回调表达。
- **顺带（C6 并入，spec 决定 7）**：把 EchoMatcher 的空闲编排抽成 `useEchoHighlight` hook 并挂接进骨架——假时钟可注入（「流停 150ms 冲半截」成为 vitest 一条用例）、色源注入（`aiEchoSgr` 的 CSS 变量读取移出组件事件路径）。它是终端页差异化行为，作为骨架挂接的独立 hook 存在，不进骨架本体。
- ADR 0002 约束不变：每页一条连接是每读者状态（流偏移、解码状态），骨架只收接线，不收状态。

## Acceptance

- [x] 盘点清单进票评：哪些行进了骨架、哪些留下、留下的理由。
- [x] 两页面改经骨架接线后，`ai_input` 染色、`[AI]` 前缀记录、换位跟随、记录文件、串口扫描等既有 vitest/e2e 场景复跑全绿（reorder/terminal/sr 三组至少 35 条）。
- [x] `useEchoHighlight` 落位：「流停 150ms 冲半截回显」是 vitest 一条用例（fake timers），不再依赖 e2e 覆盖；色源注入后组件事件路径里没有 CSS 变量读取。
- [x] 「第三遍抄写」路径成文：骨架在票评里给出一张新页面种类的最小接线示例（或测试桩），证明接口真的小。
- [x] `just quick` 与前端三件套（typecheck/lint/vitest）全绿；e2e 复跑数字随票。

## Comments

（2026-12-09 合并进 arch-deepening-integration）

**分支与 commit**：`arch-deepening-shell-02`，四个 commit——`9bc52cc` 抽 useEchoHighlight（EchoHighlight 纯逻辑类 + 假时钟/色源注入）、`09428b3` 抽 usePageShell 骨架、`1fcffc5` 两页面挂接并集成、`5d46db2` lint 修。

**盘点结论**（进骨架 / 留页面及理由）：
- 进骨架（`usePageShell.ts`）：`usePageFollow` 挂接、`CoreConnection` 生命周期（自开/释放）、`watchPage` 按 key、`pages_changed→follow` 事件路由、`ai_input|page_log` 按帧页号认领。
- 留页面（貌合神离，票面「以盘点为准」）：pages 轮询、串口枚举接线、记录开关 + FileDialog + listDir 胶水、`get_settings`——两页写法貌合神离，不强行收拢。

**差异经回调表达**：接口保持小，页面差异经 `onPageEvent` / `onOutput` / `onClear` / `refollow` / `ready` 回调表达。

**「第三遍抄写」**：新页面种类的最小接线示例已进报告，证明接口真的小。

**useEchoHighlight**：EchoHighlight 纯逻辑类 + 假时钟/色源注入；「流停 150ms 冲半截回显」已 vitest 化（fake timers），色源注入后组件事件路径无 CSS 变量读取。

**测试数字**：vitest 19 文件 156 用例全绿（基线 152 + 新增 4）；`cargo test --workspace` 44 套件全绿（470 用例）。e2e 留 CI。

（2026-12-10 评审追记，分支 arch-deepening-review-fixes）

- **验收「第三遍抄写」示例**：最小接线示例已入 `usePageShell.ts` 的文档注释（含一张新页面种类的 `MinimalPage` 样例），不再只在票评/报告里。
- **验收「e2e 复跑数字随票」**：e2e 按维护者口径推迟到会师后的全量检查一并跑并补数字（届时若红属会师冲突对齐问题，非本票回归）。

（2026-12-10 会师追记，main @ 1320cf6）

- **验收「e2e 复跑数字随票」兑现**：会师后全量检查（`CARGO_BUILD_JOBS=4 JUST_CHECK_OVERRIDE=1 just check`）随批跑 e2e——67 用例，66 绿、1 例超时抖动（`record.spec.ts` 发送文件数据源，与 pty 满载/sr 字符集同类时序抖动）单跑复跑 1 次即绿（2.0s），复跑绿算过、如实记录。vitest 会师后 22 文件 180 用例全绿；骨架接线（TerminalPage/SendReceivePage）与 ui-polish 的终端美化在会师冲突解决后共存，全量未发现本票回归。首次全量批跑曾整批红 67 例，根因是可执行文件没嵌进当轮 `ui/dist`（build.rs 产物指纹时序，重跑 cargo build 后自愈），非代码问题。
