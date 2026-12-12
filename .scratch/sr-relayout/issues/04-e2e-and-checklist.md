# 票 04：e2e 全面改断言 + 人工核对清单

Type: task
Status: resolved
Blocked by: 02, 03

## 内容

- `ui/e2e/sr.spec.ts` 全面改断言到新结构：连接栏竖排表单（类型切换参数面板换）、编码/字符集下拉落 `update_options`、自动换行默认勾选、意图行右端「记录」、右键菜单仍只清空/全选、设备自绘下拉在新栏内照常（候选/回填/空态/键盘/置灰不弹）。
- `ui/e2e/record.spec.ts` 用例迁到新结构，语义原样。
- `ui/e2e/intent.spec.ts` 有收发页相关断言则随新位置改，无则不动。
- 观感项（200px 栏宽、钉底按钮、窄缝分隔条、无边框分层）登记进 `docs/人工核对清单.md`。
- 收尾确认：`themeCss.test.ts`、`SendReceivePage.test.ts`、`usePageShell` 用例全绿。

## 验收

- 全套 e2e + vitest 绿。

## Comments

- 落点（分支 `ticket-04`，基于 sr-relayout 顶端 69629ce，merge 确认顶端未动）：
  - 7fa5a55 认领（claimed）。
  - d258105 实现：
    - `ui/e2e/sr.spec.ts` 全面改断言到新结构：新增「意图行与卡片顶行结构」两组——意图行常驻、右端「记录」（`ai-intent .term-record .opt-record`），数据日志顶行不再有记录勾选框；无意图不画意图按钮；AI 带 intent 的 send（Node 侧 aiCall + autoApprove）意图按钮出现、历史浮层照常；卡片顶行 DOM 次序（标题→编码→字符集→设置→计数）与「数据发送」标题紧挨同款下拉、周期框单位在 title tooltip。连接栏竖排表单/类型切换参数面板、编码/字符集落 `update_options`、自动换行默认勾选、右键菜单两项、设备自绘下拉（候选/回填/空态/键盘/置灰不弹）的既有断言随票 01~03 的迁移全部保留复核。
    - `record.spec.ts` 用例类名缝（`.opt-record` 等）票 01~03 迁移后已全部落在新结构上，语义原样未动；`intent.spec.ts` 全部断言在终端页（startup ssh），按票面不动。
    - `ui/src/preview.tsx` 票 01 遗留的旧 `.conn-area` 静态样例改成新骨架（`.sr-side` + `.sr-panes` 双卡片）。
    - 观感项（200px 栏宽与竖排行距、钉底按钮、窄缝分隔条/无边框分层、意图行浮层）登记进 `docs/人工核对清单.md` sr-relayout 一节。
- 测试：vitest 27 文件 226 用例全绿（含 themeCss.test.ts、SendReceivePage.test.ts、usePageShell.test.tsx）；typecheck 干净、lint 仅 qtPreview.tsx 的既有 7 条（与本票无关）；e2e 全量 85 条全绿（含 sr.spec 22、record 全部）。e2e 前按票 03 的记录 `touch build.rs` + ui-build → cargo build → fake_board，新 dist 正确嵌入。
- 未尽：可选项「顶行次序」断言只钉了数据日志卡的次序（发送卡的次序靠各控件在场断言），人工核对清单已兜观感。合回 `sr-relayout` 由 merger 负责（分支 `ticket-04`，HEAD d258105）。
