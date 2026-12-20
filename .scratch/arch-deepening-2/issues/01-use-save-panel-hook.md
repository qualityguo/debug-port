# 1: 共享 useSavePanel hook（走查候选 2·保存面板 + 意图行双写）

**Status:** resolved（2026-12-20，分支 arch-deepening2-shell-01）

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

- [x] 盘点清单进票评：哪些行进了共享件、哪些留下、留下的理由（见上：状态机+胶水进 hook；面板 JSX 三处差异非逐字同形，按票面纪律留页面）。
- [x] 两页保存面板与记录行为 vitest 覆盖（开合、外点收层、路径选择胶水、记录开关、实时保存/下载分叉各至少一条）：`useSavePanel.test.tsx` 11 例 + `intentLine.test.tsx` 4 例（意图行收拢随票），全走替身 call/notify，零真连接。
- [x] 对应 e2e 场景按减重纪律（spec 决定 6）迁移并从 e2e 删除：sr.spec「接收区六项」的记录段（空路径拒+Esc 收层）、record.spec「收发页记录流程」的两段 wiring 断言已删（hook vitest 接管），场景名随现状改判注明迁移；核心落盘/刷新如实/观感场景全留。
- [x] 本地接口零改动（`select_path`/`record`/`save_snapshot`/`list_dir` 参数照旧，generated 未动；盘点差异「断连接角落的静默 vs 弹提示」UI 上不可达——面板入口 `disabled={!usability.actions}`，已在盘点段记录）。
- [x] `npx tsc -b`、eslint 干净；vitest 全量绿；e2e 复跑数字随票。

## Comments

**盘点结论（2026-12-20，动工前逐段对比，票面「以盘点为准」）**

保存面板状态机——两页同形度极高，差异全部可参数化：

| 项 | TerminalPage | SendReceivePage | 判定 |
|---|---|---|---|
| atoms | savePop / livePath / **split** / saveDialog（:723-727） | savePop / livePath / **liveKind** / **liveSplit** / saveDialog（:259-267） | 同形；SR 多 `liveKind`（记录类型下拉），终端 `split` 即 `liveSplit`（命名差） |
| 外点收层 | `useOutsideDismiss(savePop, '.record-pop, .term-download, .file-dialog', closeSavePop)`（:732） | 同（:272） | 逐字同形 |
| openSavePop 播种 | `info.selected_path`（:735-740） | `page.selected_path`（:1098-1103） | 同形（播种源参数化） |
| saveNow | `save_snapshot` + `dumpBuffer()`；连接空守卫（:756-772） | `save_snapshot` + `receiveText`；无守卫（:1105-1113） | 同形；快照文本来源参数化。**盘点差异**：断连接角落终端静默 / 收发页弹「页面的连接还没开」——面板入口 `disabled={!usability.actions}` 且 actions=已连接（usability.ts:45），UI 上不可达；统一按收发页语义，角落行为差异记录在此 |
| pickLivePath | :776-779 | :1116-1119 | 逐字同形 |
| startLive | `kind:'log'` 硬编码 + split；成功 `setRecording(true)`（:782-804） | `kind:liveKind` + liveSplit；失败 `setRecordOn(false)`、成功 `setRecordOn(true)`（:1123-1142） | 同形；hook 统一持有 liveKind（终端不渲染下拉则恒 'log'，行为不变）；recordOn/recording 归一为 hook 内 `recording` |
| stopLive | :807-812 | :1145-1148 | 同形 |
| recording 真值对齐 | `info.recording` 沿上对齐（:462-468） | `page.recording` 沿上对齐（:1086-1088） | 逐字同形（真值源参数化）；hook 收编 |
| listDir | 平函数、连接空 throw（:815-825） | useCallback、call 自带守卫（:1035-1041） | 同形；hook 收编（收发页数据源对话框 :2171 改吃 hook 返回的 listDir） |
| saveDialog→FileDialog JSX | `terminalLogName` 建议名（:1148-1160） | `srLogName` 建议名（:2155-2167） | 同形；建议名参数化，**JSX 留页面** |
| 面板 JSX | 无「记录类型」行；aria/note「保存终端数据」 | 有「记录类型」行；aria/note「保存收发数据」 | **非逐字同形（三处差异）**：文案 ×2 + 下拉行。按票面纪律 JSX 留页面；三处差异皆可参数化，升共享组件留作后续票 |

意图行——**逐字同形**（atoms :172-177↔:383-388；ai_input 接线 :210-213↔:473-477；Esc 收层 :566-581↔:1217-1229 仅写法微差；浮层 JSX :977-1003↔:1537-1563 含 `.ai-intent` 包裹全同）→ 按票面裁定一并收进共享件：状态机收 `useIntentLine` hook，浮层 JSX 收 `IntentLine` 组件（`shell/intentLine.tsx`）；ai_input 事件仍由各页骨架认领，页面只转 `follow`。

**接口-消费对照（useSavePanel 返回值 ↔ 页面消费点）**：savePop/toggleSavePop/recording → 入口图标；livePath/liveKind/liveSplit + setter + startLive/stopLive/openSaveDialog → 面板 JSX；saveDialog/saveNow/pickLivePath/closeSaveDialog/listDir → FileDialog 段。注入项：call / notify / pageId / coreRecording / selectedPath / snapshotText / suggestedName——接受依赖，不创造依赖。

**后续票候选（不在本票）**：面板 JSX 升共享组件（三处差异参数化后）；JSX 三处差异与「记录类型」行的去留由维护者定。

**实现记录（2026-12-20，分支 `arch-deepening2-shell-01`）**

- **落点**：`shell/useSavePanel.ts`（159 行，状态机+胶水；五 atoms、外点收层、播种、save_snapshot/select_path/record/list_dir 通路、核心真值沿上对齐全进 implementation）；`shell/useIntentLine.ts`（49 行，意图行状态机：atoms、follow、Esc 收层）+ `shell/intentLine.tsx`（39 行，浮层 JSX 组件——盘点 JSX 逐字同形，按票面「hook 或组件按盘点定」收成组件）。hook 归 `.ts`、组件归 `.tsx` 照 usePageShell/echoHighlight 先例（react-refresh 规则也要求拆）。
- **IntentLine 渲染成 fragment**：盘点时发现两页的「保存」图标与面板本来就挂在 `.ai-intent` 行内（2026-12-19 用户口径同容器），包裹 div 留在页面，DOM 结构逐字节不变。
- **两页接线**：TerminalPage 1165→1045 行（14→10 useState、7→5 useEffect）、SendReceivePage 2203→2090 行（35→31 useState、16→14 useEffect）；页面只留注入项（call/notify/pageId/coreRecording/selectedPath/snapshotText）与 JSX。终端页新增与收发页同形的 `call` 适配器（connectionRef 包装）；`listDir` 归 hook 后收发页数据源对话框改吃 `save.listDir`。
- **盘点差异处置**：终端页 saveNow/startLive 的「连接空静默返回」并入收发页语义（弹「页面的连接还没开」）——面板入口 `disabled={!usability.actions}` 且 actions=已连接，UI 上不可达，记录在盘点段。
- **e2e 迁移即删除**：sr.spec 六项场景的记录段与 record.spec 收发页流程的两段 wiring 断言删除（useSavePanel.test 接管），场景名随现状改判并注明迁移；类型下拉选项、对话框建议名等页面 JSX 自有断言与核心落盘/刷新如实/观感场景全留。
- **验收数字**：`npx tsc -b` 干净；eslint 干净；vitest 38 文件 344 例全绿（基线 +2 文件 +18 例）；playwright 全量 128 例 passed（4.3m，含本分支改动；净效果：受影响三 spec 55 例先行复跑亦全绿）。
- **偏离**：无语义偏离；唯一样式注记——IntentLine 拆成 `.ts`+`.tsx` 两文件系 react-refresh/only-export-components 要求（hook 与组件不可同文件导出），seam 不变。
