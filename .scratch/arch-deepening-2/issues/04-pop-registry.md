# 4: 弹层互斥集立 pop registry（走查候选 3）

**Status:** ready-for-agent

**Spec:** `.scratch/arch-deepening-2/spec.md`（决定 3）

**Blocked by:** 无硬阻塞；建议在票 02/03 之后动工（同文件次序），且必须先于票 05

**What to build:** 把 App 与页面两台弹层互斥机之间的让位协议立成一个 module（暂名 `usePopRegistry`），让位规则从散守卫收进一个 interface。

- 形状裁为 **hook**（照 `usePageShell` 先例：状态 + 让位规则 + epoch 记账一体收进 hook，测试走 hook 渲染、无需 DOM），不裁「纯规则函数 + React state 留 App」方案——守卫散点收不走。
- 成员四种：加号菜单（`'add'`）、连接弹层（`'conn'`）、页面弹层（收发页 `'more'|'autosend'`）、免问白名单面板；`open(kind)` 即让位，epoch 语义归 hook。
- App 挂 registry，props 下发 handle（`open/close/isOpen`）；`onPagePopup` 单向口信退役，页面侧 `openPop` 接进 registry（票 02/03 期间保持原样的那块，本票收编）。
- App 内散守卫收拢：≈:283、:294-316、:435-441、:685、:938 一带的 openPop 守卫 effect 归 registry。
- 几何归 `popPosition`（`placePop`/`popupLeft`）、外点收层归 `useOutsideDismiss`、菜单 CSS 锚定，全不动。
- vitest：「开 A 再开 B→A 收」「Esc 收当前」「epoch 语义」「免问面板同规则」纯断言，无需 DOM。

## Acceptance

- [ ] 让位规则 vitest 可断言（上列四类各至少一条），无需起 DOM。
- [ ] App 内互斥散守卫收拢，grep 无 `setOpenPop` 散点残留（registry 内部除外）。
- [ ] `config-popup.spec` 互斥行为场景（开合/Esc/点外/互斥让位）迁 vitest 并删除；几何/观感（右缘对齐、focus-visible、矮窗滚动）留 e2e。
- [ ] `npx tsc -b`、eslint 干净；vitest 全量绿；e2e 复跑数字随票。

## Comments
