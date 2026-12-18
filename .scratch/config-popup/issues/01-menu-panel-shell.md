# 票 01：菜单栏与「页面设置」面板骨架（含建页，「+」退役）

Type: task
Status: resolved
Blocked by:

## 内容

照 `.scratch/config-popup/spec.md` 与布局预览 `ui/config-popup-preview.html`（交互基准）搭外壳层骨架：

- **菜单栏**：外壳顶部新增一行薄条（~30px），最顶、页签栏之上，底色/描边照页签栏同款语言。初始只有右端一个「页面设置」入口按钮；不做通用菜单框架、不加空菜单占位。
- **入口状态点**：按钮内一枚 8px 圆点，与状态药丸同源同义——取当前选中页面的连接状态（已打开绿、已关闭灰，连接中过渡态照药丸现值映射）。面板关着也能看到当前页连没连。
- **页面设置面板**：非模态浮层，锚在入口下方（右对齐），无遮罩不变暗；固定宽 ~340px，超高时面板内部滚动；Esc 与面板外 pointerdown 关闭、面板内输入/下拉不触发外点关闭；收起机制与弹出微过渡照页签行种类菜单/免问白名单 Popover 的既有实现。默认关、开关不持久化——纯视图态归外壳本地 state（ADR 0002：配置值仍全在核心）。
- **面板顶部「新建页面」区**：两枚按钮「＋ 收发页」「＋ 终端页」（文案承接种类菜单）；点击新建对应页面种类的页签并自动选中；同种类已存在时命名带序号（「收发页 2」）。分隔线之下是连接段的占位区，本票只留骨架，连接段完整迁移归票 02；面板内容跟随当前选中页签。
- **页签行「+」与种类菜单退役**：页签行只剩页签本体，拖动排序、关闭、方向键切换全部照旧。
- **样式**：一律主题 `var()`，不新增 `:root` 主题变量；深浅两主题都要过（themeCss 断言照先例补对）。

## 验收

- vitest 全量绿（含 themeCss）；tsc、eslint 干净。
- e2e（tab-shell 扩展或新场景）：菜单栏在最顶；点入口面板开、Esc/外点关；面板内输入不误关；面板开时切页签内容跟随；＋建页出新页签并选中、序号正确；页签行无「+」；未连接页状态点灰、已连接页绿。
- 人工观察项登记进本票 Comments：深浅两主题下菜单栏/面板观感、面板锚点不遮页签行、矮窗面板内部滚动。

## Comments

- 落点（分支 `config-popup-ticket-01`，基于 config-popup 顶端 668279d）：c0394f9 认领（claimed）、cc614cc 实现。
- 改动文件：
  - `ui/src/App.tsx`：新增菜单栏（`.menubar` > `.config-anchor` > `.menubar-entry` + 状态点 `.entry-dot`），插在页签栏之前；`menuOpen` 换 `panelOpen`（外壳本地 state，默认关不持久化）；外点收起 effect 的判定改为「面板内/入口上/页签行上不算外点」，Esc 收起并进既有确认框 Esc effect；`addPage` 改为收面板（建页通路 `new_page` 不动）；空壳态指引文案改指「页面设置」。
  - `ui/src/shell/configPanel.tsx`（新）：面板骨架——顶部「新建页面」区两枚按钮 + 分隔线 + 连接段占位（占位报当前页名）；`ui/src/shell/configPanel.test.ts`（新）照 SendReceivePage 的 renderToString 先例钉首帧：文档序、无连接控件（票 02 边界）、占位跟随页名、空壳文案。
  - `ui/src/App.css`：新增 `.menubar/.config-anchor/.menubar-entry/.entry-dot-{open,connecting,closed}/.config-panel/.create-grid/.panel-sep/.config-conn/` 一组（全部主题 var()，无新 :root 变量）；`.panel-title` 并入分组标题选择器组；`.tab-add`/`.tab-add-wrap`/`.tab-menu` 全部退役，两项式分组选择器（菜单项样式、焦点底）收掉 tab-menu 分支，`menu-in` 动画保留由面板沿用。
  - `ui/e2e/config-popup.spec.ts`（新）：五条场景——菜单栏在最顶/入口钉右端；入口开面板（锚入口下方右对齐、钳视口内）、Esc/外点收起、面板内点击不误关；开面板切页签内容跟随；建页出页签并选中、序号接核心命名、页签行无「+」、建完面板收起；状态点两态（ssh 启动页绿 → 面板新建未连页翻灰，断言到主题色值 rgb，点有 50ms 换色过渡用 expect.poll 等落定）。
  - `ui/e2e/harness.ts`：新增 `createPage(page, kind)`（面板建页的夹具助手）；`tab-shell.spec.ts`（建页场景改走面板并断言自动选中；加号菜单钳制视口的场景随菜单退役，面板几何归新场景文件）、`reorder-ownership.spec.ts`（四处建页改走助手）只迁位置类断言。
  - `ui/src/preview.tsx`：dev-only 布局预览同步新外壳结构（菜单栏 + 常开面板样例照 exemptions-popover 的 position:static 惯例；tab-add 样例移除）。
- 测试结果：`npx tsc -b` 干净；eslint 干净；vitest 全量 29 文件 241 用例绿（含 themeCss，无新配色字面量、无新主题变量故无需补对）；playwright 目标文件 config-popup 5 / tab-shell 8 / reorder-ownership 7 全绿（ui-build + `touch build.rs` + cargo build 按 justfile 次序，票面实录的共享 target 陷阱已防）。全量 e2e 顺手跑了一轮：89 passed + reorder-ownership「两个收发页」1 例红，单独重跑绿——PTY/TCP 回声数据流时序在全量负载下的偶发（与 `.scratch/pty-test-load-flakiness`、`sr-recall-e2e-flakiness` 同类），与本票改动无关（本票不碰页面正文与收发通路）。
- 偏离与取舍：
  - **外点收起豁免页签行**：spec story 13（面板开着切页签内容跟着换、不反复开关）与 story 14（点面板外任意处关闭）字面冲突——预览基准 v3 的实现是点页签先触发外点关面板。按票面验收「面板开时切页签内容跟随」改判：pointerdown 落在 `.tabbar` 上不关面板（面板内、入口上照旧不算外点）。e2e 有断言钉住这个行为。
  - **建页后面板收起**：票面只说「新建并自动选中」，未说面板去留；照交互基准预览页（建完 `panel.hidden = true`）做随手收起。
  - **入口状态点连接中态**：票面「已打开绿、已关闭灰」，连接中按「照药丸现值映射」落 `--warn`（黄），与 `.state-pill-connecting` 同源；e2e 未钉连接中态（过渡态难稳定捕获），类名映射与 open/closed 同一条通路。
  - **面板内「输入不误关」的钉法**：本票面板还没有输入控件（票 02 迁），e2e 以「点面板内非交互件不关」钉容器判定；输入/下拉的专项断言随票 02 的表单一起补。
- 留给人工的观察项（深浅两主题都请过一眼）：
  - 菜单栏/面板在深色主题下的观感（面板用 `--bg-menu`，浅深两档各一色）；
  - 面板锚在入口下方右对齐，开合时不遮页签行（面板 z-index 30，浮在页签栏与正文之上是否符合预期）；
  - 矮窗（如 480×320）下面板 `max-height: calc(100vh - 110px)` 的内部滚动是否顺眼（110px = 菜单栏 30 + 页签栏 34 + 状态栏 32 + 余量）；
  - 状态点 8px 与入口文字的视觉平衡、三态色在按钮底上的可辨度。

### 合并落点

- 合并提交：a6a09a2（`git merge --no-ff config-popup-ticket-01`，无冲突；合并信息含票 01 范围与偏离四条要点）。
- 票分支顶端：d179145（基于 integration 顶端 668279d）。
- 合并后复验（integration 工作树，merge commit a6a09a2 上）：`npx tsc -b` 干净；eslint 干净；`npx vitest run` 29 文件 241 用例全绿——与实现者报告值一致。
- e2e 结果照实现者 Comments 记录：目标文件 config-popup 5 / tab-shell 8 / reorder-ownership 7 全绿；全量 89 passed + reorder-ownership「两个收发页」1 例负载偶发（单独重跑绿，与本票改动无关）。合并没有重跑 e2e。

### 2026-12-18（票 panel-create-draft/02 修订）

本票立的菜单栏与「页面设置」入口退役：唯一的新建入口并进页签栏右端、改名「＋ 新建连接」（票 02 裁定的改名兑现），入口状态点改作每页签一颗；面板的内容与开合语义原样，宿主从菜单栏的锚换成页签栏（弹层在页签栏的 React 树外，落点由外壳量锚后给）。`.config-panel` / `#config-panel` 的缝保留。
