# 04 弹层统一 + 焦点环换支线色

**Status:** resolved

Spec: `../spec.md`（实现决策「弹层统一」「焦点环」条；用户故事 19–24）。细节见 `docs/界面改版方案-B.md` §4.11、§4.12。
本步纯 CSS、只影响弹层，单独成票便于定位与回滚（设计文档也注明可并入 01 提交，二选一由执行时看 01 的体量定，默认单独）。

## 任务

- 焦点环（§4.11）：全局 `:is(button, select, input, textarea):focus-visible` 2px 环、`.term-page` / `.sr-conn` 内贴边 1px 环，颜色换 `var(--accent-line)`（token 已在 01 落地）；`outline-offset` 两处不动；菜单项与文件条目的「无环 + 悬停底色」方案**不动**。
- 弹层表面（§4.12）：确认框 / 审批框 / 文件对话框 / 记录类型 8px 圆角 + 描边归一 `--border`；三个菜单 6px + 4px 内衬 + 24px 项高 + 4px 项圆角；`.tab-menu` / `.context-menu` 补 `min-width: 96px`。
- 控件度量：`.confirm-actions button` 显式 26px + `box-sizing`，`.approval-collapse` 用 `.approval-dialog .confirm-actions` 前缀压回（宁多带类名不赌书写顺序）；`.approval-hint` 等三行必须带 `.confirm` 前缀（压过 `.confirm p`，是为覆盖既有规则，不是绕过验收）。
- `.file-dialog-title` 显式定字号 0.8125rem（否则 `--font-size-group` 降档后标题缩成注脚；记录类型弹层复用同一标题，一起生效）。
- JSX 一行不动。

## 验收（照 spec 的缝 1–2）

```bash
cd ui && npx vitest run src/shell/themeCss.test.ts
npx playwright test e2e/ai-toggle.spec.ts e2e/record.spec.ts
```

要盯的三处（设计文档 §6 Step 4 点名）：

1. 审批框三颗按钮仍等宽：`flex: 1` 与 `min-width: 0` 保留，高度变显式 26px 后不歪。
2. 菜单窄窗仍不越界：`min-width: 96px` 新增的同时，`max-height: calc(100vh - 100% - 0.5rem)` 那条不动，高度不足时内部滚动。
3. 记录类型弹层标题不缩成注脚（显式 0.8125rem 生效）。

人工截图照 spec（浅/深 · 弹层两张）：弹层与页底分得开、菜单项不贴边框、路径文字与条目可读、键盘焦点环深色下看得出是环（spec 交互态第三项）。

## Comments

- 已完成并合入集成分支 ui-restyle-b（`dd25250`，零 JSX、零断言改动）。深色焦点环取证：sr-conn select 聚焦 computed outline `1px solid rgb(17,119,187)`＝`--accent-line`≠`--accent`；弹层尺寸实测对照 §4.12 表逐项核对（菜单/文件对话框/记录类型精确对上；审批框高差 29px＝样例无意图行）。
- 备案一处规格内部小出入：§4.12 尺寸表注「记录类型 `min-width: 18rem` 兜底」，但最终 CSS 块不含这条 min-width——照抄纪律未添加，留设计侧定夺。
- 审查修复 `1d1a71d` 把三份菜单项度量拷贝合并回 §4.12 原形的一条分组规则（唯一差异声明 `white-space: nowrap` 留在 tab-menu 单独一条并注明缘由）。
- 后续指示（2026-12-12）：`.record-kind-dialog` 补 `min-width: 18rem`——§4.12 表注的兜底此前漏在最终 CSS 块外，现按表落地，设计文档 CSS 块同步。
