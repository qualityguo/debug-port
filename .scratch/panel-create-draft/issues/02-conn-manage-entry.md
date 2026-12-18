# 02: 连接入口归页签栏——页签「⋯」管本页的连接，右端「＋ 新建连接」

**Type:** feature
**Status:** resolved

Spec: `.scratch/panel-create-draft/spec.md`（职责分离的另一半：已存在页面的连接管理入口）
预览基准: `ui/conn-entry-preview.html`（v4 草图，静态 mockup，非产品代码；只定观感与布局，交互以本票为准）

## 裁定（报告人，2026-12-17）

起因是报告人提出「菜单栏只管连接 + 平时收起的齿轮（关闭/修改配置）」，问怎么设计更好。现状实测（1366×650 视口）：菜单栏整行 31px 只放一个 87×22 的「页面设置」按钮，页签栏右端是空的，页面区只剩 552px；已存在页面的断开/改参数在界面上没有入口。比较后给出候选形态 B（原文见 Comments），报告人裁定「可以，写进票二」。

## 要点

1. **菜单栏撤掉。** 唯一的入口并进页签栏右端，改名「＋ 新建连接」——按钮还在右上角，矮一行。点开的弹层内容不变：票 01 的草稿流（「收发页」「终端页」两枚常驻种类 TAB + 新建草稿 + 「新建并连接」）；确认后的通路也不变（new_page → 自动选中 → connect → 收弹层）。页面区多出菜单栏那一行。
2. **每个页签带自己的状态点**：绿 = 已连接、黄 = 连接中、灰 = 未连接，取该页签对应页面的连接三态（与原入口的状态点同源同义）。原菜单栏入口上的那一颗随菜单栏退役。
3. **页签标题后一枚「⋯」= 这一页的连接。** 点开是非模态弹层，挂在本页签正下方，内容是这个页面的连接段：状态药丸 + 参数表单 + 脚部按钮。非当前页也能开、能操作，不切页。
4. **已连接时表单照常可改**，不再折叠成只读摘要：
   - 收发页的串口五参数（波特率、数据位、停止位、校验、流控）选完即按新值重连；
   - 其余改动（设备、类型/模式、要键盘输入的主机/端口/用户名/密码）不自动重连：脚部出「按新参数重连」，点了才连；
   - 「断开连接」常在脚部。未连接时脚部只有「连接」。
5. **重连是界面显式两步**：先 `connect { open: false }`，再带新参数 `connect { open: true }`。核心对「只改参数、目标不变」不会自己重连（票 04），两步绕开。断开不关记录文件（记录续写同一份）；定时发送随断开停、勾弹回（核心既有语义）。
6. **× 留在页签上管关页**，不并进「⋯」；关页确认照旧。
7. 核心零改动，本地接口零改动。

## 交互细则

- 页签结构 `[状态点] [标题] [⋯] [×]`。「⋯」与数据日志卡头的「⋯」是同一枚图标、同一个意思（本元素的更多选项）；平时次要色，当前页签上回到可读档（与 × 同一套淡法），悬停给底。不靠悬停才出现，键盘可达，悬停提示「此页的连接：改参数、断开」。
- 弹层一次只开一个（页签「⋯」、「＋ 新建连接」、卡头「⋯」、免问白名单互斥）；Esc / 点外收起；开合是外壳纯视图态，不持久化（ADR 0002）。皮肤照原页面设置面板（底色、描边、圆角、阴影、menu-in 微过渡），宽 340px，超高内部滚动。
- 切页签时开着的「⋯」弹层收起。拖动排序、方向键切换、× 关页不受影响。
- 页签多了各自收缩（标题省略号、悬停全文），右端「＋ 新建连接」不被挤走。
- 连接中：参数与脚部按钮置灰（沿用既有可用性矩阵）。
- 重连过程里状态点照 `pages_changed` 如实走（灰 → 黄 → 绿）；成功提示照旧。
- 文案：「页面设置」这个名字退役。空态提示改为「没有页面。点右上角「＋ 新建连接」新建一个，或启动 debug-port 时用 --ssh / --serial 开一个。」

## 落点

- `ui/src/App.tsx`：菜单栏与 `.config-anchor` 退役；页签栏右端加「＋ 新建连接」及其弹层（`ConfigPanel` / `DraftCreate` 原样复用）；页签加状态点与「⋯」；开着的「⋯」弹层记页面 key（纯视图态），给对应页面的 `panelSlots` 传槽位，其余页面仍传 null。
- `SendReceivePage.tsx` / `TerminalPage.tsx` 的连接段（票 01 休眠保留的底座）：已连接不再折叠；脚部按钮按要点 4；收发页串口五参数的「选完即重连」走两步 connect；表单改动标记在 connect 成功后清。终端页的接线照旧（见票 05）。
- `configPanel.tsx`：`mountInPanel` / `PanelSlots` 启用；`ConfigPanel` 只管「新建连接」弹层的内容。
- `App.css`：`.menubar` / `.menubar-entry` 退役，`.entry-dot-*` 的三态色改作页签状态点；新增页签「⋯」、右端入口、弹层挂点；深浅主题都过。
- **弹层不要挂在页签节点里面。** 页签是 `draggable`，拖动排序会抢输入框里的选字；页签栏的方向键处理和页签的 Enter/Space 选页也会吃到弹层里的按键。挂到页签栏或 body，按页签位置定位——弹层里的任何按键不得切页签、选页签。
- e2e 夹具：`openPanel` 改点「＋ 新建连接」。

## 测试

- Vitest：页签渲染（状态点三态、「⋯」的 aria-expanded）；连接段已连接态不折叠、脚部按钮三态；主题覆盖（新增类的深色对）。
- Playwright：
  - 「＋ 新建连接」开合与草稿流（config-popup、tab-shell 的既有场景改入口）；
  - 状态点每页各一颗、随连接变化；
  - 「⋯」弹层：未连接页点「连接」连上；已连接的收发页改波特率即重连（PTY 回声照旧收发，记录文件续写不断）；「断开连接」；非当前页不切页操作；Esc / 点外 / 互斥；弹层里按方向键不切页签；
  - `.menubar` 不在场，页面区高度多出一行；
  - 深浅主题各截一张人工核对。

## 既有缺口（本票不动，单列待裁）

- 票 04：`connect` 只改串口参数时，已连接的页面不重连（本票用两步绕开）。
- 票 05：终端页的串口五参数不生效——所以「选完即重连」只给收发页。
- 票 06：页面当前的串口参数读不回来——草稿建页后、刷新后、经 MCP 改过之后，弹层里的串口参数可能是陈旧值。不修 06，本票的弹层在这几种情形下显示不准。

## Non-Goals

- 三个可选项报告人未裁，不随本票做：串口四参数并成 2×2（草图里画了，只是示意；未裁前表单保持六行）、页签摘要带波特率、「＋」旁加最近连接。
- 页签右键菜单、批量连接管理、页面重命名。
- 不动建页草稿流（票 01）。

## 修订的既有裁决

- ui-restyle-b 的「页签行只放页签」、config-popup/01 的「新增菜单栏」：改为「页签栏 = 页签 + 右端新建入口」，菜单栏退役。理由是小屏上一整行只放一个按钮不划算。
- config-popup/01 留给本票裁的入口改名：「页面设置」→「＋ 新建连接」。
- sr-side-groups/03、ui-polish2/03 的「已连接折叠成摘要 +『修改（先断开）』」：在页签弹层里改为「已连接照常可改」。
- panel-create-draft/01 偏离 6 的职责分离保持：新建归「＋」的弹层，已存在页面的连接归页签「⋯」的弹层，两处共用同一份连接表单组件。

## 实现

- `ui/src/shell/tabbar.tsx`（新）：页签条抽成纯展示组件——页签 `[状态点][标题][⋯][×]` + 右端「＋ 新建连接」（`tab-new`，不带 `tab` 类名 token、不叫 `tab-add`）；「⋯」的点击与 Enter/Space 止于自己（页签的点击与 Enter/Space 是选页），`aria-expanded`/`aria-controls` 齐全；`role=tablist` 落在页签那一组（`.tab-tabs`）上，入口不在页签键盘组里。
- `ui/src/App.tsx`：菜单栏与 `.config-anchor` 撤；一份 `openPop` 状态（`{kind:'new'} | {kind:'conn', key} | null`）管「＋ 新建连接」/ 页签「⋯」，一次只开一个；两枚弹层是页签栏的 React/DOM 兄弟节点，落点由 `placePop`（useLayoutEffect，每次提交后重量）量「＋」钮 / 展开中的「⋯」钮后给——垂直在页签栏正下方、水平 `popupLeft` 钳视口；「⋯」弹层是空容器 `#conn-pop`，该页连接段经 `mountInPanel` portal 进来（只给弹层开着的那页传槽）；互斥显式落地（见偏离 5）；切页签、开着的页没了都收「⋯」弹层（渲染期对齐）；空态文案照票面。
- `ui/src/shell/popPosition.ts`（新）：弹层水平落点（左缘对齐「⋯」/ 右缘对齐「＋」，钳视口内）的纯折算。
- `SendReceivePage.tsx`：已连接不再折叠；头部 = 状态药丸 + 目标（连过给「类型 · 目标」，没连过给页名）；脚部三态（未连接「连接」/ 已连接「断开连接」+ 表单改过出「按新参数重连」/ 连接中置灰）；表单从核心目标播种（挂载 + 沿上跟随，`connTarget.ts`）；串口五参数选完即重连（两步、第二步只带变了的那几样、一条页面一份串行队列 `reconnectQueue.ts`，在途并成一次）；改动标记 connect/reconnect 成功后清、核心目标变化的沿上也清；弹层里的按键止于弹层（section 根 stopPropagation——portal 在 React 树上仍挂在本页下面）。
- `TerminalPage.tsx`：同款头部与脚部三态；「按新参数重连」= 显式两步（开着连接再 connect 只记凭据）；串口五参数照旧只作展示（不进 connect、不算改动，票 05）；SSH 表单从 `ssh://user@host:port` 播种、这页自己连过的不被全局记忆盖；外壳挂接开关放宽为「看过闩 或 本页弹层开着」（裁定 5：不然没看过的页面弹层里点「连接」静默落空）；空态提示的指路改弹层/「连接」。
- `ui/src/shell/configPanel.tsx`：`ConfigPanel` 接 `style`（落点由外壳给）与 `panelRef`（量宽度右缘对齐）；`.config-panel` / `#config-panel` 缝原样；`mountInPanel` / `PanelSlots` 原样启用。
- `ui/src/App.css`：`.menubar*`/`.config-anchor`/`.entry-dot*` 退役；`.tab-dot*`（三态色走药丸同源变量）、`.tab-more`（与 × 同一套淡法）、`.tab-new*`、`.tab-tabs`（flex:1 + min-width:0，页签收缩、入口不被挤走、页签栏不滚）；`.conn-pop`（照「＋」面板同皮，宽 340、max-height 钳视口）；`.config-panel` 的 `top/right` 撤（落点外壳给）、max-height `calc(100vh - 110px)`（扣着菜单栏）改 `calc(100vh - 79px)`；`.shell` 补 `position:relative` 做弹层定位基准；`.conn-pop-foot` 按钮行右对齐 26px。
- `ui/src/preview.tsx`（dev-only 镜像）同步新页签栏结构与「＋」面板样例。
- Vitest（322 例）：`usability.test.ts` 按裁定 1 翻矩阵；`connTarget.test.ts`、`reconnectQueue.test.ts`、`popPosition.test.ts`（新纯逻辑模块旁各一份）；`tabbar.test.tsx`（renderToString 先例）；`SendReceivePage.test.ts`（open 态不折叠、头部/脚部三态、播种）；`TerminalPage.test.ts`（同款）；`configPanel.test.ts`（落点经 style）；`themeCss.test.ts`（菜单栏语言不在场、状态点三态、「⋯」淡法、收缩、弹层皮与新 max-height）。
- Playwright：harness `openPanel` 改点 `.tab-new`，`shell.wire` 帧记录（导航前装）；config-popup 改写（菜单栏场景→「不在场 + 入口钉右端 + 页面区多出一行」；状态点场景→每页各一颗、各跟各的页）+ 新场景七条（⋯ 开合与四方互斥、未连接弹层点「连接」、改波特率两步重连且帧只带 baud、记录续写不断、「断开连接」、非当前页弹层操作不切页、弹层按键不越界、靠右页签弹层钳视口）；tab-shell 入口改点。

## 偏离记录

1. **页签条抽成纯展示组件 + 旁挂单测**：票面 Vitest 点名「页签渲染（状态点三态、「⋯」的 aria-expanded）」，而 App 本体在 node 渲染不了（`readToken` 读 `window`），页签 JSX 抽到 `shell/tabbar.tsx`（无 effect、不碰窗口），`tabbar.test.tsx` 走 renderToString 先例（EncodingSelect/SplitLog 同款）。属「新模块旁挂新测试文件」的既定缝，非新缝。
2. **状态药丸从脚部挪到弹层头部**：票面要点 3 的顺序（「状态药丸 + 参数表单 + 脚部按钮」）与预览 v4 的 `.conn-pop-head` 一致，原 `.sr-conn-footer` 的通栏纵排皮退役；缝类 `.sr-conn-footer`/`.term-conn-footer` 与 `.conn-pop-foot` 并列挂在同一行 div 上，themeCss 的禁令（不钉底、药丸不居中）照钉。
3. **终端页串口五参数不置改动标记**：它们不进 connect（票 05），若算「表单改动」就会出「按新参数重连」——点了也只是不带参数的重连，按钮在撒谎。其余表单（模式/设备/SSH 凭据）照常置标记；五参数行照票面保留展示。
4. **「按新参数重连」与五参数自动重连共用一条串行队列**：两步 connect 之间有在途窗口，页面一份队列（`reconnectQueue`）保证不交错、在途期间的改动并成一次；在途时脚部按钮一并置灰。整份表单的重连（按新参数重连）不进队列（按钮在途时置灰，天然互斥）。
5. **互斥的落法 = App 一份 openPop + 纪元**：外壳开「＋」/「⋯」弹层或免问白名单时纪元加一并收免问浮层（它没有外点收层，互斥只能在打开那一拍显式做）；页面开卡头弹层前经 `onPagePopup` 叫外壳让位。票面四方（页签「⋯」、「＋」、卡头「⋯」、免问白名单）e2e 两两钉住。
6. **「⋯」的键盘拦截收窄到 Enter/Space**：全拦 keydown 会把 Esc 也吃掉——合成事件的 stopPropagation 连原生传播一起停，`useOutsideDismiss` 的 document 级 Esc 监听就到不了（首轮全量 e2e 抓到）。方向键照旧冒泡（与 × 一致，页签栏的方向键语义不断）。
7. **表单播种的三个顺手补口**（裁定 4 的「解析得干净就播」落到头）：UDP 形态的本机地址也枚举（此前该形态下拉没有选项）；「本机」下拉的选项含核心报的那个地址（受控 select 的值对不上选项时显示会说谎）；端口记忆只补空白（不盖目标播的种）。SSH 目标拆回主机/端口/用户，这页自己连过的不被「最后一次连成」的全局记忆盖掉。
8. **e2e 基线的两个坑（实现期发现，属测试侧修正）**：外壳起一拍才收到页面清单——「数页签」「认最后一条」的场景先等恢复清单落定，不然基线数错、「最后一条」其实还是恢复的那条；钉两步 connect 载荷的帧记录要赶在导航前装（页面自己的连接在那一拍就建，后装监听听不到）→ `shell.wire`。
9. **`docs/功能设计.md` 的 `DEBUG_PORT_THEME` 顺手改 `DEBUG_ASSISTANT_THEME`**：夹具与 theme.spec 实际用的名字（票面落点本就点名要小改这张文档，笔记 §8 记过这处不一致）。
10. **「⋯」的悬停提示按连接状态分两版**：票面细则钉的单版文案「此页的连接：改参数、断开」在未连接页上是谎言——那时既没得改也没得断。未连接给「此页的连接：填参数、连接」，连接后（含连接中）给「此页的连接：改参数、断开」，保留分版实现（`ui/src/shell/tabbar.tsx` ≈L51 的 `moreTitle`）。

## 验证

- `cd ui && npm run typecheck && npm run lint && npm test` 全绿：vitest 36 文件 322 例（新增 38：connTarget 5、reconnectQueue 5、popPosition 4、tabbar 5、themeCss +7、SendReceivePage +10、TerminalPage +6、usability 翻 2 加 1、configPanel +1；含基线 284 无一删除，3 处断言随形态改写）。
- Playwright 全量 **115 passed / 0 failed（4.3m，workers=1）**——基线 106–107，本票净增 8 条场景（⋯ 开合互斥、弹层点连接、两步重连+记录续写、断开、非当前页、按键不越界、靠右钳视口；评审修复批补的状态点黄态）。e2e 前核产物新鲜：`ui/dist/assets/index-*.css` 与 `strings target/debug/debug-port | grep -c` 同 hash ×2。
- Rust 零改动（`git diff --stat panel-create-draft` 只涉 `ui/`、`docs/`、`.scratch/`），cargo fmt/clippy/test 留给 CI。
- 深浅主题截图（人工核对用，不进仓库）：`/tmp/opencode/panel-create-draft-02/shots/{light,dark}-conn-pop.png`、`{light,dark}-new-panel.png`。
- 评审修复批（2026-12-18，分支 `panel-create-draft-ticket-02-fixes`）复跑全绿：typecheck/lint；vitest 36 文件 322 例不变（themeCss 的弹层 max-height 断言改钉 `--pop-clearance`，只改断言不增例）；Playwright 115 条如上（新增黄态场景单跑 1.2s；黑洞地址的落回 closed 走显式断开，见 Comments）。

## Comments

- **开票时的候选形态（2026-12-17，已被上面的裁定取代，留作来历）**：新菜单按钮（文案候选「连接管理」，顺带裁「页面设置」要不要改名）；选中某页后入口呈现该页的连接段，已连接时给「断开」与「改配置」（改配置 = 断开后再编辑，「修改（先断开）」的场景在落地时回植）。底座已在：两页面的连接段组件与 `mountInPanel` / `PanelSlots` 挂点、`configPanel.tsx` 的面板骨架。当时预期核心零改动、改配置走 connect 换型语义。
- **候选形态 B（2026-12-17 设计讨论）**：页签行一排管连接。要点即上面的「要点」1–4；可选项三项（2×2、摘要带波特率、最近连接）与票 04 另裁。依据：同类工具都是「一个页签 = 一条连接」（Xshell、ShellRS、PuTTY 的 Change Settings）；NN/g 关于隐藏导航的实测（桌面端藏进图标后使用率约 50% → 27%、任务慢 39%），所以页签露在外面、进「⋯」的只是偶尔才用的动作；齿轮会被读成全局设置，且只有一两个动作不该藏进图标；Windows Terminal 维护者拒绝把「＋」做成菜单（总有人只想快点开一个新页签）。也考虑过把菜单栏变成常驻的快连条，没选：那 31px 省不出来，且「＋」只能先建空页再填，是 panel-create-draft/01 明确否掉的路径。
- **双轴 code-review 的结论（2026-12-18）**：评审来源是集成分支 `panel-create-draft` 的 `1d1635e..caab98c` 双轴评审（仓库 Standards 一轴、票面 Spec 一轴）。主干核实通过；修复批落在 `panel-create-draft-ticket-02-fixes`（正典文档「标签」归一——「三、页面」段属本票重写范围改「页签」，L21 的「标签壳」（票 33 批的目录描述）与 L27/L115 的「浏览器标签页」（浏览器的页签概念）不在本票重写范围，未动；「；；」笔误；`applySeed` 形参名；弹层净空抽 `--pop-clearance`；同形骨架注释互指；e2e 补状态点黄态）。两条 judgement call 留档：① SR/终端两页各有一份同形骨架（mountSeed 播种 + lastCore* 沿上跟随 + dirty 标记 + 两步重连 + 脚部三态），可抽共享 hook 收口——本次只在两处注释互指（一处改动两处同改），抽取归后续票；②「按新参数重连」整份表单发出，票 06 未修时可能以陈旧值盖回生效参数（票面「既有缺口」已列，此处留档提醒）。修复批自己的一个决定：状态点黄态的 e2e 走黑洞地址（10.255.255.1:5000）钉 `connecting`，落回 closed 用显式断开收场——内核的 SYN 重试窗约两分钟，场景等不起自然失败。
- **关票 + 合并落点（2026-12-18）**：merge commit `b6c763a`（integration 分支 `panel-create-draft`，`--no-ff` 并入 `panel-create-draft-ticket-02-fixes` a189609，无冲突）；实现 tip `caab98c`（票 02 分支 `panel-create-draft-ticket-02` 落点 fe054a0 的合并）、修复批 tip `a189609`；本机验证：vitest 36 文件 322 例、playwright **115 passed / 0 failed**。
