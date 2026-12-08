# 33: M6 交付：README / 功能设计文档 / 构建说明 + 评审缓办重构

**What to build:** 两块。其一，M6 交付物：重写 README（功能表不列 `save_receive`——第 10 节第 9 条；目录结构补齐 `ipc.py`/`framer.py`/`protocol_def.py`/`protocol_page.py`/`theme.py` 的对应新结构；使用环境按开发机/调试机写，指向 `docs/调试机准备.md`）；功能设计文档重写进本仓库（旧仓库那份自称「可据此一比一复刻」的作废，按新版实际行为写，含 13+ 处有意的行为差异）；开发机从源码构建并跑通 `just check` 的说明（工具链版本在 `rust-toolchain.toml`/`.nvmrc`，README 或 docs 一节）。其二，票 32 评审缓办的两项判断级重构：`dbg-mcp/src/lib.rs` 的等待引擎/帧记忆拆成独立模块（Divergent Change）；页号裸 `String` 收成 `GuiPageId` 新类型（Primitive Obsession）——重构不改行为，现有测试全绿即验收。

**Blocked by:** None（M5 已收口并入 main）。

**Status:** resolved（2026-12-08 维护者验收）

**Spec:** `.scratch/migration/spec.md`；方案第 5 节 M6 原文、第 10 节行为差异清单、附录 C 第 6/11 条；票 32 Comments 的两条缓办记录。旧仓库 `/home/ghq/qt/debug-assistant`（READ-ONLY）的 README 与功能设计文档是对拍起点。

- [x] README 重写：功能表、目录结构、快速上手、使用环境（开发机/调试机）、构建说明 —— `README.md` 全量重写（提交 0240fb6）：简介 + 界面功能表 + 13 个 MCP 工具表（无 `save_receive`，附录 C 第 6 条）+ 目录结构（新树 + 旧版漏列文件去向：`ipc.py`→`dbg-app` 的 local_interface/discovery/client，`theme.py`→`dbg-app::theme` 加 `ui/src/shell` theme/themeCss，`framer.py`/`protocol_def.py`/`protocol_page.py` 属协议解析与指令页、迁移范围之外无对应物——附录 C 第 11 条）+ 快速上手 + 使用环境（指向 `docs/调试机准备.md`）+ 从源码构建（`rust-toolchain.toml` 1.100.1 / `.nvmrc` v26.14.0 / `just check`）
- [x] 功能设计文档落本仓库，行为以新版实际为准，逐条列有意差异 —— `docs/功能设计.md`：核心（dbg-core/dbg-app）、三种外壳、本地接口方法面、页面（收发页/终端页/连接与字节流/OSC 3008）、MCP 13 工具行为、安全模型；「与旧版有意的行为差异」一节逐条转录方案第 10 节全部 17 条（标题句照原文）+ 附录 C 行为修正第 2/3/5 条的对应关系（即第 10 节第 5/6/8 条）。用词过 GLOSSARY（开发机/调试机，无「板子」「标签页」；`transport`/`plugin` 按豁免只出现在历史命名处）
- [x] 两项重构落地，行为零变化，`just check` 全绿 —— 见 Comments
- [x] `just check` 全绿 —— `CARGO_INCREMENTAL=0 just check`（2026-12-08，末次复跑）：cargo workspace **431 passed / 0 failed**（dbg-mcp **56**，与票 32 基线同数：wait 8 / autostart 14 / discovery 1 / tools 18 / tools 内嵌 8 / watchdog 7）、cargo deny ok、vitest 全绿、vite build ok、Playwright e2e **59 passed**（1.8 分钟）

## Notes

- M6 关卡：README 和功能设计文档写完；开发机上从源码构建成功，`just check` 全绿。
- 留给维护者的（不在本票）：VS Code 注册补走（需 Copilot Chat 环境）、真板子上过第 6 节对齐清单。

## Comments

**2026-12-08 收口（子代理，工作区 m6-33-delivery，基于 origin/main 顶端 9e25ff9）。** 两项重构 + 两份交付物，全部行为保持，`CARGO_INCREMENTAL=0 just check` 全绿。TDD 口径：行为保持型重构以现有测试网为验收（接缝是 `DebugPortMcp` 公共面与协议层测试），不加新测试、不改测试断言；文档无测试。

### 重构一：等待引擎拆出 `wait` 模块（票 32 缓办判断项 1）

`dbg-mcp/src/wait.rs` 新建（约 180 行），`lib.rs` 802 行减到约 660 行：pattern 编译（`compile_pattern`）、帧记忆（`frame_memory`）、原始增量读（`recv_raw`）、等待循环（`run_wait`）、等待结局翻 JSON（`wait_result`）、`POLL_SLICE`/`FRAME_ENTRY_PROMISE` 常量全部迁入；`clock`/`frames` 字段留在 `DebugPortMcp`（同 crate 根私有字段，wait.rs 直取，公共 API 零变化——测试的 `dbg_mcp::{DebugPortMcp, Clock, FakeClock}` 导入未动）。lib.rs 章程 //! 头同步改写指向 [`wait`] 模块。此后等待逻辑改动只落 wait.rs，工具面改动只落 lib.rs，Divergent Change 解除。

### 重构二：`GuiPageId` 新类型（票 32 缓办判断项 2）

**判断与披露（范围收紧，票面预留的口径）**：`GuiPageId`（`lib.rs`）为 `pub(crate)` 新类型，`parse()` 一处校验「MCP 只认 gui: 前缀」（原 `Self::page` 逻辑原样搬入后删除），13 个工具的接线改为 `GuiPageId::parse(&args.conn_id)?`，内部传递（run_wait/frame_memory/recv_raw 接线）用新类型。**MCP 参数结构保持 `String`，wire 形状不动**：参数结构带 serde/schemars 派生、直接决定 tools/list 的 JSON Schema，改新类型要么透明派生要么大面积动 schema——线上必须是普通字符串（对拍承诺），故按票 32 预留的「内部新类型、边界裸字符串」口径落地，schema 由 rmcp 生成的形状与重构前逐字节一致（tools/list 断言测试照旧通过）。

### 重构门：行为零变化的证据

两步各自独立提交（500ff9d 重构一、04708fd 重构二），每步 `cargo fmt --check` + `clippy -p dbg-mcp --all-targets -D warnings` + `cargo test -p dbg-mcp` 全绿且计数 **56**（与票 32 基线同数，一分未增一分未减）；最终 `cargo test --workspace` 431/0。测试文件零改动（`git diff` 可证）。

### 交付物

- `README.md`：重写（清单见上面勾选项）。功能表按新版：界面功能 + 13 个 MCP 工具，`save_receive` 不列。
- `docs/功能设计.md`：按新版实际行为写，行为差异 17 条逐条在列（第 10 节标题句照原文转录；附录 C 第 2/3/5 条行为修正对应第 10 节第 5/6/8 条，另起一段注明）。
- 旧仓库只读未动；其 README/功能设计文档仅作对拍起点。

### 关卡与留给维护者的

`CARGO_INCREMENTAL=0 just check` 全绿（2026-12-08，worktree 本地 target 2.2G，磁盘 24G 余量）：fmt、clippy `-D warnings`、cargo test 431、cargo deny（offline）ok、ui typecheck/lint/vitest 全绿、vite build、e2e 59 passed（系统 Edge 无头）。**不在本票、留维护者**：VS Code 注册补走（需 Copilot Chat 环境，票 32 已记做法）、真调试机上过方案第 6 节对齐清单。
