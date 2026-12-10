# CI 分工：耗时检查上云，本机只留最小构建

**Status:** resolved（2026-12-10 收口：CI 分工已落地实跑，票 01 已清账）

本 spec 只写结论。

## Problem Statement

`just check` 把全部检查（rustfmt、clippy、cargo test、cargo deny、前端三件套、ui-build、Playwright e2e）串成一条链，e2e 还要先出前端产物和两个 Rust 构建。本机每改一小步就跑全链，等一次要几分钟到十几分钟，大部分时间花在和本次改动无关的构建上。

## Solution

按"机器该干的给 CI，人该等的留本地"分工：

- **CI（GitHub Actions）跑全量。** `just check` 全绿 + `cargo build --release` 产出发布二进制，作为提交的最终裁决。依赖和构建缓存到位，让 CI 自己也别白等。
- **本机只跑最小版本。** 本机开发时只跑跟改动相关的快检查（fmt、clippy、test 或前端三件套），build 不嵌界面也能编译（build.rs 已支持），e2e 和 release 构建一律交给 CI。提交前的裁决是"CI 绿了"，不是"我本机跑过全链"。

## Acceptance

1. 仓库有 GitHub Actions 工作流：push 和 PR 触发，跑 `just check` 全链 + release 构建，产物（二进制）可从 run 下载。
2. 工作流有依赖缓存（cargo registry/target、npm），第二次跑明显快于第一次。
3. `just check` 保留不动，但文档说明它主要给 CI 和提交前最终确认用；新增本地快速入口（如 `just quick`），本机日常开发用它。
4. 本机不装 Playwright 的浏览器、不跑 e2e，也能完成日常开发闭环（编译、单测、lint）。

## Non-goals

- 不做发布自动化（tag 打包、release 页上传），那是另一件事。
- 不改动任何检查的内容，只改"在哪跑、什么时候跑"。
