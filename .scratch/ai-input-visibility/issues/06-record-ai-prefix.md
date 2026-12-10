# 6: 记录文件：AI 输入段加 `[AI]` 前缀

**Status:** resolved（2026-12-10 维护者验收：直接同意）

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 4）

**Blocked by:** 02

- 终端页开着记录时，核心在 AI `send` 落页的时机（02 已识别来源）往记录日志（scrub 可读文本那路，`crates/dbg-app/src/page.rs` 的 scrubber 写盘路径）写入一行标记段：AI 发送的文本以 `[AI] ` 前缀成段，与后续回显/输出自然区分。
- 只动记录文件；终端显示、字节流、MCP `recv`/`read_at`、`log_export` 的 scrub 口径（除前缀行外）不变。hex 发送与收发页不涉及。
- 前缀行的写入与 scrub 清洗状态机互不干扰（直接走日志文件的独立写行，不进 scrubber 的字节输入）。
- 单测：开记录 → MCP send → 日志文件含 `[AI] echo hi` 段；人的键入无前缀；关记录后无写入。

## Acceptance

- [x] 记录文件中 AI 输入段带 `[AI]` 前缀，其余内容不变。
- [x] `cargo test -p dbg-app` 全绿，workspace 不回退。

## Comments

**分支**：`aiv/06-record-ai-prefix`（worktree `/home/ghq/worktrees/aiv-t06`）。
**落地**：代码 commit `f25c3ba`（票 06：AI 的 send 落页时往终端页记录写 [AI] 前缀段），随后并入 integration tip `1a2ba5b`（票 03，纯前端，无冲突）。

### 实现口径

- 前缀写在票 02 已识别的落页时刻：`PageSession::send_terminal` 里 `source == WriteSource::Ai && params.text` 那个块（`pending_ai_input` 同一拍），新增 `write_ai_record_segment`——把 `[AI] {text}` 经 `RecordFile::write_line_or_stop` 写一行。**走日志文件的独立写行，不进清洗器的字节输入**，scrub 状态机照常吃回显字节，两边互不干扰（票面要求）。写不进去照旧停记录（与 `note_data` 同一收口）。
- 作用域天然限定终端页：`terminal_record` 只有终端页有。hex 发送没有原文、收发页的记录在 `SendReceiveState`、人的键入（写入帧）不走 send 路——都不写前缀，与票面口径一致。
- **口径说明（非偏离）**：前缀行只补行尾 `\n`，不强行另起一行——若之前的 scrub 文本停在行中（比如提示符 `root@board:~$ ` 没带换行），`[AI] ` 段就接在它后面，读起来像逐字誊录（`root@board:~$ [AI] echo hi`），随后的回显自然另起一行。要强制行首对齐需另记「上次写盘是否停在行尾」的状态，票面未要求，先不做。

### 测试证据（全部在 cargo 默认 2 job 上限下跑）

- 新增 `crates/dbg-app/tests/ai_input.rs` 3 条（TDD：先红后绿）：开记录 → MCP send → 文件含 `[AI] echo hi` 段且随后的回显行不带前缀；人的键入（界面写入帧）落盘无前缀段；关记录后 AI send 字节照常到调试机但文件一字节不动。该文件共 7 条全绿（含票 02 的 4 条）。
- `cargo test -p dbg-app` 与全量 `cargo test --workspace`：447 通过 0 失败；fmt / clippy `-D warnings` 干净；前端 typecheck / lint 干净，vitest（并入票 03 后 15 文件 124 用例，`--maxWorkers=2`）全绿。e2e 和 ui-build 交给 CI。
- ⚠️ 预存问题 1（票 02 Comments 已记）：`debug-port/tests/cli.rs::mcp_lists_its_tools_over_stdio_and_says_why_a_call_fails` 测试隔离竞态——本机全量跑仍会挂，单跑必过；本次全量 447 过、只挂它。
- ⚠️ 预存问题 2（新观察，建议 integration 层一并立票）：票 02 的 `ui_shell_typing_and_sending_stay_human` 在全量并行负载下两次撞 `board_received` 5 秒超时（伪终端读不满）。**已在基线 `828e6c6` stash 掉本票改动复跑复现同一失败**——纯负载抖动，与本票无关；单跑 6 连全绿。

### 评审修复记录（2026-12-09）

- `[AI]` 前缀段的文本载荷落盘前独立清洗（commit `b01079b`）：AI 发送文本可能带 ANSI/OSC，`[AI] {text}` 原样写行违反「记录的是 scrub 后的可读文本」。修法：`write_ai_record_segment` 对文本载荷单开一次全新状态机（`dbg_core::scrub::Scrubber::new().scrub`，洗完即弃），不复用主字节流清洗器——前缀段是注记不是流内容，独立清洗不吃、也不污染主状态机吃到一半的序列。新增 Rust 测试 1 条（TDD 先红后绿）：AI send 带 CSI 颜色序列 → 调试机收到原样字节、记录文件全篇无 ESC、`[AI]` 行只留可读文本；随后调试机回显带码输出照常洗净（主清洗不受影响）。该文件 8 条全绿。
- 票面 Comments 的「板子」随 GLOSSARY 避用词替换改「调试机」（commit `136a597`，多票注记见票 04）。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `ai-input-visibility-integration`；评审修复 commits：136a597（避用词）/ 54b4d21（EchoMatcher 空闲即冲）/ b01079b（[AI] 段独立清洗）/ 63a3dbf（CSS 与守卫去重）/ f0d7b6a（票面追记）——逐项记录见上文 Comments
- 修复后全量证据：cargo test --workspace 全绿（ai_input 8 条）、vitest 16 文件 132 用例、e2e 60 passed、fmt / clippy -D warnings / typecheck / eslint 干净

## Comments

- 2026-12-10 维护者验收：直接同意（ai-input-visibility 六票同批，实现/双轴评审/评审修复此前已随票落齐并并入 main）。
