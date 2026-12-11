# 1: 可用性纯函数模块 + 置灰样式变量

**Status:** resolved

**Spec:** `.scratch/ui-availability/spec.md`（决定 1、2、6）

**What to build:** 本票的可用性判定缝——纯函数模块与它的矩阵测试，外加全工程统一的置灰观感。

- 新纯函数模块（外壳侧，暂名 usability）：输入连接状态（open / connecting / closed）与连接种类（serial / tcp_client / tcp_server / udp / ssh），输出各控件组的可用/置灰判定。分组口径照 spec 决定 3、4：连接参数区、操作区、全种类恒可用组；互斥组（串口参数 / 远程主机组 / 监听地址组）只属各自的连接种类。
- 矩阵测试钉输出：连接状态 × 连接种类的全组合，先例照 pagePos 六口径与 serialConnectParams 参数组装向量——只测判定输出，不测组件内部。
- 置灰样式：主题变量（浅深各一档）+ 一条统一的 disabled 观感底子，复用 ui-polish 票 01 的降对比先例，不写死色值；真 disabled（原生语义），纯视觉灰不算完成。
- 本票不接线到任何页面组件（②③的活）。

## Acceptance

- [ ] 矩阵测试覆盖全部 状态 × 种类 组合，含「connecting 等同断开态」「全种类选项恒可用」「UDP 远程历史随远程主机组」三条口径。
- [ ] 主题变量浅深两套各一档，themeCss 源文本检查缝（如适用）钉住。
- [ ] vitest / typecheck / lint 全绿；不动页面组件，既有 e2e 零影响。

## Comments

实现要点（TDD，红绿两轮）：

- 新纯函数模块 `ui/src/shell/usability.ts`：`usabilityOf(state: PageState, connType: ConnType): Usability`。输出五组判定——`actions`（发送框、发送六项、文件数据源、循环发送、记录、清零，只在 open）、`params`（连接参数区整体与终端页串口/SSH 表单，closed/connecting 可编辑，connecting 等同断开态）、互斥子区 `serialParams`（只属 serial）/ `remoteHost`（tcp_client 与 udp，UDP 远程历史随此组）/ `listenAddr`（只属 tcp_server，跟着 params 收口）、`universal`（字符集/换行/HEX/ASCII 恒可用）。不接线到任何页面组件（②③的活）。
- 置灰样式（`ui/src/App.css`）：主题变量 `--disabled` 浅（#b0b6bf）深（#565b64）各一档，不写死在规则里；统一底子 `:is(button, input, select, textarea):disabled { color: var(--disabled); cursor: not-allowed; }`，原生 disabled 语义；既有 `.send-button:disabled`、`.file-dialog-row button:disabled` 改走 `--disabled`，不再各写各的色。
- 钉子（themeCss 源文本检查缝）：`themeCss.test.ts` 新增两测——统一底子存在且走 `var(--disabled)`、既有局部 disabled 规则统一走同一变量。主题变量覆盖完整性由文件里既有的 strayColors / missingOverrides 通用检查兜住（浅深两块变量名单一致自动成立）。

验证证据：

- `usability.test.ts` 矩阵测试 7 条（状态 × 种类全组合、connecting 等同断开、互斥组口径、UDP 历史随远程主机组、全种类恒可用、open 时互斥组随 params 收口），红（模块不存在）→ 绿。
- `cd ui && npx vitest run`：23 files / 193 tests 全绿；`tsc -b` 绿；lint 有 5 个问题（2 errors 3 warnings）——经 `git stash` 复核为基线（c8751b7）上 `SendReceivePage.tsx` 的既有问题，属票 02 接线文件，非本票改动引入；本票改动文件 lint 无新问题。
- 本票不接线，既有 e2e 零影响（未动任何页面组件）。

Acceptance 对照：

- [x] 矩阵测试覆盖全部 状态 × 种类 组合，含三条口径（connecting 等同断开、全种类恒可用、UDP 远程历史随远程主机组）。
- [x] 主题变量浅深两套各一档，themeCss 源文本检查缝钉住（统一底子 + 局部规则统一）。
- [x] vitest / typecheck 全绿；lint 基线既有问题如上（非本票引入）。
