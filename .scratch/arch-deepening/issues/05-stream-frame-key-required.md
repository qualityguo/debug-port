# 5: 认帧收进连接层唯一路径，key 必传（C2）

**Status:** resolved（2026-12-09，分支 arch-deepening-key-05，commit 1ecd7a5）

**Spec:** `.scratch/arch-deepening/spec.md`（决定 5）

**背景确认（2026-12-09 维护者拍板）：** 票 8a96f57 Comments 记录的 spec「stream 帧寻址照旧」只约束 wire 帧格式与 MCP 契约（gui:N 语义不动），壳内认帧策略不在约束范围。本票纯壳内收紧，零契约风险。

**What to build:** 把外壳连接层的双模认帧收成单模——key 从可选参数变成必传，删掉「按页号认」旧分支。

- `ui/src/protocol/connection.ts:185-203`：删 `expectedKey: number | null` 的 null 分支（注释「和从前一样」那半段）；帧不符 key 一律丢、不碰偏移记账。
- `watchPage(page, key?)` 的 `key` 改必填（`key: number`）；调用点（两页面组件 / `usePageFollow` 的 refollow 参数）随之收紧。
- 顺账：key 必传后核对壳侧 `pageNumberOf`（`ui/src/protocol/pages.ts`）是否只剩传输寻址用途——若认帧不再依赖页号，页号换算若成死代码可顺手清（以实际引用为准，不强行删）。
- wire 帧格式、核心发帧行为、MCP 契约零改动。

## Acceptance

- [x] `tsc` 下不存在可不传 key 的 `watchPage` 调用路径（类型强制；试图写一条即红）。
  ——红阶段即证：`watchPage` 签名收紧为 `key: number` 后，tsc 报 7 处 TS2554；调用点（TerminalPage、SendReceivePage、usePageFollow）全部补 key 后转绿。
- [x] 连接层测试删旧分支用例、补「key 不符丢帧且偏移记账不动」的钉子；既有换位归属 e2e（reorder-ownership 等五组场景）复跑全绿。
  ——`ui/src/protocol/connection.test.ts`：删按页号认帧的旧分支用例，新增钉子「攒帧按 key 过滤重放且 stats 不动」；全量 vitest 18 文件 152 用例全绿。
- [x] `pageNumberOf` 的去留有结论并记录在票评（保留或删除都算结论）。
  ——结论：保留，见 Comments。
- [x] `just quick` 与前端三件套全绿。
  ——集成分支上 `tsc -b`、`eslint .`、`vitest run` 三件套全绿（18 文件 152 用例）；cargo test 中 cli.rs 的 mcp_lists_its_tools_over_stdio 为预存失败（main 同红，票 2fa9a3c 分诊中），非本票引入。

## Comments

- **分支与 commit：** arch-deepening-key-05，commit 1ecd7a5（「认帧收进连接层唯一路径：流帧一律按 key 认，watchPage 的 key 改必传」）；已 `--no-ff` 合入 arch-deepening-integration。
- **TDD 过程：** 红 = `watchPage` 签名改 `key: number` 后 tsc 报 7 处 TS2554（所有可不传 key 的调用路径被类型堵死）；绿 = 删掉连接层按页号认帧的旧分支、调用点补 key、测试补钉子。
- **测试数字：** vitest 18 文件 152 用例全绿，含新钉子「攒帧按 key 过滤重放且 stats 不动」（别的会话 key 8 的帧重放时直接丢，不进终端，偏移记账一动不动）。
- **pageNumberOf 结论：保留。** key 必传后认帧不再依赖页号，但写帧寻址（`framePage`）与清屏帧匹配仍需 gui:N → 页号换算，`usePageFollow` 里仍被引用，非死代码。
- **偏离：** cargo test 的 cli.rs `mcp_lists_its_tools_over_stdio` 用例预存失败，main 上同样红，票 2fa9a3c 分诊中，非本票引入；本票范围（壳内认帧、wire 帧、MCP 契约）未受影响。
