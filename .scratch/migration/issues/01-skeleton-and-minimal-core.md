# 01: 工作区骨架 + 最小核心

**What to build:** 在开发机上从空仓库起步，一条 `just check` 在骨架上全绿，工具链版本固定在仓库里。然后 `debug-port serve` 能起来：核心开一条 SSH 连接和一条串口连接，收到的字节经本地接口用二进制帧推给外壳，帧头带页号和流偏移，外壳按顺序收到的字节和连接收到的一致，没有缺口。外壳发的字节经本地接口送回连接。本地接口从第一个监听起就带访问控制（ADR 0003）。SSH 的对端是进程内的 SSH 测试服务器，串口的对端是伪终端对，都不依赖系统里的 sshd，不需要 sudo。

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M0 的第 1、2、3、7 步。

- [ ] 工具链版本写进 `rust-toolchain.toml` 和 `.nvmrc`，和本机实际安装的一致；`just` 和 `cargo-deny` 装好，全程没有用 sudo。
- [ ] 工作区里有四个 crate（纯逻辑、传输、应用、MCP）和一个 TypeScript 前端工程；`cargo build`、`cargo test` 通过，前端工程能构建。
- [ ] `just check` 一条命令跑完 rustfmt、`clippy -D warnings`、`cargo test`、`cargo deny`、TypeScript 类型检查（`strict` 加 `noUncheckedIndexedAccess`）、eslint、vitest，全绿。
- [ ] `debug-port serve` 起来后，接口集成测试里进程内的 SSH 测试服务器吐出一段已知内容，WebSocket 客户端收到的字节和它完全一致，顺序不变。
- [ ] 伪终端回环：串口连接写出的字节从伪终端对的另一端读到，另一端写入的字节出现在字节流里，收发都正确。
- [ ] 二进制帧的帧头带页号和流偏移，客户端据此能发现缺口。
- [ ] 外壳发的字节经本地接口到达 SSH 连接和串口连接，对端能收到。
- [ ] 访问控制各有测试：只监听 127.0.0.1；不带令牌、令牌不对、来源不对的连接都被拒绝；带对令牌和来源的连接能用。
- [ ] 令牌每次启动随机生成。

## Notes

- 先把骨架做到 `just check` 全绿并提交，再动核心。小步提交。
- M0 整体限 3 个工作会话，从这张开始算。
- M0 里字节流只做到“帧头带偏移、能发现缺口”；发现缺口后从核心补是 M3 的事。
- SSH 库先用 russh。它的主机密钥校验默认全部拒绝，要显式接受（方案第 10 节第 10 条）。不行就换 ssh2，结论记在 03。
