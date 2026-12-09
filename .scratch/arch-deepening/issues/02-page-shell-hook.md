# 2: 页面骨架抽成共享 hook（C3）

**Blocked by:** 无（与票 03 可并行）

**Status:** ready-for-agent

**Spec:** `.scratch/arch-deepening/spec.md`（决定 2）

**What to build:** 把 TerminalPage 与 SendReceivePage 逐字双写的「接线骨架」抽成第二个共享 hook（暂名 `usePageShell`），页面组件只留差异。

- **动工前先盘点**：对 `TerminalPage.tsx`（804 行）与 `SendReceivePage.tsx`（1468 行）做一轮逐字相同段盘点，产出清单进票评——只有两页完全一致的段才进骨架；貌合神离的段留在页面里。
- 骨架收拢的候选段（以盘点为准）：自开 `CoreConnection` 的生命周期（Terminal:261 / SR:268）、pages 轮询循环、`onEvent` 里 `pages_changed→follow` 路由（Terminal:289-294 / SR:296-300）、`ai_input|page_log` 按帧页号认领（Terminal:295 / SR:302）、串口枚举接线、记录开关 + FileDialog + listDir 胶水。
- 骨架挂接既有的 `usePageFollow`（不重写它）；**接口保持小**：页面差异（终端页仿真/逐键，收发页日志视图/发送六项/计数）不塞进骨架，经参数/回调表达。
- **顺带（C6 并入，spec 决定 7）**：把 EchoMatcher 的空闲编排抽成 `useEchoHighlight` hook 并挂接进骨架——假时钟可注入（「流停 150ms 冲半截」成为 vitest 一条用例）、色源注入（`aiEchoSgr` 的 CSS 变量读取移出组件事件路径）。它是终端页差异化行为，作为骨架挂接的独立 hook 存在，不进骨架本体。
- ADR 0002 约束不变：每页一条连接是每读者状态（流偏移、解码状态），骨架只收接线，不收状态。

## Acceptance

- [ ] 盘点清单进票评：哪些行进了骨架、哪些留下、留下的理由。
- [ ] 两页面改经骨架接线后，`ai_input` 染色、`[AI]` 前缀记录、换位跟随、记录文件、串口扫描等既有 vitest/e2e 场景复跑全绿（reorder/terminal/sr 三组至少 35 条）。
- [ ] `useEchoHighlight` 落位：「流停 150ms 冲半截回显」是 vitest 一条用例（fake timers），不再依赖 e2e 覆盖；色源注入后组件事件路径里没有 CSS 变量读取。
- [ ] 「第三遍抄写」路径成文：骨架在票评里给出一张新页面种类的最小接线示例（或测试桩），证明接口真的小。
- [ ] `just quick` 与前端三件套（typecheck/lint/vitest）全绿；e2e 复跑数字随票。
