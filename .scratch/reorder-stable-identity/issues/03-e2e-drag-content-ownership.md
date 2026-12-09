# 3: e2e：拖拽换位后内容归属

**Status:** ready-for-agent

**Spec:** `.scratch/reorder-stable-identity/spec.md`（Testing Decisions）

**Blocked by:** 票 02

场景直接编码 bug 复现（先例：`tab-shell.spec.ts:113-126` 的 dragTo + harness 的 startServe / callMethod / waitPageState / PTY 回声板）：

- 两个终端页各打出标记文本 → 拖拽交换 → 断言每个标签下显示的仍是自己的内容；交换后各打新文本，验证路由仍正确。
- 收发页同样一组（收发数据跟标签走）。
- 混合排布（终端 + 收发）换位互不串位。
- 连续快速拖拽多次，最终顺序与内容对应关系始终正确。
- 某页断开状态下拖拽，各页连接状态显示跟对页面。

既有 tab-shell 拖拽排序场景（只断言标签次序）保持全绿；核心侧 reorder 语义测试（`tab_shell.rs`）不回退。

## Acceptance

- [ ] 上述场景入 Playwright 清单且本地 `just e2e` 全绿。
- [ ] 既有场景不回退。
