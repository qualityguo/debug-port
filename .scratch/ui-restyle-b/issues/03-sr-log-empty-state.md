# 03 收发页日志空态

**Status:** resolved

Spec: `../spec.md`（用户故事 12；实现决策 JSX 小改第二条）。细节见 `docs/界面改版方案-B.md` §4.9。

## 任务

- `ui/src/shell/sendReceive/SendReceivePage.tsx`：`receive-text` 之后新增空态条件渲染（仅 `receiveText === ''` 时出现），结构照 §4.9 的 JSX。
- `ui/src/App.css` 新增 `.sr-empty` 及其 `::before` 虚线小方块、`strong` 档，照 §4.9 的最终形态。
- `pointer-events: none` 必须保留：空态浮在上面不能吃掉接收框的右键菜单（`onContextMenu` → `setMenu({ target: 'rx' })`）。
- `inset: 44px 10px 12px` 让开 34px 卡头，与卡头不重叠。

## 验收（照 spec 的缝 2）

```bash
cd ui && npx tsc -b
npx playwright test e2e/record.spec.ts e2e/sr-*.spec.ts
```

- 空态只在接收框无内容时出现；`record.spec` 走 textarea 的 value，不受影响。
- 人工截图照 spec（浅色 · 空态）：空态在卡片内居中、不与卡头重叠、右键菜单仍能弹出。

## Comments

- 已完成并合入集成分支 ui-restyle-b（`e1a923d`）。JSX 与 `.sr-empty` 三条 CSS 照 §4.9 原样，既有规则零改动；`pointer-events: none` 保右键已验。
- 范围备注：票 01 曾把「清零」JSX 换档误交接给本票，本票任务清单本无此条；该项实际随审查修复 `1d1a71d` 落地，与本票无关。
- TDD 用一次性 spec 走红绿（提交前已删）；验收 record+sr 34 条 e2e、vitest 238 全绿。
