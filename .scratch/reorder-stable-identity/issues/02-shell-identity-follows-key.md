# 2: 外壳：页面身份按稳定 key 认领，位置现查现用

**Status:** ready-for-agent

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
