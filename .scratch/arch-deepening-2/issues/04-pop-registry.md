# 4: 弹层互斥集立 pop registry（走查候选 3）

**Status:** claimed（2026-12-20 开工）→ **resolved（2026-12-20 收口）**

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

- [x] 让位规则 vitest 可断言（上列四类各至少一条），无需起 DOM。—— `usePopRegistry.test.tsx` 13 例：四类两两让位 6 例（含「同 kind 不同页不是同一枚」）、开关/收当前 1 例、epoch 记账 1 例、外壳守卫（切页签收 conn/卡头不收、页没了收带 key 成员、缺省 options 不对账）5 例。
- [x] App 内互斥散守卫收拢，grep 无 `setOpenPop` 散点残留（registry 内部除外）。—— `grep -rn setOpenPop ui/src e2e` 零命中（registry 内部用的也是 `setCurrent`）；`popupEpoch`/`onPagePopup` 仅存于 registry 头注释的来历说明。
- [x] `config-popup.spec` 互斥行为场景（开合/Esc/点外/互斥让位）迁 vitest 并删除；几何/观感（右缘对齐、focus-visible、矮窗滚动）留 e2e。—— 28→27 场景（删「⋯」开合与互斥大场景 1 条；「+」菜单几何场景与「⋯」弹层场景各删互斥行为断言段、留几何/选项接线，场景名改判注明）。
- [x] `npx tsc -b`、eslint 干净；vitest 全量绿；e2e 复跑数字随票。—— tsc/eslint 零输出；vitest 41 文件 377 例全绿（基线 40/364，registry +1 文件 +13 例）；playwright 全量 126 passed（基线 127，-1 = 删除的互斥大场景；config-popup 27 passed、sr.spec 25 passed、tab-shell+approval 21 passed 逐一复跑过）。

## Comments

**落点**：`ui/src/shell/usePopRegistry.ts`（121 行）+ `usePopRegistry.test.tsx`（154 行）；接线 `App.tsx` 1116→1084 行、`SendReceivePage.tsx` 1699→1686 行；e2e `config-popup.spec.ts` 1051→956 行。

**成员形状**：`PopSpec` 判别联合——`{kind:'add'}`、`{kind:'conn';key}`、`{kind:'more';key}`、`{kind:'autosend';key}`、`{kind:'exemptions'}`（kind 直接叫 `more`/`autosend`，与页面原状态值同名，非票面草写的 `kind:'page'+pop`）；把手 `{current, epoch, open, close, toggle, isOpen}`，「同一枚」= 同 kind 且同页 key。App 经 `pops` prop 把整只 handle 下发给收发页。

**App 散守卫收拢前后对照**（票面点的五处全收）：
- 前：`openPop`/`popupEpoch` 两份 state（≈:90/:93）、`openShellPopup` 让位函数 + `toggleAddMenu`/`toggleConnPopup` 手写互斥分支（≈:287-312）、`closeShellPopups` 口信落点（≈:313-320）、`useOutsideDismiss`（≈:285）、切页签 `seenCurrent` 渲染期对齐 + 页没了收弹层（≈:432-442）、`addPage` 的 `setOpenPop(null)`（≈:685）、免问白名单开关里的 `setOpenPop`+`setPopupEpoch`（≈:938）。
- 后：`usePopRegistry({selectedKey, pageKeys})` 一份；两条渲染期对齐进 hook（以 options 注入，规则可 hook 级断言）；App 只剩 `pops.toggle/open/close/isOpen` 调用（tabbar 开关、addPage、免问白名单开关、slotsFor、conn-pop JSX、Tabbar props）。

**页面侧退役清单**（SendReceivePage）：`openPop` useState、`popupEpoch` prop、`onPagePopup` prop、`seenPopupEpoch` 渲染期对齐、`closePops` useCallback（→ `pops.close`）、`openPagePopup` 的口信分支（→ `pops.toggle({kind, key: page.key})`）；`moreOpen`/`autosendOpen` 改读 `pops.isOpen`。页面保留自己两处 `useOutsideDismiss`（锚点 `.sr-more-anchor`/`.autosend-anchor` 在页面 DOM 里，收层落点改 `pops.close`）；App 的收层只看外壳两枚（`'add'`/`'conn'`，锚点照旧），免问白名单照旧没有外点收层。

**免问面板**：开合真相归 registry（`exemptionsOpen = pops.isOpen({kind:'exemptions'})`），list_exemptions 查询 effect 与 popover 渲染跟着它走；`Exemptions` 模型的 `toggle` 不再被外壳调（模型只剩清单，`open` 位闲置，票 05 收编审批框时一并整形）。

**偏离/盘点**：
- epoch 口径统一为「每开一枚加一」（open 与 toggle 的开那一拍；换着开也加），收不起纪元——原先「外壳开才加、页面开不加」的口径随两台机器合并消失；现在无人消费 epoch（纯记账留档），票 05 审批框进集时照此。
- App 内部读值走本地量 `popCurrent = pops.current`（React Compiler 的 preserve-manual-memoization 认 deps 数组里的成员访问 `.current`），把手整体下发页面。
- `srPreview.tsx`（dev-only 预览，票面没列的第五个渲染点）与 `SendReceivePage.test.ts`（renderToString 首帧）随必传 `pops` prop 补挂：预览挂真 hook、单测挂全关替身。
- e2e 几何场景收尾各补一拍 Esc（原「点外收」断言段删除后菜单/弹层不再被顺手收起，纯卫生）。`useSendCard.ts`/`tabbar.tsx` 三行注释随 `openPop` 退役改判。
- DOM 结构逐字节不变：e2e 的缝（.tab-menu/.conn-pop/.sr-more-pop/.autosend-pop/.exemptions-popover 等）照旧，config-popup/tab-shell/sr/approval 复跑全绿。
