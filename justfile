# 本机守卫：全量检查太重（release 构建 + e2e），弱机跑一次十几分钟还会拖死交互，
# 按 ci-offload spec 的分工只给 CI 跑。CI 环境自带 CI=true 放行；
# 本机确要跑就 JUST_CHECK_OVERRIDE=1 显式逃逸。约定见 .scratch/ci-offload/spec.md。
[private]
check-guard:
    #!/usr/bin/env bash
    if [ -z "${CI:-}" ] && [ -z "${JUST_CHECK_OVERRIDE:-}" ]; then
        echo "本机不跑 just check：全量检查交给 CI（.github/workflows/ci.yml）。日常请用 just quick。"
        echo "确要本机全量：JUST_CHECK_OVERRIDE=1 just check"
        exit 1
    fi

# 一条命令跑完全部检查：CI 上跑（.github/workflows/ci.yml），本机只在提交前做最终确认。
check: check-guard fmt clippy test deny ui-typecheck ui-lint ui-test ui-build e2e

# 本机日常入口：只跑快检查（Rust 三件套 + 前端三件套），不跑 deny、ui-build、e2e。
# release 构建、e2e 和依赖审计交给 CI。分工见 .scratch/ci-offload/spec.md。
quick: fmt clippy test ui-typecheck ui-lint ui-test

fmt:
    cargo fmt --all --check

clippy:
    cargo clippy --workspace --all-targets -- -D warnings

test:
    cargo test --workspace

# 依赖的漏洞、许可、来源。用本地已有的漏洞库，不联网，检查才是确定的。
# 漏洞库超过 90 天这里会报过期，那就跑一次 `just deny-update`。
deny:
    cargo deny --offline check

# 更新漏洞库。库在 GitHub 上，连不上会失败，重试即可。
deny-update:
    cargo deny fetch all

# 前端依赖：锁文件比 node_modules 新，或者还没装过，才装一次。
ui-deps:
    @if [ ui/package-lock.json -nt ui/node_modules ] || [ ! -d ui/node_modules ]; then cd ui && npm ci; fi

ui-typecheck: ui-deps
    cd ui && npm run typecheck

ui-lint: ui-deps
    cd ui && npm run lint

ui-test: ui-deps
    cd ui && npm run test

ui-build: ui-deps
    cd ui && npm run build

# Playwright 对 serve 模式跑清单驱动的场景（票 18 立的地基，spec 接缝 3）。
# 依赖次序有讲究：先 ui-build 出产物、再 cargo build 把产物嵌进可执行文件
# （build.rs 盯着 ui/dist），最后驱动系统 Edge 起真 serve 实例。
e2e: ui-deps ui-build build build-fake-board
    cd ui && npx playwright test

# M0 关卡的量测：生成 20 MB 数据、起假板子和核心、经无头 Edge 真实键入，
# 量缺口、吞吐和回显延迟。口径自第 10 节第 16 条（2026-12-07 追认）用 release 构建。
measure: build-release build-release-fake-board
    node scripts/measure.mjs

build:
    cargo build

build-release:
    cargo build --release

build-release-fake-board:
    cargo build --release -p dbg-transport --features testutil --example fake_board

# 从 GitHub Releases 直链下载最新构建（公开仓库免认证，任意机器可用；
# CI 在 main 每次收口后自动滚动发布 latest）：主二进制装真实文件到
# ~/.local/bin（PATH 内，MCP 从那里取），项目 bin/ 留一份镜像。
# 要比 release 更新的 main 未发布构建：just artifact-main（需 gh 登录）。
artifact:
    #!/usr/bin/env bash
    set -euo pipefail
    url="https://github.com/qualityguo/debug-port/releases/latest/download/debug-port-linux-amd64.tar.gz"
    echo "下载 $url …"
    rm -rf bin/debug-port target/artifact-download
    mkdir -p bin target/artifact-download
    curl -fsSL -o target/artifact-download/pkg.tar.gz "$url"
    tar -xzf target/artifact-download/pkg.tar.gz -C target/artifact-download
    install -m 0755 target/artifact-download/debug-port "$HOME/.local/bin/debug-port"
    cp target/artifact-download/debug-port bin/debug-port
    chmod +x bin/debug-port
    rm -rf target/artifact-download
    echo "产物就位："
    echo "  bin/debug-port"
    echo "  $HOME/.local/bin/debug-port（用户态，真实文件）"

# main 最新成功 CI run 的未发布构建（release 之前的新提交）。需要 gh CLI 已登录。
artifact-main:
    #!/usr/bin/env bash
    set -euo pipefail
    run_id=$(gh run list --workflow=ci --branch=main --status=success --limit 1 --json databaseId --jq '.[0].databaseId')
    echo "下载 run $run_id 的 debug-port artifact…"
    rm -rf bin/debug-port target/artifact-download
    mkdir -p bin target/artifact-download
    gh run download "$run_id" -n debug-port -D target/artifact-download
    find target/artifact-download -type f -exec chmod +x {} \;
    install -m 0755 target/artifact-download/debug-port "$HOME/.local/bin/debug-port"
    cp -a target/artifact-download/. bin/
    rm -rf target/artifact-download
    echo "产物就位："
    find bin -type f | sed 's/^/  /'
    echo "  $HOME/.local/bin/debug-port（用户态，真实文件）"

build-fake-board:
    cargo build -p dbg-transport --features testutil --example fake_board

# M0 关卡的 vt100/xterm.js 屏幕比对：同一条 ANSI 流喂两边，比对屏幕内容和颜色。
screen-compare: build-vt100-screen
    node scripts/screen_compare.mjs

build-vt100-screen:
    cargo build -p dbg-app --features testutil --example vt100_screen

# 本地接口的类型改了之后跑这个，生成物写进 ui/src/generated。
gen-types:
    DBG_UPDATE_TYPES=1 cargo test -p dbg-core --test types
