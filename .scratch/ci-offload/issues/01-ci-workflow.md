# 01: GitHub Actions 工作流跑全量检查 + release 构建

**What to build:** 新增 `.github/workflows/ci.yml`：push 到 main 和所有 PR 触发，一个 job 里跑 `just check` 全链，再跑 `cargo build --release`，二进制作为 artifact 上传。安装与仓库一致的工具链（rust 1.100.1、node 26.14.0、just、cargo-deny），并配 cargo 与 npm 缓存。e2e 需要系统 Edge，runner 上装好。第二次运行靠缓存明显提速。

**Blocked by:** None (can start immediately).

**Status:** ready-for-human（本地工作已完成；剩最后一项 CI 实跑验证需要推分支开 PR）

**Spec:** `.scratch/ci-offload/spec.md`

- [x] `.github/workflows/ci.yml` 存在，push/PR 触发。
- [x] 工具链版本来自 `rust-toolchain.toml`（1.100.1）和 `.nvmrc`（26.14.0），用对应 setup action 读取，不硬编码两遍。（Rust 侧靠 runner 的 rustup 自动读 rust-toolchain.toml，`rustup show active-toolchain` 验证；Node 用 setup-node 的 `node-version-file: .nvmrc`）
- [x] 装 `just` 和 `cargo-deny`。（taiki-e/install-action，预编译二进制）
- [x] e2e 能跑：安装 Microsoft Edge（Playwright 用它当系统浏览器）。（`npx playwright install msedge`；playwright.config.ts 确认 channel 是 msedge）
- [ ] `just check` 全链在 CI 上通过。（待推分支开 PR 验证）
- [x] `cargo build --release` 的 `debug-port` 二进制上传为 artifact。（连同 release 版 fake_board）
- [x] 缓存：cargo（registry + target，按 Cargo.lock）、npm（按 package-lock.json）。（Swatinem/rust-cache + setup-node 的 npm cache）

## Notes

- 本机无法验证 Actions 全链，验证方式：推一条分支开 PR，看 run 结果。
- `cargo deny --offline` 在 CI 上要先 `cargo deny fetch all`（或 `just deny-update`）把库拉下来。
