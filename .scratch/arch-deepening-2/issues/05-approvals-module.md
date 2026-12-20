# 5: App 审批框抽 module + serializeSettingsWrite 搬家（走查候选 4）

**Status:** ready-for-agent

**Spec:** `.scratch/arch-deepening-2/spec.md`（决定 4）

**Blocked by:** 04（互斥集已 registry 化后动工——审批框与免问面板以 registry 成员身份抽走，不用抽两次）

**What to build:** 把 App.tsx 里最热的审批框 cluster 抽成自带 interface 的 module，顺带把住错家的并发原语搬回 shell 层。

- 审批框 module 收拢：`approvals`/`approvalOpen`/`approvalAgain` 状态、`resolveApproval`（整张审批单落定，approval-follow-page/01 口径）、批准后自动切目标页、键盘 effect、**免问白名单面板 UI 接线**（同一审批域：审批单上勾免问→记账→面板展示；分开会造成两 module 抢同一开合状态）。
- 纯件 `approval.ts`/`Exemptions` 已有且已测，不动——抽的是组合层，不是再造。
- module 在 registry 里是一个成员（免问面板不再是 App 特判的第四成员）。
- `serializeSettingsWrite` 从 `shell/sendReceive/logic.ts` ≈:319 搬 `shell/` 顶层（照 `tabSummary.ts` 先例），App.tsx:36 与 `logic.ts` 两处 import 改判；`sendReceive/` 回归「收发页的家」。
- **写序语义一字不动**：settings 跨写者竞态残余是维护者裁决 wontfix（60c8423），本票只抽 seam、搬家原语，不碰 ordering。
- 审批框 vitest（假连接/假时钟）：开合、整单落定三路（人点框/超时/总闸拨挡）、免问勾选记账、自动切页。

## Acceptance

- [ ] 审批开合/裁决/免问记账/自动切页 vitest 落位（上列各至少一条）。
- [ ] grep：App.tsx 内不再有审批框散状态；App 不再 import `shell/sendReceive/logic`。
- [ ] 写序行为零改动（既有 settings 相关测试原样绿，不新增不改判）。
- [ ] 审批域 e2e（approval.spec 等）按减重纪律迁移 wiring 场景并删除；审批观感/键盘焦点留 e2e。
- [ ] `npx tsc -b`、eslint 干净；vitest 全量绿；e2e 复跑数字随票。

## Comments
