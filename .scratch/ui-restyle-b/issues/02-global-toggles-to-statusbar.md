# 02 全局开关迁到状态栏（唯一的 JSX 结构迁移）

**Status:** resolved

Spec: `../spec.md`（实现决策「唯一的 JSX 结构迁移」条）。细节见 `docs/界面改版方案-B.md` §4.2 的 diff 与状态栏 CSS。

## 任务

- `ui/src/App.tsx`：删掉 `header.tabbar` 末尾的「AI 写」「退出」两块，整段搬到 `footer.statusbar` 的「免问白名单」之后（照 §4.2 的 diff）。
- 类名连带：`ai-toggle` 由 `btn-primary` 改挂 `btn-ghost`（屏蔽态仍带 `ai-toggle-blocked`）。
- 三处语义零改动：`aria-pressed`、`toggleAiWrite` 的乐观更新/回滚、退出的二次确认框。
- CSS 与本步同进：状态栏 32px、状态药丸底色若 01 未落则随本步、`.statusbar .btn-ghost`（退出 hover 吃警示红）、`.ai-toggle` 描边 chip + 绿点 + 屏蔽态实底（特异性写足 `.statusbar .ai-toggle.ai-toggle-blocked`，见 §4.2 的提示）。

## 验收（照 spec 的缝 2）

```bash
cd ui && npx tsc -b && npx eslint src/App.tsx
npx playwright test e2e/ai-toggle.spec.ts e2e/tab-shell.spec.ts
```

要盯的：

- `ai-toggle` 的 `aria-pressed` 断言原样过。
- `approval-dialog` 里若有对 `.tabbar` 的定位假设，改为 `statusbar`；`tab-shell.spec` 若有 `tabbar` 内含 `exit` 的断言，改为 `statusbar`——是断言随结构走，不是删断言。
- 人工截图照 spec：状态栏（药丸 12% 绿底可读、AI chip 绿点深底不消失）、AI 屏蔽态（黄底深字实心 chip）、退出 hover（红字 + 10% 红底）。

## Comments

- 已完成并合入集成分支 ui-restyle-b（`8af2acf`，merge `3cc15e9`）。JSX 逐行照 §4.2 diff；三处语义零改动核实。e2e 断言随结构走：ai-toggle 两条用例定位 `.tabbar`→`.statusbar`、样式档位断言 `btn-primary`→`btn-ghost`（chip 化是票内明示的设计决策，非删断言）；`tab-shell.spec` 经查无「tabbar 内含 exit」假设，未改。
- 附带清理：随迁移删除旧位置的四条死规则（`.exit`/`.ai-toggle`/`.tabbar .exit`/`.ai-toggle-blocked`）并同步过期注释。
- 验收：tsc / eslint / vitest 238 / ai-toggle+tab-shell+shell 18 条 e2e 全绿。
