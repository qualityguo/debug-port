# 02: 最小前端 + 最小 MCP

**What to build:** 两样东西，谁先做都行。一是运行 `debug-port`（不带子命令）时，在 WSL 里经 interop 调起 Windows 的默认浏览器，打开一个页面，页面上是一个 xterm.js 终端，显示那条 SSH 连接的输出，能键入并看到回显；前端由 Rust 进程内置并在本机地址上提供，令牌放在自动打开的地址的 `#` 片段里。二是 `debug-port mcp` 作为 MCP 服务经 stdio 提供 `send`、`recv` 两个工具，经本地接口连到已运行的实例，名字和语义与旧版一致；M0 里没有自动拉起，实例要先手动起好。

**Blocked by:** 01 (工作区骨架 + 最小核心).

**Status:** resolved

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M0 的第 4、5 步。

- [x] 在 WSL 里运行 `debug-port`，Windows 的默认浏览器自动打开界面，地址的 `#` 片段里带着令牌，界面能连上本地接口。
- [x] 终端显示 SSH 输出，颜色和光标定位正确；键入的字符发到 SSH 连接，回显出现在终端里。
- [x] 前端内嵌在可执行文件里，不起单独的前端开发服务器也能用。
- [x] 本地接口的类型从 Rust 导出到 TypeScript，生成物入库；生成物过期时 `just check` 失败。
- [x] MCP 检查器列出 `send`、`recv` 两个工具（命令见方案第 8 节）。
- [x] 用检查器调用 `send`，键入的内容出现在终端页上；调用 `recv` 读到页面新到的数据，再读一次不重复。
- [x] 协议层测试（接缝 2）：内存里的 MCP 客户端能列出并调用两个工具，背后连一个真的核心。
- [x] 没有实例在运行时，调用工具得到带原因的错误。
- [x] `just check` 全绿。

## Notes

- 两个工具在 M0 里只做到能列能调，完整语义在 M5。自动拉起和看门狗也在 M5。
- 类型导出先用 ts-rs，specta 备选，定稿在 03。


## Comments

**2026-12-06 实现完成，待维护者自己过一遍验收。** 提交：`308032c`（核心方法、客户端、类型导出）→ `5f3b799`（界面、内嵌、MCP、入口）→ `5b26cf5`（code-review 修复）。

验收项怎么对的：

- **浏览器自动打开**：`debug-port`（不带子命令）在 WSL 里经 interop 调 `cmd.exe /c start`，实测 Windows 的 Chrome 打开了带令牌的地址（输出一行“已请浏览器打开”）。想换程序设 `BROWSER`；`cli.rs` 里用假浏览器脚本测过整条路。
- **终端显示、键入回显**：真 Chrome（无头）里验证过——假板子（`cargo run -p dbg-transport --features testutil --example fake_board -- --port 2222 --say-every 2`）吐的黄色报时行、提示符都正确渲染；经 CDP 往页面里打字 `lsversion` 回车，回显和“you typed it.”都出现在终端里。截图存在 e2e 的临时目录（未入库）。
- **前端内嵌**：`build.rs` 用 `include_bytes!` 嵌 `ui/dist`；没构建过界面也能编译，页面会提示先跑 `just ui-build`。`crates/dbg-app/tests/static_ui.rs` 3 条。
- **类型导出**：ts-rs 生成到 `ui/src/generated`（9 个文件入库），`cargo test -p dbg-core --test types` 逐字节比对，改了类型不重新生成就红；`just gen-types` 重新生成。注意 `Request.id`/`Response.id` 在 TS 那头是 `number`（JSON 里本来就是数）。
- **MCP 检查器**：`npx @modelcontextprotocol/inspector --cli target/debug/debug-port mcp --method tools/list` 列出 `send`、`recv`；`tools/call` 也通。注意检查器不把环境变量传给服务器子进程，`DEBUG_PORT_INSTANCE_DIR` 要经 `env(1)` 带进去（不带环境变量时走默认目录，效果一样）。
- **协议层测试（接缝 2）**：`crates/dbg-mcp/tests/tools.rs` 5 条，rmcp 内存客户端（`tokio::io::duplex`）连真的核心。
- **无实例时报错**：同一文件里，工具照常能列，调用回“调试助手没有在运行：…”。
- **`just check`**：全绿。Rust 54 条（core 30、transport 7+示例、app 29+3+5+2、mcp 5），前端 vitest 29 条。

端到端抓出来修掉的三个真 bug（都补了回归测试）：页面加载就调 `pages` 时 WebSocket 还在 CONNECTING，调用排队到握手完成；板子输出比 `pages` 回答先到时被丢弃，早到的流帧先攒着选定页面再倒给终端；页面 id `gui:0` 和帧页号差 1（方法参数从 0 编是旧版约定，帧头从 1 编，换算写在 `ui/src/protocol/pages.ts`）。

定下的事和留给后面的：

- `rmcp` 用 3.12.1。0.17 有两条安全公告（都不在 stdio 路径上），`cargo deny` 拦了，直接上最新大版本。选型结论正式定稿在 03。
- `recv` 的等是客户端做的：核心手头没有就马上回空，客户端 20ms 轮询到超时。行为和旧版一致，代价是多几条请求；M3 重排本地接口时可以改成核心侧等待。
- `send` 的 text 不做转义（旧版终端页也不做），工具说明写清楚了；转义是 M5 收发页的事。
- 令牌经查询串连 WebSocket（`/ws?token=`）：WebSocket 没法带 `#` 片段也没法加自定义头，回环 + 每次启动随机令牌下可接受；更讲究的做法是连接后第一条消息认证，**要不要改请维护者定，定了补进 ADR 0003**（01 的 Comments 里也记了这条）。
- 实例发现文件 M0 就做了（ticket 要求 MCP 连实例，绕不开），格式和 `DEBUG_PORT_INSTANCE_DIR` 是临时约定，M3 展开时定稿；并发抢占同一空槽时会报错不重试。
- `LocalClient::recv` 在连接断了时会 panic（unwrapErr 的“这个外壳已经断开”路径），MCP 服务把核心的拒绝转成工具错误，这条在 M3 顺带收拾。
- 前端终端固定 80×24，窗口大小同步是 M3 的“终端行列同步”。
- 检查器的 schema 有 7 个 portability 警告（`--strict` 可见），rmcp 生成的，不影响使用；M5 对工具入参再做一轮。

**2026-12-06 维护者验收通过，工单关闭。**
