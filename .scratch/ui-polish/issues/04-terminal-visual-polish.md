# 4: 终端页美化

**Status:** resolved（2026-12-09 维护者验收：直接同意；审核口径「候选清单 6 条全部纳入实现范围，无砍项」照旧）

**Spec:** `.scratch/ui-polish/spec.md`（决定 4）

候选清单（AI 建议，动工前逐条确认，砍掉不要的）：

1. **xterm 主题配到位**：前景/背景/光标/选区色接 `themeCss` 的深浅两套变量；光标加轮廓或闪烁；选区色半透明。当前基本是 xterm 默认色，和界面主题脱节。
2. **终端衬底与呼吸感**：xterm 容器留内边距（8–12px），终端区与工具栏/状态条之间加细分割线；深色主题下终端底色比页面底色略深一档，做出「屏幕嵌在壳里」的层次。
3. **等宽字体栈与行高**：声明明确的等宽栈（如 `ui-monospace, 'Cascadia Mono', 'JetBrains Mono', Consolas, 'Noto Sans Mono CJK SC', monospace`），字号 13–14px，行高 1.2–1.3；CJK 回退进栈（调试机输出常含中文）。
4. **连接状态一眼可读**：工具栏里连接状态从纯文字升级为带色点/徽标（未连灰、连接中黄、已连绿），断开时终端区置灰半透明遮罩提示「未连接」。
5. **滚动条与回滚观感**：xterm 滚动条配细样式（`overlayScrollbars` 或 webkit 样式），开回滚行数上限（如 5000 行），深浅主题各配轨道色。
6. **工具栏控件统一**：SSH 主机/端口/用户与串口参数框的宽度、间距对齐现有 `.term-row` 栅格，按钮统一 hover/active 态。

**有意不做**：改字节流/屏幕语义（票 12 已定稿）、动 resize 同步逻辑。

## Acceptance

- [ ] 清单逐条给「做/不做」结论并留评，做的部分浅深两主题截图留档。
- [ ] vitest、`tsc`、构建、现有 e2e 全绿；终端交互（逐键发送、粘贴、行列同步）不回退。

## Comments

- **分支 / commit**：`uip/04-terminal-visual-polish` @ `83a5a5d`（基于 integration `9a85161`，合并时 integration 无新提交）。
- **清单逐条落点**（6 条全做，无砍项）：
  1. **xterm 主题**：做。Terminal 构造带 `theme: terminalTheme()`（新模块 `ui/src/shell/terminalTheme.ts`：纯映射 `xtermTheme` 把 `--terminal-fg/--terminal-bg/--terminal-cursor/--terminal-selection/--terminal-scroll-thumb(--hover)` 折成 ITheme，cursorAccent 复用 --terminal-bg，块状光标下的字反显可读）；切主题不刷新就跟上（TerminalPage 挂 data-theme 的 MutationObserver 重灌，深色截图即现场翻的实证）。光标取票面「轮廓或闪烁」的闪烁（`cursorBlink: true`；失焦轮廓是 xterm 默认态）；选区 `--terminal-selection` 半透明，字不被盖掉。
  2. **衬底与呼吸感**：做。`.terminal` padding 0.4rem→10px；`.term-bar` 加 border-bottom 细分割线（状态条一侧 statusbar 的 border-top 既有，未动）；深色 `--terminal-bg` #000000→#141414，比页面 #1e1e1e 略深一档，「屏幕嵌在壳里」——浅色侧恒黑照旧（票 23 的 Tabby 观感），App.css 旧注释「两套都恒黑」随之改写。附带：xterm.css 写死的 `.xterm-viewport`/composition-view 黑底盖成 `var(--terminal-bg)`，不盖深色下会漏纯黑。
  3. **字体栈与行高**：做。`FONT_FAMILY` 换票面栈（ui-monospace 起，`'Noto Sans Mono CJK SC'` CJK 回退进栈），字号 15→14（票面 13–14 的上档），行高 1.3 进 Terminal 的 `lineHeight`。两处对齐的代价是量格尺必须复刻 xterm 6 的取整链（ceil(自然行高×dpr)×lineHeight 再 floor÷dpr）——抽纯 `xtermCellHeight` 进 termGrid.ts 钉向量；行列同时改从内容盒起算（client 减 padding），衬垫才真成呼吸感而不是被格子吃掉。
  4. **连接状态一眼可读**：做。`.term-state::before` 色点：未连 `--text-faint`、连接中 `--warn`、已连 `--ok`，药丸文字随点同色；断开时 `.terminal-offline` 置灰半透明遮罩（`--terminal-offline`，黑屏抬成中灰）+ 顶部「未连接」药丸。遮罩期间交互全禁（票面口径）：右键菜单不开（原生菜单还给浏览器）；关闭确认、页面切换在遮罩外，路径未动。空态提示原文保留，遮罩铺着时经 `:has` 提亮一档保持可读。
  5. **滚动条与回滚**：做，样式路子换了一版。xterm 6 的滚动条是自绘 overlay（`.xterm-scrollable-element`），票面写的 webkit 样式不适用——粗细经 `overviewRuler: { width: 10 }`（10px，xterm 6 从它取滚动条粗细），滑块三态色走 ITheme 的 `scrollbarSlider*`（变量折算），轨道色是唯一一条 CSS（高特异性压过 xterm.css）。附修一处：给了 width 后 xterm 默认用前景色画标尺边框（截图里是滚动条旁一条多余亮线），`overviewRulerBorder` 接轨道色隐没。scrollback 现状即 5000（与票面建议同值），零改动照守。
  6. **工具栏控件统一**：做。串口设备框（裸 select，全宽不齐栅格）并入 `.term-row`（label「设备」）；控件统一 hover（描边加重一档）与 focus-visible（强调色描边）；`.term-open` 补 hover/active（新变量 `--accent-hover/--accent-active`，深浅各一档）。
- **截图**（真实 `serve` 实例 + 假调试机，起法照 `ui/e2e/harness.ts`；浅色直拍、深色 `emulateMedia` 现场翻，同 theme.spec 手法；临时 playwright spec 跑完即删未进套件，照票 01 先例）：
  - 浅色已连接（绿点、分割线、衬垫、滚动条同框）：`.scratch/ui-polish/artifacts/04-terminal-light.png`
  - 深色已连接（屏幕嵌在壳里的层次、xterm 现场换肤）：`.scratch/ui-polish/artifacts/04-terminal-dark.png`
  - 浅色未连接（置灰遮罩、药丸、灰点已关闭）：`.scratch/ui-polish/artifacts/04-terminal-offline-light.png`
  - 深色未连接：`.scratch/ui-polish/artifacts/04-terminal-offline-dark.png`
- **测试证据**：
  - 机器缝照 `themeCss.test.ts` 既有先例添六条文本钉（三态色点、遮罩、轨道、10px 衬垫、分割线、viewport 底色）；纯缝两条：`termGrid.test.ts` 的 `xtermCellHeight` 向量（行高 1 还原现状、1.3 与 dpr>1 的取整链）、新 `terminalTheme.test.ts` 三条（字段接变量、cursorAccent 同底、缺变量落回默认），均先红后绿。
  - vitest 20 文件 168 用例全绿（原 156 + 本票 12，`--maxWorkers=2`）；`tsc -b` / eslint / `vite build` 全绿（css 15.89 kB）。
  - cargo：`fmt --check` / `clippy -D warnings` 干净；`cargo test --workspace` 467 passed 0 failed（收掉自己误留的孤儿实例后连跑三遍全绿，见偏离第 7 条）。
  - e2e：`just e2e` 全量 67 passed（2.1m，复跑一遍同样全绿）；逐键发送、Tab、粘贴复制、行列同步、重连保留画面、滚动全部原样通过（改了 xterm 构造参数，terminal.spec 与 reorder-ownership.spec 重点复跑过）。
- **偏离与取舍**：
  1. 深色终端底换值 #141414：票面明说「略深一档」，纯黑与页面 #1e1e1e 之间差得不是一档；取 `--bg-code` 同族的 #141414。浅色恒黑是票 23 对浅色侧的交代，不动。
  2. 行列起算点从 client 盒换成内容盒：喂给行列换算的尺寸不再包含衬垫——否则 10px 衬垫会被格子吃掉、呼吸感只在四角剩余的零头里。探针量格、`gridFromViewport` 整除、150ms 去抖这几截机制未动，但这条偏离当时的表述「hidden 槽位守卫一字未动」不属实，如实重写：旧守卫是三臂早退（页面非选中、client 宽 ≤10、client 高 ≤10，任一命中就早退——不 resize、不上报，行列保持切走前的值）；本票实现曾把 ≤10px 一臂改写成「内容盒 ≤10px 时兜底重置 80×24 并照发 `terminal.resize` + `set_term_size`」，评审定性越线（违反本票「有意不做：动 resize 同步逻辑」与 term-hidden-resize/01 验收第 2 条「宽或高 ≤10px 时不重算行列」）；已按「不可量则不动」改回——量测从内容盒起算保留（衬垫需要），守卫语义回旧口径，换算抽纯 `gridFromContentBox` 进 termGrid.ts，修复见评审修复 commit `bae7cc7`（vitest 168→170：≤10px 返回 null 与 clientWidth 11–30 段回归向量两条新钉）。
  3. 九个新主题变量（`--terminal-fg/cursor/selection/scroll-track/scroll-thumb/scroll-thumb-hover/offline` + `--accent-hover/--accent-active`）+ 深色 `--terminal-bg` 换值（改值不算新增，所以计数是九不是十），两块成对，themeCss 的两条机器验自动照守。票 01 的「零新增」取舍在本票不成立：xterm 的 theme 是 JS 对象接不了 `var()`，变量名单的接缝由 `terminalTheme.test.ts` 钉住。
  4. 药丸的 ● 从文案改由 CSS `::before` 画：颜色才能走变量（文案里的 ● 只能随文字一色）；e2e 十处 `toHaveText('● 已打开'/'● 已关闭')` 断言随文案更新（terminal.spec 7、record.spec 1、reorder-ownership.spec 2），交互路径零改动。
  5. 断开遮罩选中 `closed` 态才铺（连接中不铺）：票面 wording 是「断开时」；连接中的反馈由黄色色点承担。
  6. 滚动条粗细 10px 与轨道色是本票仅有的两条「票面没写死、按观感定」的数值；滑块默认态 20–22% 白、hover/active 38–40% 白，黑屏上细而不隐。
  7. 已知预存抖动照票面口径未修，且补充一条观察：`cli.rs::mcp_lists_its_tools_over_stdio…` 在 `just quick` 全量挂过两次——当时自己前几轮测试留下的孤儿 serve 实例还活着，测试的 mcp 自动拉起抢答（拉起够快时 `send gui:0` 打到自动实例的未连终端页，报「终端页未连接」而非期望的「没有在运行」，纯时序）；清掉自己 worktree 的孤儿后单跑通过、全量连跑三遍绿。另 `sr.spec.ts:364 字符集` 在第一轮 e2e 全量挂过一次（单跑 1.7s 过、全量复跑绿）——该场景是收发页单页启动，终端页根本不挂载，与本票改动无关，按「不修预存抖动」的同一口径记录不修。
  8. 截图前肉眼过了四张全图加两张放大裁片（工具栏分割线、滚动条轨道/滑块、overview ruler 亮线正是从裁片里发现并修掉的）。
  9. 票文件原文此前只在主仓库工作区、分支上从未入库，本票随 Comments 一起照抄原文提交（Status 保持 ready-for-agent 不动）。
- **评审修复（分支 `uip/review-fixes`，基于 integration `262c2e0`，2026-12-09）**：
  - **resize 守卫越线（评审最重发现，已真修）**：偏离 2 已如实重写（见上）。修复 commit `bae7cc7`：「不可量则不动」恢复——内容盒 ≤10px 早退，不 `terminal.resize`、不发 `set_term_size`、行列保持切走前的值；量测从内容盒起算保留（衬垫需要），守卫语义回旧口径；挂载路量不到也只落 xterm 的 80×24 显示兜底、不报起步行列。换算抽纯 `gridFromContentBox` 进 termGrid.ts 作被测缝，vitest 两条新钉（≤10px 返回 null、内容盒 11px 起步照算含 clientWidth 11–30 段回归向量），168→170；e2e 的 terminal.spec（hidden/resize 场景所在）重点复跑照绿。
  - **Comments 三处修正**（随本条所在 commit 入库）：「假板子」→「假调试机」（GLOSSARY 避用词硬违反）；偏离 3「十个新主题变量」→「九个」（`--terminal-*` 7 个 + `--accent-hover/active` 2 个；深色 `--terminal-bg` 是改值非新增）；偏离 2 的 resize 表述如实重写（引修复 commit `bae7cc7`）。
  - **integration 确认：断开态右键菜单抑制**——`TerminalPage` 的 `onContextMenu` 在 `closed` 即 return（原生菜单还给浏览器），票面没有、是上面落点 4 自设的一条；评审确认该行为属遮罩「交互全禁」语义的一部分，保留存档。
  - **ruleBody 去重**（commit `353a9df`）：themeCss.test 两个 describe 块逐字重复的五行走模块级一份，断言零改动。
  - **等宽栈一致性机器缝**（commit `e1603d6`）：`FONT_FAMILY` 与 `.terminal` font-family 两份字面量的逐族相等钉 + 票面六族独立字面量防恒真；漂移即红已实测（临时改字面量两条转红、还原复绿）。
  - **验证**：vitest 172 全绿（20 文件，`--maxWorkers=2`）；cargo fmt/clippy/test 全 workspace 全绿；e2e 67 全绿（2.2m）；`git merge --no-edit ui-polish-integration` 无变更。cli.rs 的 mcp 那条预存抖动本轮在 workspace 全量挂过三次（单跑均过，最终全量复跑绿），机制同偏离 7 的记录（mcp 自动拉起抢答的纯时序），照口径未修；每轮清掉的只有自己 worktree 路径的孤儿 serve。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `ui-polish-integration`；评审修复 commits：bae7cc7（resize 守卫恢复「不可量则不动」）/ c895ecc（spec 入库）/ 7c5323e（票面 Comments 修正与 integration 确认）/ 353a9df、e1603d6、ccf876c（测试缝与类型收拢）——逐项记录见上文 Comments
- 修复后全量证据：vitest 20 文件 172 用例、cargo fmt / clippy -D warnings / test --workspace 全绿、e2e 67 passed、tsc / eslint / vite build 干净

## Comments

- 2026-12-09 维护者验收：直接同意（与票 01/02/03 同批，验收记录见票 01）。
