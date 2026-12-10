# 2: 外壳：页面身份按稳定 key 认领，位置现查现用

**Status:** resolved（2026-12-10 维护者验收：直接同意）

**Spec:** `.scratch/reorder-stable-identity/spec.md`（Implementation Decisions 第 3/4 条）

**Blocked by:** 票 01

外壳组件挂载时把位置号抓死、换位后不重定向——错位根因的外壳半边（终端页 10 处、收发页 12 处调用点，触点清单见 `/tmp/opencode/reorder-notes/touchpoints.md`）。更紧的坑：两页组件的挂载 effect deps 含 `page.id`（`TerminalPage.tsx:396`、`SendReceivePage.tsx:315`），不修的话换位会整条 effect 重跑、`terminal.dispose()` 丢 scrollback。

- 「key → 当前位置」解析收成一个纯模块（如 `ui/src/shell/pagePos.ts`）+ vitest（清单变化、越界、页面被关、key 不在清单等口径；先例：tabs.ts / echoMatch.ts 的纯逻辑+测试文件模式）。
- App.tsx：页面槽位 React key 改用稳定 key（组件跨 reorder 不重挂载，xterm 历史随组件走）；选中态与确认框对账（`App.tsx:41`、`:75-79` 的 gui:N 字符串）一并改按 key。
- TerminalPage / SendReceivePage：身份只认 key；挂载 effect 不再依赖 `page.id`（换位不得 dispose/rebuild）；`pages_changed` 到达（或清单变化重渲染）时按 key 查新位置，重指 `watchPage`（`connection.ts:101-106` 再调一次即重指，同连接 offset/解码状态连续）并重发需要页参数的调用（set_term_size、轮询、清屏、记录、连接操作等）。
- 字节不丢：靠既有流偏移连续性兜住（同连接重指 watchPage，`stats.nextOffset` 不动）。不新增 read_at 回补机制——外壳今天没有 read_at 调用，spec 的「read_at 兜底」指既有接口能力；e2e 若见缺口，如实记 Comments 另行立题。
- 收发页 page_log seq 缺口的 log 对账现状不受影响，加测试钉住。

## Acceptance

- [ ] 拖拽换位后组件不重挂载（xterm scrollback 保留）。
- [ ] 换位后 watchPage 与各页参数调用落对新位置。
- [ ] 选中态/确认框按 key 对账。
- [ ] vitest 全绿（含新纯模块），`just quick` 全绿。

## Comments

- **分支 / 提交**：`reorder/02-shell-identity-follows-key` @ `2257abb`（基于 integration tip `6880829`；收尾时 integration 无新提交，merge 为 already up to date）。
- **实现**（票面四条 bullet 逐一）：
  1. 纯模块 `ui/src/shell/pagePos.ts`：`pageOfKey(pages, key)` 一个函数收拢「key → 此刻页面」，key 不在清单返回 null；gui:N 与页号的换算仍归 `protocol/pages.ts`，不重复造。六口径测试：按 key 认领、换位跟随、前后增删挪号、连接关了但页面还在清单里照样认领（重连不改号）、key 不在清单、空清单。
  2. App.tsx：标签与页面槽位的 React key 改 `page.key`（组件跨 reorder 不重挂，xterm 历史随组件走）；`selected` 改存 key，`resolveSelection`（pageArea.ts）改按 key 对账；确认框的对账（:75-79）与关页都按 key——`close_page` 的 page 参数从最新清单按 key 现查 gui:N（确认框开着时清单换过位也不关错页）；新建后的选中取 `NewPageResult.key`。`reorder_pages`/`close_page`/`new_page` 的方法参数语义一字未动（仍是位置引用，MCP 契约不变）。
  3. TerminalPage / SendReceivePage：挂载 effect deps 去掉 `page.id`（`[everActive, token]` / `[token]`）——换位不再整条 effect 重跑，`terminal.dispose()` 不触发、显示日志接续不丢。组件内不存位置号，只有 `pageIdRef`/`framePageRef` 两个跟着最新清单走的 ref。重指走两条幂等的路：页面自己连接上的 `pages_changed` 事件（快，键入路由立刻跟上）与清单变化重渲染（App 的事件/500ms 轮询把新位置带进 props）；按秒轮询的认领改按 key 兜底。重指时重发 `set_term_size`（行列取终端当下值），`log` 的页参数现查。笔记里 22 处清单逐一过：订阅类的（watchPage、ai_input 过滤、page_log 过滤、轮询认领、log）走重指/ref；点用类的（清屏、connect×6、send、record×4、select_path×3、disconnect_client、clear_counters、update_options）走渲染闭包里的最新 `page.id`——props 随清单刷新，天然现查现用。
  4. 字节不丢：同连接重指 watchPage，`stats.nextOffset` 与 TextDecoder 不动——连接层三个新测试钉住（换位后跟随新页号、旧槽位的帧丢弃且不记缺口、跨重指的半字符接上、键入落新页号）。未新增 read_at 回补。收发页 seq 缺口对账抽成纯模块 `sendReceive/logFeed.ts`（一比一搬运，含触发事件进缓冲的细节），六个测试钉住「换位窗口被页号过滤掉的增量以缺口现形、对账重来后接续」。
- **测试证据**：vitest 18 文件 149 用例全绿（`--maxWorkers=2`；票 01 时 133，本票新增 16 = 6 pagePos + 7 pageArea + 6 logFeed + 3 connection，其中 pageArea 是 resolveSelection 改按 key 的改写加一例换位用例）；`cargo test --workspace` 460 passed 0 failed（tab_shell 11、page_session 63 等核心侧原样全绿，本票零 Rust 改动）；fmt/clippy/ui-typecheck/ui-lint 全干净。
- **偏离**：
  1. `just ui-test` 配方裸跑 vitest 不带 worker 上限，按 CPU 约定改跑 `npx vitest run --maxWorkers=2`，其余条目照 `just` 原配方执行——内容与 `just quick` 等价。
  2. 预存抖动如约未修：`tests/cli.rs::mcp_lists_its_tools_over_stdio…` 整工作区跑时挂过一次，单跑即过（票 01 已基线核验与本特性无关）；随后复跑整工作区 460 全绿。
  3. 「加测试钉住 page_log 对账」靠把接续状态从 SendReceivePage 抽成纯模块（`logFeed.ts`）——组件内闭包没有 vitest 缝，抽纯是钉住现状的最小改法，行为零变化。
  4. 收发页重指不强制重发 `log`：换位窗口被页号过滤掉的增量必然让下一个认得的事件 seq 跳号，既有缺口对账自己接上（logFeed 的换位用例钉这条）；没丢事件时强行重播种是多余的全量拉取。
  5. 发送框节流器（300ms）里在路上的 `update_options` 若恰逢换位，仍带旧位置引用——窗口毫秒级、与 MCP 在途竞态同类，未加机制，如实记下。
- **给票 03 的交接**（组件接线无单测，等 e2e 钉）：
  - 拖拽换位后组件不重挂：断言每个标签下仍是自己的文本（xterm scrollback 随组件）。
  - 换位后继续键入/新输出落对标签（pages_changed 快路的重指）。
  - 收发页同样一组：换位后显示日志接续（缺口对账自动补）、send 落对页。
  - 选中态跨 reorder 保持、确认框开着换位后确认关的还是原来那页。
  - 混合排布（终端+收发）换位互不串位。
  - 换位瞬间在途字节不丢（现有量关卡 stats.gaps/throughput 语义不变）。
- **评审修复（分支 reorder/review-fixes）——换位窗口的流帧竞态，真修** @ `8a96f57`：双轴评审的最重发现。核心换位到外壳 follow 重指之间有个窗口：旧页号上新占用会话的流帧能过 `frame.page !== this.page` 滤网（ui/src/protocol/connection.ts）直接进终端画面；外帧还把 `stats.nextOffset` 改锚、后续真帧全记 gap（终端页无自愈）。修法照本特性确立的 wire 增量模式：核心 Stream 帧头带上发出会话的稳定 key（`01 | 页号 u32 | 偏移 u64 | key u32 | 负载`，帧头 13→17；`crates/dbg-core/src/wire/frame.rs`，`on_board_data` 填 `key.0`；wire.rs 金标准向量与 ui 的 frame.test.ts 两头同步改），外壳连接层 `watchPage(page, key?)` 收期望 key，已知 key 时按 key 滤帧——key 不符的直接丢、不碰偏移记账（stats 不记缺口）；换位前在途的本会话帧（旧页号、key 相符）照收，字节一个不丢。页号字段保留不动，MCP 位置契约零变化。TDD：连接层两测试先红（外帧的 key 字节被当负载上屏、在途帧被页号滤掉丢字），绿后既有重指三测试照绿（帧构造器带 key，断言原样）；Rust 侧 `tab_shell.rs` 新测试 `stream_frames_carry_the_stable_key_of_their_session` 钉住「流帧带发出会话的 key、换位后同页号的帧带新占坑会话的 key、key 跟会话不跟位置」。页组件 4 处 watchPage 调用交 `page.key`。`scripts/measure.mjs` 的帧头长度 13→17 跟着改（量卡片按旧头长解析会把 key 字节当负载）。
- **评审修复偏离（如实记录）**：spec Implementation Decisions「stream 帧寻址照旧」的**字面**被本修复突破——流帧头加了 key 字段，外壳认帧从「只按页号」变「已知 key 时按 key」；**精神**完好：`gui:N` 位置语义、MCP 方法契约、写入/清屏帧形状一字未动。二进制帧不是 serde、无 `#[serde(default)]` 可用：旧外壳读新帧头会把 key 字节当负载——但外壳与核心同二进制出货（serve 内嵌 ui/dist），版本错位在实际交付中不存在，如实记下。
- **评审修复——follow 抽共享 hook** @ `33b80f7`：TerminalPage 与 SendReceivePage 的重指实现近乎逐字双写，抽成 `ui/src/shell/usePageFollow.ts`（按 key 认领 → 重指 watchPage → `refollow` 补发），终端页补发 `set_term_size`（行列取终端当下值）用 refollow 参数表达，收发页不传即无；顺手消掉 `pageIdRef`+`framePageRef` 的 Data Clumps——收成单 ref（gui:N），流帧页号由它现算（`framePage()`）。vitest 151、typecheck/lint 全绿，reorder-ownership + terminal + sr 的 e2e 35 条复跑照绿。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `reorder-stable-identity-integration`；评审修复 commits：8a96f57（流帧带稳定 key、外壳按 key 滤帧）/ 4bae767（核心路由钉子）/ d8deea0（e2e 补选中态与确认框两条）/ e60e13d + e19b840（避用词与 rpc 收拢）/ 33b80f7（follow 共享 hook）——逐项记录见上文 Comments
- 修复后全量证据：cargo test --workspace 464 passed、vitest 18 文件 151 用例、e2e 67 passed、fmt / clippy -D warnings / typecheck / eslint 干净

## Comments

- 2026-12-10 维护者验收：直接同意（reorder-stable-identity 三票同批，已并入 main，评审修复与测试证据随票）。
