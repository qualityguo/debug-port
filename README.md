# debug-port

调试助手：人和 AI 共用同一份界面去调试 **调试机**（远程 Linux 设备）的工具。一个不需要显示器就能运行的 Rust **核心**，加浏览器界面和 MCP 服务两种 **外壳**；人和 AI 经同一个 **本地接口** 操作同一份内容，AI 的每一步操作都发生在人正看的 **页面** 上（**人机共享屏幕**）。

- 迁移做什么、怎么验收：`docs/迁移方案.md` 和 `.scratch/migration/spec.md`
- 系统的行为与设计：`docs/功能设计.md`（与旧版有意的行为差异也列在那里）
- 决策的来龙去脉：`docs/adr/`
- 用语：`GLOSSARY.md`（开发机 / 调试机、页面、游标等）
- 调试机上要备什么：`docs/调试机准备.md`

## 安装

公开仓库，CI 在 main 每次收口后自动把主二进制滚动发布到 GitHub Releases（免认证直链，永久可下）：

```sh
curl -fsSL https://raw.githubusercontent.com/qualityguo/debug-port/main/scripts/install.sh | bash
```

装到 `~/.local/bin/debug-port`。手动下载等价于：

```sh
curl -fsLO https://github.com/qualityguo/debug-port/releases/latest/download/debug-port-linux-amd64.tar.gz
tar -xzf debug-port-linux-amd64.tar.gz && install -m 0755 debug-port ~/.local/bin/
```

本机开发：`just artifact` 同源下载并装用户态 bin；`just artifact-main` 取 main 上未发布的更新构建（需 gh 登录）。

## 功能

### 界面（浏览器外壳）

- **标签壳**：收发、终端两种 **页面种类** 都可开多个实例（每个标签一套独立连接与状态）；加号新建、可关闭、可拖动排序；关闭已连接的标签先弹确认，MCP 远程关闭不弹；重启恢复上次的标签、标题和当前选中项；首次启动默认开收发页和终端页两个标签；状态栏临时提示。
- **收发页**：串口 / TCP Client / TCP Server / UDP 四种 **连接** 与完整串口参数，端口自动扫描（数量变化时提示）；接收六项（ASCII/HEX、自动换行、日志模式、记录、暂停显示、锁定），发送六项（ASCII/HEX、解析转义、文件数据源、自动回车、自动校验、循环发送）；收发区字符集独立可切（GBK/UTF8，增量解码不怕分片截断）；记录文件分数据文件和日志文件；TCP Client 远程主机+端口、TCP Server 本机地址+端口与客户端栏、UDP 本机地址+端口（bind）与远程主机栏（发送目标）；RX/TX 计数与清零；端口、远程主机历史、分隔条位置等记忆。
- **终端页**：串口和 SSH 双模式；xterm.js 完整 ANSI 仿真；逐键发送（Tab/Shift+Tab 不被焦点导航吞掉，Ctrl+V 粘贴换行统一转回车，Ctrl+Shift+C 复制）；行列随窗口大小变化并同步给远端 pty；记录时洗掉控制序列只留可读文本；SSH 记住主机/端口/用户，密码不落盘；重连同目标保留画面，换目标才清屏。
- **本地文件由核心选择和读写**：界面里是自带的文件选择对话框，路径存在核心里，「记录」和「文件数据源」共用（ADR 0005）。
- **外观**：浅色 Tabby 风格，跟随系统深浅色；`board_info.json` 的查找与解析约定不变。

### MCP 服务（AI 外壳，13 个工具）

| 工具 | 用途 |
|---|---|
| `transport_list` | 枚举界面页面（gui: 前缀 id）、可用串口设备和 board_info.json 里记录的调试机 |
| `transport_open` | 打开/切换界面页面的连接（等同按「打开连接」按钮），`kind` 仅支持 `'gui'` |
| `transport_close` | 断开页面连接（页面保留） |
| `transport_status` | 页面状态：种类、连接类型、连接状态、目标设备、字符集 |
| `send` | 发文本或 HEX（`hex='03'` 即 Ctrl+C），界面上看得见 |
| `recv` | 读页面新到的数据（游标语义：只返回上次没读过的） |
| `wait_for` | 等输出里出现 pattern（OSC 3008 集成时命令帧边界是权威结束） |
| `send_and_wait` | 发一条命令并等它执行完（最常用） |
| `screen` | 页面当前屏幕（终端页仿真内容，收发页接收日志尾部） |
| `log_export` | 导出页面日志留档，作为调试证据 |
| `gui_new_page` | 新建页面（等同人点加号选种类） |
| `gui_close_page` | 删除页面（等同人点 ×；其余页面 gui: 序号前移） |
| `gui_restart` | 重启调试助手 GUI（自动重拉放弃后的手动兜底） |

游标跟 **读者** 走：多个 AI 客户端同读一个页面各有一份游标，历史绝不重复匹配。自动拉起、看门狗（连败 3 次才放弃）、僵尸进程回收都在服务里；无显示环境时核心照常运行，MCP 可用。

## 目录结构

```
debug-port/
├── src/main.rs               # 程序入口：一个可执行文件，三个入口（界面/serve/mcp）
├── crates/
│   ├── dbg-core/             # 纯逻辑核心：wire 协议、hex、charset 增量解码、scrub
│   │                         #   清洗状态机、osc（OSC 3008 帧与等待状态机）、
│   │                         #   board_info、settings、tap（游标）、log_prefix
│   ├── dbg-transport/        # 连接层：serial / ssh / net（TCP、UDP），含回环测试
│   ├── dbg-app/              # 实例：core（页面会话）、local_interface（本地接口）、
│   │                         #   client、discovery（发现文件）、record（记录文件）、
│   │                         #   send_receive、page、settings、ui、theme
│   └── dbg-mcp/              # MCP 服务：13 个工具、wait（等待引擎）、
│                             #   autostart（自动拉起/锁/看门狗）、clock（等待时钟）
└── ui/                       # 浏览器界面：shell（标签壳/终端页/收发页/主题）、
                              #   protocol（本地接口客户端）、generated（ts-rs 生成）
```

旧仓库（`/home/ghq/qt/debug-assistant`，已冻结）里 README 漏列的几个文件，在新工程里的去向：`ipc.py`（本地控制服务）的职责由 `dbg-app` 的 `local_interface` + `discovery` + `client` 承担；`theme.py` 由 `dbg-app` 的 `theme` 加 `ui/src/shell` 的 theme/themeCss 承担；`framer.py`、`protocol_def.py`、`protocol_page.py` 属于协议解析与指令页，在迁移范围之外，没有对应物（方案第 2 节）。

## 快速上手

```sh
just ui-build    # 先构建前端到 ui/dist（产物嵌进可执行文件）
cargo build      # 产出 target/debug/debug-port

cargo run --                                              # 起服务并打开浏览器
cargo run -- serve                                        # 只起服务，不开浏览器
cargo run -- serve --serial /dev/ttyUSB0:115200           # 启动时开一个串口页
DEBUG_PORT_SSH_PASSWORD=密码 cargo run -- serve --ssh root@192.168.1.50:22   # 开一个 SSH 页
cargo run -- mcp                                          # MCP 服务（stdio），连已运行的实例
```

- 起服务后标准输出有一行 `本地接口：http://127.0.0.1:端口/#令牌`，界面就是这一页（构建产物嵌在可执行文件里）。
- 只监听 IPv4 回环地址；每个连接都带令牌（WebSocket 连接放在查询串里：`/ws?token=令牌`），不带、不对、来源不是本工具的都被拒（ADR 0003）。
- 没有实例时 MCP 工具会说明原因，并尝试后台自动拉起（无显示环境如 SSH 远程、或开关 `DBGMCP_AUTOSTART_GUI` 关着时会跳过，详情见 gui-autostart.log）。
- 自动拉起的实例没开浏览器：跑 `scripts/debug-open` 从发现文件读地址、打印网址，拿去浏览器开即可；`transport_list` 的回答里也带 `gui_url`，直接问 AI 要网址即可。
- SSH 的主机指纹一律接受：调试机每重烧一次指纹就变，这是有意的（方案第 10 节第 10 条）。
- 关掉浏览器标签页后核心继续运行；没有任何外壳连着满 10 分钟（可配，0 表示不退出），实例自己退出。显式退出另有界面上的「退出」和前台运行的 Ctrl+C。
- 手工验证可以起个假调试机（不依赖 sshd，也不用 sudo）：

  ```sh
  cargo run -p dbg-transport --features testutil --example fake_board -- --port 2222 --say-every 2
  DEBUG_PORT_SSH_PASSWORD=secret cargo run -- serve --ssh root@127.0.0.1:2222
  ```

### 注册 MCP 客户端（OpenCode）

`~/.config/opencode/opencode.json`：

```jsonc
{
  "mcp": {
    "debug-port": {
      "type": "local",
      "command": ["/绝对路径/target/debug/debug-port", "mcp"]
    }
  }
}
```

## 使用环境

工具跑在 **开发机** 上（写代码、编译、跑测试都在它上面，调试机的串口线如插也接在它上面）；被调试的设备是 **调试机**（远程 Linux 设备，经 SSH 或串口与开发机相连）。开发机和调试机之间同步的是**被调试的项目**（`git pull` 或 `rsync`），不是 debug-port 工具本身——工具只装在开发机上。调试机上要备什么、两种同步方式的分工、OSC 3008 shell 集成的装法，见 **`docs/调试机准备.md`**。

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

### 检查

```sh
just deny-update  # 抓一次 RustSec 漏洞库（在 GitHub 上）。新机器上跑一次，之后隔一阵跑一次
just check        # rustfmt、clippy、cargo test、cargo deny、前端类型检查、eslint、vitest、ui-build、e2e
```

`just check` 不联网：漏洞库用 `just deny-update` 抓下来的那份，超过 90 天会报过期。其他常用命令：`just gen-types`（改了本地接口类型后重新生成 `ui/src/generated`）、`just measure`（关卡量测，release 口径）、`just e2e`（Playwright 对 serve 模式跑清单驱动的场景，依赖系统 Edge/Chromium）。

国内网络下 crates.io 和 static.rust-lang.org 可能很慢，可以给 rustup 和 cargo 配镜像（例如 rsproxy.cn）。镜像属于本机环境，不写进仓库。
