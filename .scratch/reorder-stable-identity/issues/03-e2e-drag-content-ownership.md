# 3: e2e：拖拽换位后内容归属

**Status:** resolved（2026-12-10 维护者验收：直接同意）

**Spec:** `.scratch/reorder-stable-identity/spec.md`（Testing Decisions）

**Blocked by:** 票 02

场景直接编码 bug 复现（先例：`tab-shell.spec.ts:113-126` 的 dragTo + harness 的 startServe / callMethod / waitPageState / PTY 回声板）：

- 两个终端页各打出标记文本 → 拖拽交换 → 断言每个标签下显示的仍是自己的内容；交换后各打新文本，验证路由仍正确。
- 收发页同样一组（收发数据跟标签走）。
- 混合排布（终端 + 收发）换位互不串位。
- 连续快速拖拽多次，最终顺序与内容对应关系始终正确。
- 某页断开状态下拖拽，各页连接状态显示跟对页面。

既有 tab-shell 拖拽排序场景（只断言标签次序）保持全绿；核心侧 reorder 语义测试（`tab_shell.rs`）不回退。

## Acceptance

- [ ] 上述场景入 Playwright 清单且本地 `just e2e` 全绿。
- [ ] 既有场景不回退。

## Comments

- **分支 / 提交**：`reorder/03-e2e-drag-content-ownership` @ `218dfa1`（基于 integration tip `c5403b2`；收尾时 integration 无新提交，merge 为 already up to date）。实现零 Rust 改动：夹具只把 `startFakeBoard` 开放给场景（假调试机的输出只伺候先到的会话，第二条终端页要有自己的回声就得再起一块，进程由场景自己 kill），另加新场景文件 `ui/e2e/reorder-ownership.spec.ts`（463 行）。
- **e2e 数字**：本地 `just e2e` **65 passed（2.0 分钟，0 failed，无重试）**= 既有 60 条原样全绿 + 本票新增 5 条。playwright 按配方默认 worker 数（配置里的串行 1）。
- **五组场景逐一**（票面 bullet → 场景，断言全走外壳外部视图：点开标签看它名下可见页面槽的画面/日志/连接状态）：
  1. **两终端换位内容归属**：ssh 启动页（自动连假调试机）+ 加开终端 2 经接口连第二台假调试机，各打标记 → dragTo 交换 → 各标签下仍是自己的标记、对方的标记一字不在；换位后报时（只进「终端」会话的持续输出）在原标签下继续涨，再各打新文本，路由仍正确（互不串）。
  2. **两收发页收发数据跟标签走**：PTY 回声调试机 + 本机 TCP 回声服务（node:net）各连一条，各打标记 → 交换 → TX+RX 整段日志跟各自标签走；交换后再发，收发页 A 走 PTY 回声、B 走 TCP 回声，对端收到的字节对拍（A 的字节不出现在 TCP 对面的留底里）。
  3. **混合排布互不串位**：终端页（假调试机）+ 收发页（TCP 回声）各打标记 → 交换 → 终端画面跟终端标签、收发日志跟收发标签，新输出路由仍正确。
  4. **连续快速拖拽**：底座同 1，一鼓作气 dragTo 五回（中间不等 pages_changed 落定）→ 终态用确定性同步点安顿（标签次序与接口 pages 清单次序一致，不睡等）→ 次序、内容对应、键入路由全对。两张标签每回都是对调，五回终态即对调后次序——渲染滞后下每回仍是对调，终态判定与路径时序无关。
  5. **断开状态下拖拽**：收发页连着（PTY）、终端页一直不连 → 换位后各标签下连接状态跟对页面（● 已打开/● 已关闭）；再拔出调试机让收发页真断开（带原因），断开态下再换位，状态、原因、日志画面仍跟对页面。
- **既有场景不回退**：tab-shell 拖拽排序（只断言标签次序）、ai-toggle 等全部 60 条原样绿；核心侧 `tab_shell.rs` 等 Rust 测试零改动（本票不碰 crates）。
- **红绿记录**：票 01/02 已把修复落好，场景写完在当前分支**直接绿**——没有真红阶段，如实记录。补了一个破坏性验证证明场景确实编码了 bug：把 App.tsx 页面槽 React key 临时改回按位置的 `page.id`（bug 的外壳半边：换位后组件不重挂却换人），跑新场景——5 条红 4 条（两终端/两收发/混合/连续快拖），失败签名与维护者报的完全一致（「终端 2」标签下出现的是报时和 swap-mark-A——内容钉在槽位上，不是跟着标签）；改回后全绿。断开态那条（场景 5）在破坏验证下仍绿：三态显示走 props 渲染，不依赖组件身份——票面只要「状态跟对页面」，它钉的口径更宽的实现对它天然免疫。
- **时序与抖动**：全部同步点用确定性设施——`waitPageState`（接口轮询连接三态）、`expect.poll`（流帧/日志/状态落定）、场景 4 的「标签次序 = 接口清单次序」安顿判定；没有加长超时或睡眠。本轮 `just e2e` 一次全绿无复跑，未观察到环境性抖动。
- **偏离与如实记录**：
  1. 夹具 `callMethod` 首条消息就返回，`pages_changed` 抢在回答前时会接错（核心事件走在回答前）——新场景自备 `rpc`（按 id 认回答，ai-toggle 的 aiCall 同思路）；夹具本体没动，别的场景照旧。
  2. 两终端场景的回声安排：假调试机回声只进先到的会话，第二台再起一块（夹具开放 `startFakeBoard`）。ssh 启动页只有「终端」一条（CLI 启动页优先、不给默认两页），加开即「终端 2」，无需先关收发页——探查阶段误以为 ssh 启动也有默认两页，读 `with_startup_pages` 后修正。
  3. 每页连接在页面首次激活才接、晚到的字节流不回放（既有语义）——场景里先点开终端 2 再经接口连第二台调试机，开场横幅才接得住；这条顺序是场景写法对既有行为的顺应，不是新机制。
  4. 场景多为多阶段（连接、标记、换位、再标记），单条测试预算 90 秒（playwright 配置默认 30 秒）；断言内部的等待仍是确定性 poll，预算给的是流程长度，不是掩盖抖动。本轮最慢一条 5.6 秒，远未触顶。
  5. 场景 5 的「断开」含两态：从未连接的已关闭（终端页）与真拔出的断开（收发页带原因），票面「某页断开状态下」两种都覆盖。
- **验收**：`[x]` 场景入 Playwright 清单且本地 `just e2e` 全绿（65 passed）；`[x]` 既有场景不回退。Status 保持 ready-for-agent 不动（收口归维护者）。
- **评审修复（分支 reorder/review-fixes）——票 02 交接清单点名的两条零覆盖补齐** @ `d8deea0`，进 `ui/e2e/reorder-ownership.spec.ts`（第六组「选中态与关闭确认」）：
  1. **选中页换位后选中态跟对页面**：`tab-current` 高亮与可见页面槽都跟 key 走——换位后「终端」挪到第二位，选中还在它身上，可见槽是 A 的画面、B 的一字不在。
  2. **确认框开着时换位，确认关掉的还是原来那页**：换位走接口 `reorder_pages` 而不是 dragTo——确认框的 backdrop 盖住标签栏（position:fixed inset:0），人的手拖不了，MCP（AI）的手能换，这正是 close_page 按 key 现查要扛的竞态；接口换位 → `waitTabsSettled` 安顿 → 点确认 → 标签栏剩「终端 2」（关错的话剩的是「终端」），活下来的槽里是 B 的画面。
  破坏性验证照票内先例：App 选中改按位置回落（`setSelected(index)`——key 从 1 起，索引当 key 大多落空、落空即回落第一页）、关页改用确认框攥着的过期 gui:N——两条红（选中高亮落错标签；关掉的是另一页、存活槽里是 A 的报时流），复原后两条绿。
- **评审修复偏离（如实记录）**：
  1. 场景 ① 没钉「换位后键盘接着落对页」——拖拽的 mouseup 让选中页的 xterm 失焦，点已选中的标签不重抢焦点（焦点效果只跟 `active` 变化走），键入落空；属拖拽交互手感（spec Out of Scope），路由本身由既有场景 1 的「点标签→键入」钉住。
  2. 夹具注释避用词残留清了一处 @ `e60e13d`：`startFakeBoard` 注释首行的「假板子」→「假调试机」（同块其他句已是正词，只清这一处残留；harness.ts 其余注释里的「板子」是票 18 的既有文字，不在本票评审指认范围，未动）。
- **评审修复——「按 id 认回答」三处并存收拢** @ `e60e13d`+`e19b840`：本票偏离 1 交代的自备 rpc 收拢进夹具——`callMethod` 升级成按 id 认回答（事件帧没有 id，跳过等带 id 的那条；票 19 的「事件走在回答前」不再接错），reorder-ownership 删本地 rpc、shell.spec 的内联 WebSocket 版（收发页占位场景）也归 callMethod；相关四文件（reorder-ownership/shell/tab-shell/splitter）场景复跑 24 条照绿。
- **不修的（有先例，如实记录）**：pagePos.test.ts 的 PageInfo 测试字面量第三份**不合并**——上轮 aiv 评审明确认定「每测试文件一份 Fixture 是仓库既有惯例」（tabs/pageArea/pagePos 各自一份），不为它立共享夹具；本票场景文件同理不抽。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `reorder-stable-identity-integration`；评审修复 commits：8a96f57（流帧带稳定 key、外壳按 key 滤帧）/ 4bae767（核心路由钉子）/ d8deea0（e2e 补选中态与确认框两条）/ e60e13d + e19b840（避用词与 rpc 收拢）/ 33b80f7（follow 共享 hook）——逐项记录见上文 Comments
- 修复后全量证据：cargo test --workspace 464 passed、vitest 18 文件 151 用例、e2e 67 passed、fmt / clippy -D warnings / typecheck / eslint 干净

## Comments

- 2026-12-10 维护者验收：直接同意（reorder-stable-identity 三票同批，已并入 main，评审修复与测试证据随票）。
