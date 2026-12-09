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
