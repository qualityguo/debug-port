# 1: tab 选中态可视化

**Status:** resolved（2026-12-09 维护者验收：直接同意）

**Spec:** `.scratch/ui-polish/spec.md`（决定 1）

- `ui/src/App.css`：`.tab-current` 增加强调——用强调色（accent）实线压住 tabbar 的 `border-bottom`（负 margin 或 `box-shadow` 铺底均可，取效果稳的），文字 `font-weight` 加重；未选中 `.tab` 的文字与背景对比再降一档。
- 颜色走 `themeCss` 的主题变量（浅色 Tabby 风格、深色各配一档），不写死色值。
- 拖动排序、关闭确认等既有交互不受影响；e2e 不需要新用例，vitest/构建不回退即可。

## Acceptance

- [ ] 浅色与深色主题下，选中 tab 一眼可辨（底边强调色 + 字重），截图留档进票评。
- [ ] vitest、`tsc`、构建全绿。

## Comments

- **分支 / commit**：`uip/01-tab-current-visibility` @ `186b95a`（基于 integration `2fa9a3c`，合并时 integration 无新提交）。
- **实现**：`ui/src/App.css` 一层——`.tab` 加 `border-bottom: 2px solid transparent; margin-bottom: -2px`（负 margin 抵消增高，tabbar 高度不变），`.tab-current` 给 `border-bottom-color: var(--accent)` + `font-weight: 600`，两像素底边正好压住 tabbar 的 `border-bottom`；`.tab` 背景裁到 padding 盒（`background-clip: padding-box`），未选中的透明底边透出灰线、不至于把线盖断；未选中文字 `--text-muted` 降一档到 `--text-faint`。
- **截图**（真实 `serve` 实例，起法照 `ui/e2e/harness.ts` 的 `startServe`；浅色直拍、深色 `emulateMedia` 现场翻转，同 theme.spec 手法）：
  - 浅色：`.scratch/ui-polish/artifacts/01-tabbar-light.png`
  - 深色：`.scratch/ui-polish/artifacts/01-tabbar-dark.png`
- **测试证据**：
  - 机器缝照 `themeCss.test.ts` 既有先例（App.css 源文本纯文本检查）添两条钉子：选中规则带 `var(--accent)` 与 `font-weight`、未选中 `.tab` 带 `color: var(--text-faint)`（先红后绿）。
  - vitest 18 文件 153 用例全绿（原 151 + 本票 2，`--maxWorkers=2`）；`tsc -b` / eslint / `vite build` 全绿（css 13.83 kB）。
  - `cargo fmt --check` / `clippy -D warnings` 干净；`cargo test --workspace` 464 passed 0 failed（复跑两遍）。
  - e2e 未加用例（票面口径照守）；拖动排序与关闭确认走 `.tab` 既有事件路径，CSS 层不动行为。
- **偏离与取舍**：
  1. 铺底方案票面给了负 margin 或 box-shadow 两条路，取负 margin：`inset box-shadow` 只能铺在标签内部底边，tabbar 的灰线还在强调色下面叠一层、压不住；负 margin 方案是标准下划线页签做法，代价是要配 `background-clip: padding-box`（否则面板背景顺着 border-box 把未选中处的灰线盖断）。
  2. 零新增主题变量：未选中降档直接落在既有 `--text-faint`（`text → text-muted → text-faint` 梯子的下一档，浅深两块本就各有配值），强调色用既有 `--accent`——「浅深各一档」由既有变量块天然满足，themeCss 的两条机器验收（字面量不出变量块、深浅覆盖一致）不新增变量即自动照守。
  3. `.tab-close`（×）的 `--text-muted` 未跟着降档：× 是独立控件、有自己的 hover 语义（`--danger`），票面只点名标签的文字与背景；未选中态下 × 比标题略显眼反而好找。
  4. 截图用的临时 playwright spec 跑完即删（未进套件），「e2e 不加新用例」照守。
  5. 已知预存抖动照票面口径未修：`tests/cli.rs::mcp_lists_its_tools_over_stdio…` 在 `just quick` 全量挂一次，单跑通过，后续两次全量复跑未再现。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `ui-polish-integration`；评审修复 commits：bae7cc7（resize 守卫恢复「不可量则不动」）/ c895ecc（spec 入库）/ 7c5323e（票面 Comments 修正与 integration 确认）/ 353a9df、e1603d6、ccf876c（测试缝与类型收拢）——逐项记录见上文 Comments
- 修复后全量证据：vitest 20 文件 172 用例、cargo fmt / clippy -D warnings / test --workspace 全绿、e2e 67 passed、tsc / eslint / vite build 干净

## Comments

- 2026-12-09 维护者验收：直接同意，四票全过（实现、双轴评审、评审修复、测试证据此前已随票落齐，收口见 6c1018d）。未另行复核。
