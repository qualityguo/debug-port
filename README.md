# debug-port

调试助手的新工程：Rust 核心，加浏览器界面和 MCP 服务两种外壳。人和 AI 经同一个本地接口操作同一份内容。

- 迁移做什么、怎么验收：`docs/迁移方案.md` 和 `.scratch/migration/spec.md`
- 决策的来龙去脉：`docs/adr/`
- 用语：`GLOSSARY.md`

当前进度：M0 限时原型。

## 从源码构建

需要三样东西，都不需要 sudo。

### Rust 工具链

版本钉在 `rust-toolchain.toml`（1.100.1，含 rustfmt 和 clippy）。装好 [rustup](https://rustup.rs) 之后，在本仓库里第一次运行 `cargo` 会自动装上对应版本。

### `just` 和 `cargo-deny`

```sh
cargo install just --version 1.59.0 --locked
cargo install cargo-deny --version 0.22.3 --locked
```

### Node

版本钉在 `.nvmrc`（v26.14.0），用 nvm 之类按文件装即可，npm 随附。

## 检查与构建

```sh
just deny-update  # 抓一次 RustSec 漏洞库（在 GitHub 上）。新机器上跑一次，之后隔一阵跑一次
just check        # rustfmt、clippy、cargo test、cargo deny、前端类型检查、eslint、vitest、ui-build
just ui-build     # 只构建前端到 ui/dist（改了界面后要重新 cargo build，产物是嵌在可执行文件里的）
just gen-types    # 改了本地接口的类型后，重新生成 ui/src/generated
cargo build       # 产出 target/debug/debug-port（界面没构建也能编译，只是页面提示先跑 just ui-build）
```

`just check` 不联网：漏洞库用 `just deny-update` 抓下来的那份，超过 90 天会报过期。

## 运行

```sh
cargo run --                                              # 起服务并打开浏览器
cargo run -- serve                                        # 只起服务，不开浏览器
cargo run -- serve --serial /dev/ttyUSB0:115200           # 启动时开一个串口页
DEBUG_PORT_SSH_PASSWORD=板子密码 cargo run -- serve --ssh root@192.168.1.50:22   # 开一个 SSH 页
cargo run -- mcp                                          # MCP 服务（stdio），连已运行的实例
```

`debug-port`（不带子命令）起来后经 interop 调起 Windows 的默认浏览器（WSL 里），想换程序就设 `BROWSER`。标准输出有一行 `本地接口：http://127.0.0.1:端口/#令牌`，界面就是这一页：浏览器里的终端显示页面输出，可以键入。`debug-port mcp` 提供 `send`、`recv` 两个工具，实例先要起好（自动拉起是 M5 的事）；实例的地址和令牌记在 `$XDG_RUNTIME_DIR/debug-port/` 下的发现文件里，仅本人可读。

- 只监听 IPv4 回环地址；每个连接都带令牌（WebSocket 连接放在查询串里：`/ws?token=令牌`），不带、不对、来源不是本工具的都被拒。
- SSH 的主机指纹一律接受：板子每重烧一次指纹就变，这是有意的。
- Ctrl+C 退出，各页面的连接随之收尾。

界面就是本地接口自己提供的那一页（构建产物嵌在可执行文件里）。手工验证可以起个假板子（不依赖 sshd，也不用 sudo）：

```sh
cargo run -p dbg-transport --features testutil --example fake_board -- --port 2222 --say-every 2
DEBUG_PORT_SSH_PASSWORD=secret cargo run -- --ssh root@127.0.0.1:2222
```

`--flood-mb N` 让假板子连上后一次吐 N 兆字节，量吞吐用。协议见 `crates/dbg-core/src/wire`；给界面用的类型由 `just gen-types` 生成到 `ui/src/generated`。

国内网络下 crates.io 和 static.rust-lang.org 可能很慢，可以给 rustup 和 cargo 配镜像（例如 rsproxy.cn）。镜像属于本机环境，不写进仓库。
