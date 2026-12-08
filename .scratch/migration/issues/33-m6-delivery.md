# 33: M6 交付：README / 功能设计文档 / 构建说明 + 评审缓办重构

**What to build:** 两块。其一，M6 交付物：重写 README（功能表不列 `save_receive`——第 10 节第 9 条；目录结构补齐 `ipc.py`/`framer.py`/`protocol_def.py`/`protocol_page.py`/`theme.py` 的对应新结构；使用环境按开发机/调试机写，指向 `docs/调试机准备.md`）；功能设计文档重写进本仓库（旧仓库那份自称「可据此一比一复刻」的作废，按新版实际行为写，含 13+ 处有意的行为差异）；开发机从源码构建并跑通 `just check` 的说明（工具链版本在 `rust-toolchain.toml`/`.nvmrc`，README 或 docs 一节）。其二，票 32 评审缓办的两项判断级重构：`dbg-mcp/src/lib.rs` 的等待引擎/帧记忆拆成独立模块（Divergent Change）；页号裸 `String` 收成 `GuiPageId` 新类型（Primitive Obsession）——重构不改行为，现有测试全绿即验收。

**Blocked by:** None（M5 已收口并入 main）。

**Status:** claimed

**Spec:** `.scratch/migration/spec.md`；方案第 5 节 M6 原文、第 10 节行为差异清单、附录 C 第 6/11 条；票 32 Comments 的两条缓办记录。旧仓库 `/home/ghq/qt/debug-assistant`（READ-ONLY）的 README 与功能设计文档是对拍起点。

- [ ] README 重写：功能表、目录结构、快速上手、使用环境（开发机/调试机）、构建说明
- [ ] 功能设计文档落本仓库，行为以新版实际为准，逐条列有意差异
- [ ] 两项重构落地，行为零变化，`just check` 全绿
- [ ] `just check` 全绿

## Notes

- M6 关卡：README 和功能设计文档写完；开发机上从源码构建成功，`just check` 全绿。
- 留给维护者的（不在本票）：VS Code 注册补走（需 Copilot Chat 环境）、真板子上过第 6 节对齐清单。
