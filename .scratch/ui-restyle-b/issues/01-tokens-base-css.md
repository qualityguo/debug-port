# 01 token + 全局纯 CSS（不动 JSX）+ 主题测试两处改判

**Status:** ready-for-agent

Spec: `../spec.md`（实现决策的表面三层 / 文字四档 / 强调色拆两支 / 控件度量 / 侧栏 / 发送行 / 删覆盖各条）。
细节全部指向设计规格 `docs/界面改版方案-B.md`：token 对照见 §2.1–2.7，逐条规则最终形态见 §4.1–4.10（可直接整块替换）。

## 任务

- `ui/src/App.css` 两个主题块：按 §2.1 对照改 5 个色值（`--bg-panel` 只改深色）；`--font-size-group` 0.95 → 0.75rem；新增 `--select-arrow` 与 `--accent-line`（两块各一份，名单一致）。
- 按 §4.1–4.10 的最终形态替换规则：页签栏通高（4.1）、状态药丸底色（4.2 的 CSS 部分，不含 JSX 迁移）、侧栏外框贴内容 + 分组细线 + 连接 footer（4.3）、控件同高同圆角 + 卡头控件连带（4.4）、收发页容器与卡头（4.5 的 CSS 部分）、删 `.send-receive .ai-intent` 覆盖 + 工具条规则（4.6）、输入井（4.7）、发送行（4.8）、终端区（4.10）。
- **三条边界一字不动**（spec 的缝 1）：`--sr-conn-min-h: 17.25rem` 与 `.sr-conn` 的 `min-height` 引用；不出现 `margin-top: auto`；颜色字面量规则（箭头 URI 只进两个主题块）。
- `ui/src/shell/themeCss.test.ts` 两处改判，各在断言注释写明理由与实测数字：`.tab` 字色弱档 → 次要档（1.96:1 不达标）；`.tab-current` 锚点 `var(--accent)` → `var(--accent-line)`（深色页签栏 2.46:1 不达标）。锁高那组断言原样通过。

## 验收（照 spec 的缝 1–3）

```bash
cd ui && npx tsc -b && npx vitest run src/shell/themeCss.test.ts
npx playwright test        # 期望全绿：本步零 JSX，选择器全在
```

- themeCss 全绿的关键锚点：双块名单一致；`.tab-current` 含 `var(--accent-line)` 与 `font-weight`；`.terminal` 仍有 10px 衬垫；`.term-row > span` 仍 3.2em；锁高两断言原样通过。
- 预期观感：页签通高可读、强调线贴栏底、卡片有边、侧栏外框贴内容（连接组仍锁高、留白是预期）、工具条有线、发送按钮不再是柱子。
- 人工截图照 spec（收发页 / 终端页 / 空态 / 状态栏各张中与本步相关的项）；`--bg-code` 四处连带必看。

## Comments
