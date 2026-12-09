# 5: 认帧收进连接层唯一路径，key 必传（C2）

**Status:** ready-for-agent

**Spec:** `.scratch/arch-deepening/spec.md`（决定 5）

**背景确认（2026-12-09 维护者拍板）：** 票 8a96f57 Comments 记录的 spec「stream 帧寻址照旧」只约束 wire 帧格式与 MCP 契约（gui:N 语义不动），壳内认帧策略不在约束范围。本票纯壳内收紧，零契约风险。

**What to build:** 把外壳连接层的双模认帧收成单模——key 从可选参数变成必传，删掉「按页号认」旧分支。

- `ui/src/protocol/connection.ts:185-203`：删 `expectedKey: number | null` 的 null 分支（注释「和从前一样」那半段）；帧不符 key 一律丢、不碰偏移记账。
- `watchPage(page, key?)` 的 `key` 改必填（`key: number`）；调用点（两页面组件 / `usePageFollow` 的 refollow 参数）随之收紧。
- 顺账：key 必传后核对壳侧 `pageNumberOf`（`ui/src/protocol/pages.ts`）是否只剩传输寻址用途——若认帧不再依赖页号，页号换算若成死代码可顺手清（以实际引用为准，不强行删）。
- wire 帧格式、核心发帧行为、MCP 契约零改动。

## Acceptance

- [ ] `tsc` 下不存在可不传 key 的 `watchPage` 调用路径（类型强制；试图写一条即红）。
- [ ] 连接层测试删旧分支用例、补「key 不符丢帧且偏移记账不动」的钉子；既有换位归属 e2e（reorder-ownership 等五组场景）复跑全绿。
- [ ] `pageNumberOf` 的去留有结论并记录在票评（保留或删除都算结论）。
- [ ] `just quick` 与前端三件套全绿。
