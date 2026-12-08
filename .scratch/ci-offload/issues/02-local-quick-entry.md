# 02: 本机最小构建入口

**What to build:** 在 justfile 加一个本地日常入口（`just quick`）：只跑和当前改动相关的快检查——Rust 侧 fmt + clippy + test，前端侧 typecheck + lint + test；不跑 deny、ui-build、e2e。e2e 和 release 构建留给 CI。README 或 justfile 注释写清分工：日常 `just quick`，提交前等 CI 绿。

**Blocked by:** None (与 01 并行可做).

**Status:** resolved

**Spec:** `.scratch/ci-offload/spec.md`

- [x] `just quick` 存在：Rust 三件套 + 前端三件套，全部快路径。（本机实跑全绿，约 1.5 分钟，大头是 cargo test 编译）
- [x] 不触发 ui-build、e2e、deny。
- [x] justfile 顶部或 `check` 配方注释说明：全量检查以 CI 为准。
- [x] `ui` 不构建时 `cargo build`/`cargo test` 依然通过（build.rs 的降级路径，现状已满足，补一条验证）。（tests/static_ui.rs 的 `without_a_built_ui_the_page_says_how_to_build_it` 已覆盖该降级路径）

## Notes

- `quick` 里的前端三件套依赖 `ui-deps`，沿用现有写法。
- 不删除 `just check`，它仍是 CI 和提交前最终确认的入口。
