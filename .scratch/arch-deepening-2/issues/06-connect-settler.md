# 6: core.rs 连接清算抽 ConnectSettler（走查候选 5，与 UI 线并行）

**Status:** claimed（2026-12-20 开工）

**Spec:** `.scratch/arch-deepening-2/spec.md`（决定 5）

**Blocked by:** 无（Rust 侧与 UI 三条线零交集，随时可动工）

**What to build:** 照 ADR-0007 先例，把 core.rs 里散在各地的连接清算簿记抽成内部 module（暂名 ConnectSettler，文件名动工时定），给「扣回答、等事件、再答」惯用法立第三道 seam。

- 收拢三件事：`pending_connects` 挂单（≈:1081-1165）、`settle_connects` 扣回答补答、`parked_recvs`/`settle_parked_recvs[_as_gone]`（≈:460-487）；散点在 `connect`/`handle_message`/`settle_page_events`。
- 纪律逐条照抄 ADR-0007：
  1. **不摸回答通道**：`PendingConnect` 存数据（key、id、page_ref、时刻）不存 oneshot sender；清算返回效果枚举，core 拿效果去落板、广播事件、答两头的 oneshot。「先广播后回答」的次序仍归 core（上轮 C4/票 06 既成）。
  2. **不摸钟**：方法带 `now: Instant`，settler 自己不调 `now()`。
  3. **清算链整条进门**：挂单/清算/gone 清场全归 settler，调用方只递事实。
- 效果枚举的形状是票内实现细节，不进 spec；settings 持久化（`set_settings` ≈:1863-1889 → settings::store）已薄且干净，**不立 seam**。

## Acceptance

- [x] settler 单测：挂单、清算补答、gone 清场、换位窗口中的现查（照 approval_gate 纯状态机测试风格）。**9 例**（挂单_扣着不清算、清算_按键认领_数据与载荷原样交回、清算_新数据到_欠条按页交回、gone清场_页面没了_欠条交回按页清账、外壳走了_条子扔掉不答、换位窗口_按稳定键认领_写法原样交回现查、超时到点_只认递进来的now、next_deadline_取最早到点、settler不发回答_交回后接收端还是空的），先红后绿（桩实现 8 红 → 实现后 9 绿）。
- [x] wire 层既有测试原样当回归网：`cargo test -p dbg-app` 全绿，无测试改判。**261 passed / 0 failed**（lib 77 含新增 9，集成套件零改动零改判）。
- [x] grep：core.rs 内 `pending_connects`/`parked_recvs` 簿记散点收拢，`connect`/`handle_message`/`settle_page_events` 只递事实。字段 `pending_connects`/`parked_recvs` 与全部簿记（push/drain/retain，四处 `drain_where` 调用）已迁 settler；core.rs 余下的命中只是 `settle_parked_recvs[_as_gone]` 两个具名出口的方法名（settler 交回欠条 + core 现查/答两头的合体处，判读口径见 Comments ③）。
- [x] `CARGO_INCREMENTAL=0 just quick` 全绿（exit 0；ui 四段 typecheck/lint/test 这次也没被并行代理挡，全跑过；首跑 cli 测试一例吃 SIGINT 的 flake 见 Comments ⑤）。

## Comments

### 实现记录（2026-12-20 收口）

**落点**：新文件 `crates/dbg-app/src/connect_settler.rs`（355 行，`pub(crate)` module，lib.rs 注册）；`core.rs` 2094→2064 行；`lib.rs` 加一行注册；`approval_gate.rs` 只改一行指路注释（见 ④）。

**效果形状**（对「效果枚举」的裁夺，见偏离 ②）：settler 的清算只有一种效果——把扣着的欠条**原样交回**（`Vec<HeldConnect>`/`Vec<HeldRecv>`，Held* = 数据记录 `PendingConnect`/`ParkedRecv` + 不透明回答载荷 `oneshot::Sender<Response>`），没有审批门 `submit`/`resolve` 那样的分岔，单变体枚举是空架子，故落成结构体交回。API 九件：`hold_connect`、`settle_connects(key)`、`hold_recv`、`settle_recvs(key)`、`settle_recvs_as_gone(key)`、`due_recvs(now)`、`next_deadline()`、`drop_for_shell(shell)`、`new()`。

**纪律落法**：①不摸回答通道——扣着的数据只有键、调用 `id`、页面写法（、recv 欠条的超时 `deadline`），oneshot 是随单载荷，settler 从不 `send`，静默保底测试钉住「交回后接收端还是空的」；②不摸钟——`due_recvs`/`next_deadline` 只认递进来的 `now`，settler 不调 `now()`；③清算链整条进门——挂单/清算/gone 清场/外壳走了扔条子九个方法全在 settler，core 侧 `connect`/`handle_message`/`close_page`/`on_board_data`/`next_deadline`/`fire_due` 只递事实（连接事件到了、数据到了、页面没了、超时刻、外壳走了）。

**散点收拢前后对照**（core.rs 侧）：
| 触点 | 前 | 后 |
|---|---|---|
| 字段+构造 | `pending_connects`/`parked_recvs` 两本 Vec（:313/:315/:450/:451） | `settler: ConnectSettler` 一字段 |
| 挂单 | `connect` Ok(true) 直接 push（:1535）；`recv` 直接 push（:1394） | `settler.hold_connect`/`hold_recv` 递事实 |
| 清算 | `settle_connects`/`settle_parked_recvs`/`settle_parked_recvs_as_gone` 各自 drain+答（:1547/:871/:883） | 同名具名出口变薄壳：`for held in self.settler.settle_* { 现查并答 }` |
| 超时 | `fire_due` 手抄 read_recv 答法（:629）；`next_deadline` 手扫 Vec（:600） | `settler.due_recvs(now)` + `answer_parked_recv` 共用出口；`settler.next_deadline()` |
| 外壳走了 | `parked_recvs.retain`（:752） | `settler.drop_for_shell(shell)` |
| 助手 | core.rs 的 `drain_where`（四处共用，:1900） | 随迁删除；同形助手各归各 module（approval_gate.rs 的指路注释改指 connect_settler.rs） |

收拢的意外红利：新数据到与超时到点原先各抄一遍「read_recv → Response」的答法，现在同走 `Core::answer_parked_recv` 一份。

**偏离与判读口径**：
① 票面括号里 PendingConnect 的数据列了「时刻」——没加：connect 挂单没有超时语义，加了没人读（clippy `-D warnings` 不容 dead code）；时刻真在用的是 `ParkedRecv.deadline`（recv 欠条的超时），settler 里到点判断只认递进来的 `now`。
② 「清算返回效果枚举」落成**效果结构体交回**（`Vec<Held*>`）：本域清算无分岔，单变体枚举是空架子；spec 已写明效果形状是票内实现细节。语义上与 ADR-0007 的「效果交回、core 答」完全一致。
③ grep 验收的余留命中：core.rs 还有 `settle_parked_recvs`/`settle_parked_recvs_as_gone` 两个方法名——它们是「settler 交回欠条 + core 拿 `read_recv` 现状/总页数去答」的具名出口（现场状态在 core，答两头归 core），不是簿记；`pending_connects`/`parked_recvs` 字段名与全部 push/drain/retain 已不在 core.rs。
④ `approval_gate.rs` 一行注释：`drain_where`「与 core.rs 同形」的出处改指 connect_settler.rs（core.rs 那份随迁删了）。
⑤ `just quick` 首跑在 debug-port crate 的 cli 测试 `a_named_instance_lands_in_its_own_discovery_file` 上吃 SIGINT 挂了一例——与本票无关的并行 flake（同树另一代理在跑测试），单独重跑即绿，第二次全量 `CARGO_INCREMENTAL=0 just quick` exit 0 全绿（ui 段没用到豁免）。
