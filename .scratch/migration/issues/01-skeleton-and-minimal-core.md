# 01: 工作区骨架 + 最小核心

**What to build:** 在开发机上从空仓库起步，一条 `just check` 在骨架上全绿，工具链版本固定在仓库里。然后 `debug-port serve` 能起来：核心开一条 SSH 连接和一条串口连接，收到的字节经本地接口用二进制帧推给外壳，帧头带页号和流偏移，外壳按顺序收到的字节和连接收到的一致，没有缺口。外壳发的字节经本地接口送回连接。本地接口从第一个监听起就带访问控制（ADR 0003）。SSH 的对端是进程内的 SSH 测试服务器，串口的对端是伪终端对，都不依赖系统里的 sshd，不需要 sudo。

**Blocked by:** None (can start immediately).

**Status:** resolved

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M0 的第 1、2、3、7 步。

- [x] 工具链版本写进 `rust-toolchain.toml` 和 `.nvmrc`，和本机实际安装的一致；`just` 和 `cargo-deny` 装好，全程没有用 sudo。
- [x] 工作区里有四个 crate（纯逻辑、传输、应用、MCP）和一个 TypeScript 前端工程；`cargo build`、`cargo test` 通过，前端工程能构建。
- [x] `just check` 一条命令跑完 rustfmt、`clippy -D warnings`、`cargo test`、`cargo deny`、TypeScript 类型检查（`strict` 加 `noUncheckedIndexedAccess`）、eslint、vitest，全绿。
- [x] `debug-port serve` 起来后，接口集成测试里进程内的 SSH 测试服务器吐出一段已知内容，WebSocket 客户端收到的字节和它完全一致，顺序不变。
- [x] 伪终端回环：串口连接写出的字节从伪终端对的另一端读到，另一端写入的字节出现在字节流里，收发都正确。
- [x] 二进制帧的帧头带页号和流偏移，客户端据此能发现缺口。
- [x] 外壳发的字节经本地接口到达 SSH 连接和串口连接，对端能收到。
- [x] 访问控制各有测试：只监听 127.0.0.1；不带令牌、令牌不对、来源不对的连接都被拒绝；带对令牌和来源的连接能用。
- [x] 令牌每次启动随机生成。

## Notes

- 先把骨架做到 `just check` 全绿并提交，再动核心。小步提交。
- M0 整体限 3 个工作会话，从这张开始算。
- M0 里字节流只做到“帧头带偏移、能发现缺口”；发现缺口后从核心补是 M3 的事。
- SSH 库先用 russh。它的主机密钥校验默认全部拒绝，要显式接受（方案第 10 节第 10 条）。不行就换 ssh2，结论记在 03。

## Comments

**2026-12-06 实现完成，待维护者自己过一遍验收。** 提交：`57ab67b`（骨架）→ `961b683`（dbg-core）→ `507e7d6`（dbg-transport）→ `2174964`（`just check` 不联网）→ `a93f284`、`31c6008`（dbg-app 本地接口、`debug-port serve`）→ `7fc3ff6`（README）→ `3b07019`（code-review 修复）。

验收项和对应的测试：

- 帧格式、握手规则：`crates/dbg-core/tests/`（wire 7、access 8、envelope 6）。
- 伪终端回环、SSH 回环：`crates/dbg-transport/tests/`（serial 3、ssh 4）。
- 接口集成（接缝 1）：`crates/dbg-app/tests/local_interface.rs` 17 条——SSH 和串口输出逐字节一致且偏移首尾相接、外壳的字到两种对端、三帧丢中间一帧缺口可见、后到的外壳从当前末尾开始、访问控制各一条、两个实例令牌不同、非 IPv4 回环地址拒绑、关实例后 SSH 和串口连接都断开。
- 真二进制：`crates/dbg-app/tests/cli.rs` 2 条，含“外壳还连着时 Ctrl+C 能退出”。
- `just check`：rustfmt、clippy、cargo test、cargo deny、类型检查、eslint、vitest、`ui-build`，全绿；Rust 共 47 条。vitest 目前零条测试（`ui/vite.config.ts` 里 `passWithNoTests: true`，02 落地第一条测试时删掉）。

定下的、后面几张要用的事：

- **帧格式**（小端）：流帧 `0x01 | 页号 u32 | 偏移 u64 | 负载`，核心发给外壳；写入帧 `0x02 | 页号 u32 | 负载`，外壳发给核心。JSON 信封沿用旧版 `ipc.py`。02 的 TypeScript 编解码照这个写，金标准向量在 `crates/dbg-core/tests/wire.rs`。
- **令牌怎么递**：WebSocket 的地址没有 `#` 片段，所以连接放在查询串里 `/ws?token=<令牌>`；给界面打开的地址仍是 `http://127.0.0.1:端口/#<令牌>`。这一条 ADR 0003 没写到，**需要维护者确认后补进 ADR**。另外握手不带 `Origin` 的也放行（MCP 服务不是浏览器），带了就必须和 `Host` 一致。
- **russh 0.66.1 可用**，主机指纹一律接受已显式写明是有意的。选型结论按 ticket 的要求记在 03。
- 页号按启动配置的顺序从 1 分。`ping` 回 `{"pong": true}`，没有旧版的 `gui: true`。
- `cargo deny check` 每次都要去 GitHub 抓漏洞库，这边网络不稳，所以 `just check` 用 `--offline`，另给一条 `just deny-update`。有 11 处重复版本告警（warn 级，不拦）。
- 串口打开时不独占（serialport 4 默认独占，旧版 pyserial 不独占），M2 定要不要改。没开 `libudev` 特性（本机没装 `libudev-dev`，要 sudo），M3 的“枚举串口”要先定走哪条路。
- SSH 密码 M0 先从环境变量 `DEBUG_PORT_SSH_PASSWORD` 读，M3 接设置。
- 关实例是直接掐断任务，串口和套接字随任务一起关掉；M0 够用，M5 做看门狗时再看要不要更体面的收尾。

留给后面的：补缺口（M3）、外壳读游标（M3）、外壳慢时核心侧的队列没有背压（每个外壳一条无界通道）、`--ssh` 不认 IPv6 字面量。

本机环境上做的事（都没用 sudo，没动全局配置）：装了工具链 1.100.1、`just` 1.59.0、`cargo-deny` 0.22.3；下载走了 rsproxy.cn 镜像，`Cargo.lock` 的 275 个校验和逐个和 crates.io 官方索引核对过一致；漏洞库抓了一份在本地。

**2026-12-06 维护者验收通过，工单关闭。**
