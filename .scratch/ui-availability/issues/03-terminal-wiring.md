# 3: 终端页接线——记录开关与连接表单两态

**Blocked by:** 01

**Status:** resolved（ui-availability-integration 集成分支）

**Spec:** `.scratch/ui-availability/spec.md`（决定 5）

**What to build:** 终端页消费票 01 的判定输出，补齐它 relative 到统一原则的两个缺口；既有断开遮罩原样保留。

- 断开/连接中：「记录」开关真 disabled（左侧开关此前遮罩管不到）；串口/SSH 表单可编辑（配置连接的路不挡）。
- 已连接：串口/SSH 表单真 disabled——连接中途改参数不再造成「改了没生效」的困惑；断开后恢复可编辑。
- 断开遮罩、「未连接」药丸、右键菜单交互全禁（票 ui-polish/04 成果）逐字不动。
- 页面状态来源照旧（自轮询 / usePageShell 接线），不碰连接层。

## Acceptance

- [ ] e2e（terminal.spec 增补少量场景）：断开记录开关置灰、连接后表单置灰、断开恢复可编辑。
- [ ] ui-polish/04 既有断开遮罩场景复跑全绿（遮罩、药丸、右键全禁逐字保留）。
- [ ] terminal/reorder 既有 e2e 场景复跑全绿（数字随票）。
- [ ] vitest / typecheck / lint 全绿。

## Comments

实现要点（2026-12-10，TDD 红绿循环）：

- TerminalPage 消费 `usabilityOf(info.state, mode)`（票 01 的纯函数模块），组件里不手写连接状态条件：串口/SSH 表单（模式选择、设备、五参数、SSH 四行）从 `disabled={!closed}` 改为 `disabled={!usability.params}`——缺口一：connecting 不再挡住表单（过渡态等同断开态，配置连接的路不挡）；「记录」开关（新增 `term-record-toggle` class）挂 `disabled={!usability.actions}`——缺口二：断开/连接中真 disabled。
- 断开遮罩、「未连接」药丸、右键交互全禁（ui-polish/04 成果）逐字未动：`closed` 布尔与遮罩/药丸/右键路径原样保留（vitest 场景一并钉住药丸在）。
- 连接层零改动：状态来源照旧（自轮询 pages → setAndNoteInfo → info.state）。

验证证据：

- vitest：24 文件 / 198 用例全绿（新增 `TerminalPage.test.ts` 3 例：closed/open/connecting 三态 × 串口/SSH 表单 + 记录开关 + 药丸钉住；判定矩阵本体归 usability.test.ts）。
- `tsc -b` 全绿；`eslint` 对三个触点文件全绿（集成仓 SendReceivePage 既有 2 error / 3 warning 为票 02 遗留，本票未触碰该文件、stash 对照确认非本票引入）。
- e2e 全量 66 用例全绿，其中 terminal.spec 15 例含新增「可用性置灰（票 ui-availability/03）」场景：连接后表单真 disabled、记录可用 → 断开恢复表单可编辑（含切到串口模式看波特率）、记录真 disabled 且 force 点击无效（`.notice` 计数为 0，真不可点）→ 同目标重开表单又灰、遮罩退场；ui-polish/04 断开遮罩/药丸随既有场景复跑绿，record / reorder 既有场景复跑绿。
