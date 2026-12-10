# 1: MCP 源头拆分软约束：工具说明立规矩 + send 返回拆分 hint

**Status:** resolved（2026-12-10 维护者验收：直接同意）

**Spec:** `.scratch/ai-input-visibility/spec.md`（决定 2）

**Blocked by:** None

AI 发长命令（多管道、`&&` 链）时回显难读。约束放在输入源头，软约束两半：

- `send`/`send_and_wait` 的工具说明（`SEND_AND_WAIT_DOC` 等，`crates/dbg-mcp/src/lib.rs`）补一条规矩：优先拆成多条命令分条发送；仅在必须保留管道 `|` 或短路 `&&` 语义时才连写。
- `send` 检测文本里含 `&&` 或 `;` 时，返回值附 `hint` 字段（非致命，不拒绝、不改动内容）：「命令含 &&/;，若语义允许建议拆成多条发送」。注意只对终端页提示（收发页不是 shell，不提示）；hex 发送不提示。

## Acceptance

- [ ] 工具说明更新，`transport_list`/tools list 断言测试相应更新。
- [ ] 含 `&&` 的终端页 send 返回带 hint；不含则无；收发页/hex 无 hint。
- [ ] `cargo test -p dbg-mcp` 全绿，workspace 不回退。

## Comments

- 分支 `aiv/01-send-split-hint`（基于 integration `79bdfd9`），落地 commit `92efd37`。
- 说明半边：`SEND_DOC`/`SEND_AND_WAIT_DOC` 按票补「优先拆条发送，仅在必须保留管道 `|` 或短路 `&&` 语义时连写」；tools list 测试（`the_client_can_list_send_and_recv`）加两个说明断言。
- 行为半边：hint 检测放 MCP 层（核心不管 shell 语法），经核心 `pages` 查页面 `plugin` 判终端页；文本含 `&&`/`;` 且是终端页才附 hint（票面话术原文），不拒绝、不改动内容。hex 与收发页不提示；`pages` 查不到（实例刚换、页面刚关）静默跳过——hint 是尽力而为，不为它报错。
- 测试证据：`cargo test --workspace` 全绿共 429 过（dbg-app 162、dbg-core 181、dbg-mcp 54、dbg-transport 32），其中 dbg-mcp tools.rs 18→20（新增 `send_hints_to_split_compound_commands_on_terminal_pages`、`send_only_hints_terminal_pages_and_text_sends`）；`just quick`（fmt/clippy -D warnings/test + 前端三件套，vitest 113）全过。
- 与票面的两点口径说明（非偏离）：① hint 只落 `send` 工具——票面原文如此，`send_and_wait` 内部直呼核心 send、返回值是等待结果，只在说明里立规矩；② hint 话术照票面「命令含 &&/;，若语义允许建议拆成多条发送」原样。
- `just gen-types` 跑过：ui/src/generated 无 diff（hint 是 MCP 层注入的动态字段，未动任何 TS 导出结构）。
- 环境备注：本机磁盘曾满（ENOSPC），检查以 `CARGO_PROFILE_DEV_DEBUG=0` 关 debug 信息跑，检查内容与 CI 同命令同语义。
- Status 保持 ready-for-agent，评审在 integration 层统一做。

## 收口（integration）

实现、双轴评审（Standards / Spec）、评审修复全部落地；随 integration 收口翻 ready-for-human，待维护者验收。

- 分支 `ai-input-visibility-integration`；评审修复 commits：136a597（避用词）/ 54b4d21（EchoMatcher 空闲即冲）/ b01079b（[AI] 段独立清洗）/ 63a3dbf（CSS 与守卫去重）/ f0d7b6a（票面追记）——逐项记录见上文 Comments
- 修复后全量证据：cargo test --workspace 全绿（ai_input 8 条）、vitest 16 文件 132 用例、e2e 60 passed、fmt / clippy -D warnings / typecheck / eslint 干净

## Comments

- 2026-12-10 维护者验收：直接同意（ai-input-visibility 六票同批，实现/双轴评审/评审修复此前已随票落齐并并入 main）。
