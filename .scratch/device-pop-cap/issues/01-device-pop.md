# 01: DeviceSelect 换自绘候选层（触发钮 + 限高弹层）

**Type:** task
**Status:** resolved

Spec: `.scratch/device-pop-cap/spec.md`

## 要点

- `connFields.tsx` 的 `DeviceSelect`：原生 `<select>` → 触发钮（复用 e2e 缝类名 `conn-device`/`term-port`）+ 绝对定位候选弹层；`max-height` 页面定死、内部滚动。
- 皮肤与开合照弹层既有语言：`--bg-menu`/描边/阴影/`menu-in`，外点 + Esc 走 `useOutsideDismiss`（锚点用 `useId` 生成的实例专属选择器，面板里同时挂两份草稿/页面表单也不互相误认）。
- 选项行是真实 `button`（鼠标点选、焦点导航）；键盘：开层焦点落在选中项（focus 自带的最小滚动顺带把弹层滚进面板可视区），方向键/Home/End 移动，Enter 点选。
- 显示语义照旧：空态「(未检测到串口设备)」、选项「端口  描述」、value 不在清单亮第一个候选（原生 select 的浏览器行为复刻）、`deviceOptions` 兜底不动。
- 行标签从 `<label>` 降级为 `<div class="term-row">`：label 会把候选行按钮的点击转投给触发钮（开层又被关掉）；触发钮补 `aria-label="设备"` 保住可及名。
- 测试：vitest 的 select/option 断言改写（触发钮形态 + 文案）；e2e `sr.spec` 空态断言改写（开层看空态文案）；候选层限高加 e2e 量高。

## Comments

- **实现（2026-12-17）**：按要点落地——`connFields.tsx` 的 `DeviceSelect` 重写（触发钮 + `.device-pop` 限高弹层，184px 总高、`border-box` 含皮，~7 行）；`App.css` 在 select 皮肤块后补 `.device-wrap/.device-trigger/.device-pop/.device-option/.device-empty`（触发钮自报 select 同款皮肤，字色显式 inherit）。三处调用（收发页/终端页/草稿）的设备行 `<label>`→`<div>`。测试：`connFields.test.ts` 重写设备下拉组（触发钮文案三态 + 形态断言）；`SendReceivePage.test.ts` 原生 select 断言改触发钮断言、表单切片改切到 footer（device-wrap 是合法嵌套 div）；e2e `sr.spec` 空态断言改写 + 新增限高场景（12 条假候选：高 ≤186、`scrollHeight > clientHeight` 层内滚动）。vitest 283 全绿，playwright 全量 107 passed（3.7m）。截图核对：弹层开合两张（test-results，未入库）。撞上的一个坑：`max-height` 默认 content-box，量出来 194（+8 内衬 +2 描边），钉 `box-sizing: border-box` 后回 184 档。
- **第一轮返工（2026-12-17，用户截图复核）**：第一版把皮肤类漏挂了——JSX 只带 e2e 缝类名（`class="conn-device"`），`.device-trigger` 那套 CSS 根本没上元素，浏览器里就是裸 button（UA 灰底、2px outset 黑框、无箭头），用户截图报「不要变成按钮」。修复：触发钮挂 `device-trigger conn-device` 双类，计算样式与 select 逐项比对（font/size/height/border/radius/bg/arrow-image/padding 全同）；另补点选后焦点回触发钮（原来候选行卸载焦点掉 body）。
- **第二轮返工（2026-12-17，同截图）**：用户裁决两项——「不需要返回按钮，默认就是展开的状态」。落法：草稿头撤「返回」（`onBack` prop 随撤），面板打开默认展开收发页草稿、种类 TAB 降级纯切换、中性提示退役（`config-conn-empty` 连 CSS 一起清）；裁决记入 panel-create-draft/spec.md Comments。e2e 四个 spec 的中性态断言改写，`tab-shell` 的「再点同一枚弹回」场景撤销。
- **附带发现（2026-12-17）**：验证期撞上全量设置写的跨写者竞态（「各项记忆」偶发丢键，非本票引入，草稿确认流程放大了窗口）——缓解与残余风险记 `.scratch/panel-create-draft/issues/03-settings-write-race.md`（needs-triage），测试侧补「写回落盘再断言」的等盘轮询（照票 23 的收口纪律）。【2026-12-19：该票裁决不考虑、已删，缓解保留在 logic.ts 的 `serializeSettingsWrite`。】
- **第三轮返工（2026-12-17，用户截图复核）**：用户报「/dev/ttyS0 调整到靠左，不要居中」。根因：触发钮是 `<button>`，UA 样式把文案居中，而它复刻的 `select` 靠左——皮肤漏写 `text-align`。修复：`App.css` 的 `.device-trigger` 补 `text-align: left`（注释补缘由）。钉：`themeCss.test.ts` 新增 describe（触发钮与候选行都必须显式靠左）；e2e `sr.spec` 限高场景补 `toHaveCSS('text-align', 'left')`——重建二进制前红（实测量到 `center`）、重建后绿。核对：真实浏览器量文案左缘距内衬盒左缘 6px（= padding-left），面板收/开各截一张。vitest 284、tsc、eslint 干净；playwright 全量 106 passed / 1 failed——挂的是 `record.spec.ts`「落盘内容」，与本次改动无关（改动不触及那条路径），归因见本目录票 02（needs-triage）。【2026-12-19：票 02（记录勾选框竞态）维护者裁决不考虑、已删——e2e 偶发红由 retries 掩盖，接受现状。】

