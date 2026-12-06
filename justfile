# 一条命令跑完全部检查，提交前必须全绿。
check: fmt clippy test deny ui-typecheck ui-lint ui-test ui-build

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

# 本地接口的类型改了之后跑这个，生成物写进 ui/src/generated。
gen-types:
    DBG_UPDATE_TYPES=1 cargo test -p dbg-core --test types
