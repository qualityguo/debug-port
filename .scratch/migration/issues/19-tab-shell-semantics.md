# 19: 标签壳语义：新建、关闭确认、拖动排序、重启恢复

**What to build:** 标签栏的全部交互语义。加号新建弹页面种类菜单；关闭按连接状态分路（未连接直接关、已连接先弹确认、MCP 远程关闭不弹）；拖动排序；重启恢复上次的标签与选中项，首次启动默认开收发页和终端页两页。排序要动页面的位置编号（`gui:N` 按位置编），核心补一个重排接口；恢复逻辑归核心启动（设置模型的 `tabs` 键已就位）。

**Blocked by:** 18.

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md` User Stories 1–10、12。对应方案第 5 节 M4、第 6 节对齐清单「标签壳」段。测试走接缝 3；重排接口与恢复逻辑走接缝 1。

- [x] 加号新建：弹种类菜单（收发页、终端页两项；指令页不出现在菜单），点选后 `new_page`，标签出现且标题按核心命名规则（收发、收发 2、终端、终端 2）
- [x] 关闭语义：未连接直接关；已连接先弹确认（文案照旧版「该标签的连接尚未断开，确认关闭？」），确认才断开并关，取消不动；页面经 MCP 远程关闭（事件到达）不弹确认，标签直接移除
- [x] 全关允许：把标签全部关掉不被拦，外壳显示空壳态
- [x] 拖动排序：新接口方法（命名贴 wire 风格，如 `reorder_pages`）把页面挪到目标位置，`gui:N` 按新位置重算，页面列表事件广播；接缝 1 测试覆盖重排后页号语义与 close 后前移不回归
- [x] 恢复归核心：启动时按 `settings.tabs.keys`/`titles`/`current` 重建页面（核心直接建出对应种类的页面并应用存下的标题）；接缝 1 测试：重启后 `pages` 如实
- [x] 首次默认：`tabs.keys` 为空且没有 CLI 启动页时，默认开收发页和终端页两页（user story 10）
- [x] CLI 启动页优先：`--ssh`/`--serial` 给了就不恢复、按 M0 语义开指定的页
- [x] 外壳持久化：新建/关闭/排序/选中变化把 `tabs` 写回 `set_settings`（写回时机实现者定，但要经得起刷新与重启）
- [x] 临时提示接入：新建、关闭、连接开等操作的反馈走 18 的状态栏提示机制
- [x] Playwright 场景：对齐清单「标签壳」7 条逐条——同种类多开且各标签独立状态、加号菜单、关闭确认与远程不弹、拖动排序、重启恢复、首次默认、状态栏临时提示

## Notes

- 恢复归核心不归外壳（ADR 0002：页面是核心状态；MCP 拉起的无头实例也要有页面可用）。外壳只负责把变化写回设置。
- 旧版标签没有用户改名入口（`main_window.py` 只有 `setTabsClosable`/`setMovable`，没有改名 UI），所以不做改名接口；`tabs.titles` 存的是自动命名的结果，恢复时原样应用。
- 拖动的实现手段（HTML5 DnD 或库）实现者定，场景用 Playwright 的拖拽动作驱动；旧版语义是「标签可拖动排序，页面随之移动」。
- 同种类多开、每标签独立状态的场景，用两个收发页各连不同目标来断言互不影响。

## Comments

**2026-12-07 实现（代理，worktree m4-19-tab-shell，分支 ccode/m4-19-tab-shell，基于 main tip 8f0d0c9，收口时并入 main（票 20/21 已落）。** Checklist 逐条落点，提交按 TDD 红-绿小步走：

1. **`reorder_pages`**（921451c）：`crates/dbg-core/src/wire/methods.rs` 的 `ReorderPagesParams { page, to }`/`ReorderPagesResult { pages }`，`crates/dbg-app/src/core.rs` 加方法与 dispatch 臂——`Vec::remove`+`insert`，引用按位置重算，回答带挪完的清单；出界报「目标位置超出范围」、页面不存在照旧。接缝 1（`crates/dbg-app/tests/tab_shell.rs`）：`reorder_pages_moves_the_page_and_the_refs_follow`（挪完往 gui:0 写的字节落在被挪上来的那块板子上——页号语义贴位置）、`reorder_pages_rejects_a_bad_target_and_a_missing_page`。「close 后前移」已有钉子（`page_session.rs` 的 `close_page_closes_the_connection_and_the_rest_renumber`），没动。
2. **`pages_changed` 事件**（8661d18）：`CoreEvent::PagesChanged { pages }` 整表推送。广播的判定是指纹（`pages_signature`：位置、稳定键、三态、原因、客户端个数）前后一比——`dispatch` 尾（新建/关闭/排序/connect 同步路）、connect 臂、`Board*` 尾（连接事件路）三处；**广播走在回答前面，次序定死**。页面的字节和计数故意不在指纹里（一跳一跳地变，广播不起——计数显示靠票 20 的 500 毫秒清单轮询）。接缝 1：watcher 外壳逐条收到清单事件（新建、排序重算、三态、关闭）。日志事件的测试帮手（`page_session.rs` 的 `next_event`）跳过清单事件别接错道。
3. **恢复归核心**（dca07e5）：`Core::with_startup_pages` 三分支——CLI 启动页优先（给了就不恢复，M0 语义）；否则 `settings.tabs.keys` 非空按它重建（一格一个页面=种类 key，同种类可开多个；titles 原样应用，未知种类跳过；**命名计数接着存下的标题走**，恢复后新建的收发页叫收发 3）；再没有（keys 空的首次启动）默认开收发页和终端页两页（user story 10）。恢复只建页面不自动连（连接目标归票 20 的记忆）。`tabs.current` 核心消费不了（接口上没有「选中」的概念），外壳启动时自己落。接缝 1：`a_restart_rebuilds_the_pages_from_settings_tabs`、`the_first_run_defaults_to_a_send_receive_and_a_terminal_page`、`cli_startup_pages_beat_the_saved_tabs`。连带：`new_page` 与恢复共用 `kind_from_key`/`create_page`；`new_page_defaults_to_send_receive_and_names_by_kind` 按新现实改写（默认两页在，命名接着走）；票 16 的 MCP 兜底断言跟着改（兜底实例现在有默认两页）。
4. **加号新建**（fd804e5）：`ui/src/App.tsx` 的 `.tab-menu`（收发页、终端页两项，指令页不在迁移范围不出现），点选 `new_page`、标签随 `pages_changed` 出现、新页面成为当前页、提示「已新建「X」」；`connection.ts` 的 `onEvent` 接住事件（等回答的路上先到的也不丢——核心把广播排在回答前）。e2e：「加号新建，弹出页面种类菜单，点选后标签按核心命名出现」（`ui/e2e/tab-shell.spec.ts`）。
5. **关闭语义**（aa8c4ea）：标签变容器（`.tab-title` + `.tab-close`，× 停住冒泡）；`requestClose` 按三态分路——`closed` 直接 `close_page`，connecting/open 先弹 `.confirm`（文案照旧版「该标签的连接尚未断开，确认关闭？」），确认才断开并关、取消不动；关页提示「已关闭「X」」。MCP 远程关闭走事件路，标签直接移除，**开着的确认框也随事件自己收起**（`dismissConfirmForGonePages`）。e2e 两条：「关闭已连接的标签先弹确认；MCP 远程关闭不弹」（取消→远程关→确认框全程没替远程弹）、「把标签全部关掉不被拦，外壳显示空壳态」。
6. **拖动排序**（e1b5afc）：HTML5 DnD——拖起记起手位置、落在哪个标签就挪到那个位置，动手的是 `reorder_pages`，次序随事件回来。e2e：「标签可拖动排序，页面随标签移动」（拖到最前、再拖到末尾）。
7. **持久化与恢复的选中项**（53fe1fd）：`ui/src/shell/tabs.ts` 的 `tabsFor`（keys=种类 key、titles 原样、current 夹界）+ `initialSelectedIndex`（重启后外壳按存下的 current 落初始选中，vitest 五条）。写回时机：清单或选中一变就写（先 `get_settings` 读全量再改 tabs，别动别的键）；**第一份页面清单到手前不写**（ready 闸，别把存着的清成空）。e2e：「重启恢复上次的标签、标题和当前选中项」（同一份配置目录起两回，轮 settings.json 等落盘）、「首次启动默认开收发页和终端页两个标签」。
8. **临时提示接入**：新建（fd804e5）、关闭（aa8c4ea）由外壳直接 `notices.show`；**连接开归页面自己**——票 20 的 SendReceivePage 经 notify 报「已连接 目标」（合并时发现我起的事件级提示和页面级的在同一个槽里打架，事件级的退役，vitest 的 `connectionOpenNotices` 一并撤了）。e2e：「状态栏临时提示：操作有反馈，几秒后自己消失」。
9. **场景：同种类多开**（b0da23a）：「同一种页面种类可以开多个，每个标签一套独立状态」——两条终端页（加号连开两条），第一条键入的回显不出现在第二条里、切走再切回画面还在。票面笔记的「两个收发页各连不同目标」这轮走不了：收发页的连接切换是票 20 的表单（接口上没有模式开关），假板子的板子输出又只走先开的那个会话（`SshTestServer` 的板子通道只接第一条 shell）——留待票 20/25 的连接表单能开多份收发页时加强。
10. **合并 main（fa6fc83 及跟进）的三个并集决定**：(a) 连接层两边并一家——`onEvent`（我的 pages_changed + 票 20 的 page_log 分流）与 `onClear`（票 21 的清屏帧）都在，各自的测试都留；(b) 夹具并一家——`startServe` 抓手支持全部启动页种类、Shell 递两边的字段，票 20 的收发页场景改走「存下来的标签」恢复路径起页（恰好一条收发页，单页定位器不再撞上首启默认的另外两页）；(c) **票 20 过渡用的 500 毫秒轮询请了回来**——计数这类高频数值不在事件里，轮询只刷数据不动选中（轮询还整表重置选中会和用户点选打架，所以只取 pages）。票 21 的 SSH 记忆测试认它自己开出来的页面 id（默认两页在，页面不再从 gui:0 数起）。
11. **关键发现**：核心广播排在回答前（外壳两头都认，清单以事件为准）；TerminalPage 对 hidden 容器不重画——重新可见时按当前行列 `resize` 一下（票 21 重写的终端页里保留，393 行附近）；`gui:N` 前移会让终端页的连接重挂（画面不回放，等新字节恢复），位置编号的固有代价，终端页健壮性归票 21。
12. **`just check` 全绿**（合并 main 后复跑）：fmt / clippy -D warnings / cargo test --workspace / cargo deny --offline / ui-typecheck / ui-lint / vitest（80 条）/ ui-build / e2e（41 条：票 19 的 7 条对齐场景 + 票 18 的冒烟 + 票 20/21 的场景）。

**2026-12-08 M4 收口：实现、双轴评审、评审修复全落（77a09f1 已并入 main，复跑 check 全绿 vitest 113 / e2e 54），评审对本票无专项发现。翻 ready-for-human，待维护者验收。**

**2026-12-08 验收反馈修复（01f06a8 并入 main）：加号菜单原是静态位置的 absolute、无钳制，窗口矮时探出窗口顶被浏览器地址栏盖住——改为锚在加号下方（top:100% 右对齐）+ 视口内钳制，回归场景用 480×320 视口断言 boundingBox 全在视口内（tab-shell.spec 新增 1 条）。**

**2026-12-08 验收反馈第二刀：菜单锚在标签栏右缘（right:0.6rem）会跑到窗口最右、离加号很远——改锚在加号本身（tab-add-wrap 相对壳，top:100% left:0），钳制场景补「菜单左缘与加号对齐」断言。**

**2026-12-08 验收反馈第三刀：菜单的绝对定位壳（tab-add-wrap）只有加号宽，菜单项被收缩到文字竖排——菜单 width:max-content + 菜单项 nowrap，钳制场景补每个菜单项单行（高 <40px）断言。**
