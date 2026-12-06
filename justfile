# 一条命令跑完全部检查，提交前必须全绿。
check: fmt clippy test deny ui-typecheck ui-lint ui-test

fmt:
    cargo fmt --all --check

clippy:
    cargo clippy --workspace --all-targets -- -D warnings

test:
    cargo test --workspace

deny:
    cargo deny check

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
