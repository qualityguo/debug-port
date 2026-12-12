# 01 终端页：记录并入意图行位置，撤 term-bar 行

**Status:** resolved

Spec: `../spec.md`（决定 1）。

## 任务

- 终端页撤掉独立的 `term-bar` 行；「记录」勾选框挪到原 AI 意图行那一行，**常驻渲染**。
- 行内容：意图存在时 = 「🤖 正在做：<意图>」按钮 + 「记录」勾选框；意图缺席时 = 只有「记录」。
- 意图历史浮层保持绝对定位盖在终端上（ui-polish3 既有决定），不推挤这一行。
- 记录的接口语义零改动：仍走 `record` / `select_path`，弹类型选择与文件对话框照旧。

## 验收（照 spec 的 Testing Decisions）

- `ui/e2e/terminal.spec.ts` 加断言：记录勾选框与意图行同容器；无意图时「记录」仍可见。
- 既有 `ui/e2e/record.spec.ts` 全部原样通过。

## Comments

- 已完成并合入集成分支 ui-polish3（review 修复 fb7598a），票关闭。
