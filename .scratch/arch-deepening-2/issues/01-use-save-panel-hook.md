# 1: 共享 useSavePanel hook（走查候选 2·保存面板 + 意图行双写）

**Status:** claimed（2026-12-20 开工）

**Spec:** `.scratch/arch-deepening-2/spec.md`（决定 1）

**Blocked by:** 无（整条线的头票）

**What to build:** 把 TerminalPage 与 SendReceivePage 在上一轮 C3 盘点之后各自长出的保存面板状态机收拢成共享 hook（暂名 `useSavePanel`），第二个 usePageShell 式收拢。

- **动工前先盘点**（照上一轮 C3 纪律）：对 `TerminalPage.tsx`（保存面板 ≈:723-732、意图行 ≈:173-177）与 `SendReceivePage.tsx`（保存面板 ≈:252-272、:1032、意图行 ≈:381-395）做逐字相同段盘点，清单进票评——同形进共享件，貌合神离留页面并记理由。
- hook 收拢：保存面板五 atoms（savePop/livePath/saveDialog/fileDialog + 收发页 liveKind/liveSplit）+ `useOutsideDismiss` 接线 + select_path/record/save_snapshot/listDir/FileDialog 胶水；差异参数化（收发页实时保存按大小拆分；终端页下载）。
- 意图行：盘点同形则一并收进共享件（hook 或组件按盘点定），貌合神离则留页面。
- **只抽 hook、不统一 JSX**：面板观感是 a888d10/1519fa8 两轮用户报的成果，分化有意；盘点若发现 JSX 也逐字同形，升共享组件另立票。
- **本地接口零改动**：select_path/list_dir/record/save_snapshot 调用形状照旧（ADR-0005：本地文件归核心）。
- 新 hook 带 vitest（走 `srFakeConnection` / hook 渲染，照 `usePageShell.test` 先例）。

## Acceptance

- [ ] 盘点清单进票评：哪些行进了共享件、哪些留下、留下的理由。
- [ ] 两页保存面板与记录行为 vitest 覆盖（开合、外点收层、路径选择胶水、记录开关、实时保存/下载分叉各至少一条）。
- [ ] 对应 e2e 场景按减重纪律（spec 决定 6）迁移并从 e2e 删除：`sr.spec`/`terminal.spec` 相应段落净减，几何/观感场景留 e2e。
- [ ] 本地接口零改动（`select_path`/`record`/`save_snapshot` 参数照旧，generated 不动）。
- [ ] `npx tsc -b`、eslint 干净；vitest 全量绿；e2e 复跑数字随票。

## Comments
