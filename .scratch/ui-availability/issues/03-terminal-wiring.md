# 3: 终端页接线——记录开关与连接表单两态

**Blocked by:** 01

**Status:** ready-for-agent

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
