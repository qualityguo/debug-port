# 5: 界面：状态栏「AI 写」toggle 按钮

**Status:** ready-for-agent

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 3）

**Blocked by:** 04

- 状态栏（`ui/src/App.tsx` 的 statusbar）加 toggle 按钮：`🤖 AI: 允许` / `🤖 AI: 已屏蔽`，点击调 `set_ai_write_allowed` 翻转；乐观更新，失败回滚并状态栏提示。
- 初值与变化跟随核心：外壳连上时查一次（新方法或现有状态查询带回），`ai_write_changed` 事件到了就地更新（所有标签共享一个全局状态，按钮在外壳层不在页面层）。
- 样式对齐现有浅色 Tabby 风格与深色主题（themeCss 机制）；屏蔽态按钮有可辨的视觉差异（如警示色描边）。
- e2e：点击翻转、AI 侧被拒的错误能在 MCP 工具响应里看到（走既有 e2e 的 fake 板设施）。

## Acceptance

- [ ] 按钮状态与核心一致，多标签/多外壳看到同一状态。
- [ ] e2e 通过，vitest/构建不回退。
