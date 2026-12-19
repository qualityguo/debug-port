# 01 · 意图行默认态就有空提示：「🤖 正在做：」空着画，格式与有意图时同一份

**Status:** resolved

**Type:** task（用户报的界面行为修改）

## 问题

页签栏下一行的 AI 意图行（`.ai-intent`，终端页与收发页各一份）在 AI 没申报过
意图时什么都不画——整行只剩右端的「记录」勾选框。用户口径：默认态就该有提示，
是空的提示，格式和正常情况下（有意图）一样。

## 修法（2026-12-19）

- 两页的意图行渲染从「有意图才画按钮」改成分支：`active !== null` 时照旧画
  可点的按钮（点开近期带意图的命令历史）；`null` 时画
  `<span class="ai-intent-line ai-intent-line-empty">🤖 正在做：</span>`——
  同一个 `ai-intent-line` 类，字号、字色（`--ai-echo`）、内衬与有意图时同一份，
  只是不可点（没有历史可展开），不给手型指针（`.ai-intent-line-empty { cursor: default }`）。
- 纯视图态分支，`IntentStatus` 聚合逻辑零改动（`active` 仍是 `null` 记号，
  trim 后的空意图仍不顶号）。
- 过时的口径注释顺手翻新：`intentStatus.ts`（「不显示不留空行」→「画空提示」）、
  两页渲染处的机制注释、`intent.spec.ts` 的文件头。

## 测试

- 单测：`SendReceivePage.test.ts`「无意图时不画意图按钮」翻成「画空提示」
  （钉 `ai-intent-line-empty` 类、空文案、无 `<button>`）；`themeCss.test.ts`
  补合同（`.ai-intent-line` 用 `--ai-echo`、空档只收指针）。
- e2e：`intent.spec.ts` 的 `toHaveCount(0)` 翻成 `toHaveText('🤖 正在做：')`
  + `not.toHaveAttribute('aria-expanded')`；`terminal.spec.ts` 常驻断言补空提示；
  `sr.spec.ts` 同步翻面（作用域收 `.sr-panes`）。
- vitest 319 全过、`tsc -b` 过、Playwright 全套 118 用例全绿
  （`just ui-build` + `cargo build` 重嵌产物后跑）。

## Comments

### 备注

空提示不做成按钮：无意图时历史必为空（`active` 置位与历史入账同沿），
点开没有东西可展，挂 `aria-expanded` 反而是谎报状态。
