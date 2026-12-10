# 16: 设置落盘、枚举接口与实例生命周期

**What to build:** 设置从模型变成文件：读写设置接口落盘（07 只建了模型，说好文件读写落 M3）。串口枚举、本机地址枚举两个接口方法。空闲退出：没有任何外壳连着满 10 分钟实例自己退出，收尾和旧版关窗一样。显式退出方法（M4 的「退出」入口调它）。实例发现文件从 M0 原型转正，MCP 按槽位顺序找到活着的那一个。

**Blocked by:** 11 (页面会话骨架).

**Status:** resolved（2026-12-08 清账：随 M6 验收批次一并收口，实现早已落地，仅补记状态）

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M3 一节；实例生命周期与访问控制是 spec 的 Implementation Decisions（ADR 0003 的令牌与来源校验 M0 已落，这里只回归）。测试走接缝 1。

- [x] 设置落盘：JSON 文件、从默认值开始、未知字段不报错；读写接口方法（读全量、写回）；文件路径按平台惯例定稿并写进方案；测试一律注入临时目录（附录 C 第 7 条）
- [x] 环境变量约定核对：四个旧名（`DBGMCP_AUTOSTART_GUI`、`DBGMCP_GUI_CMD`、`DBGMCP_LOG_DIR`、`DEBUG_ASSISTANT_THEME`）的读取时机各归各的里程碑——autostart 两个在 M5、主题在 M4；这张票只保证设置模型里键就位，核对结论写进 Comments，不提前实现
- [x] 串口枚举接口方法：设备名加描述（10 的枚举接上）；本机地址枚举接口方法（TCP Server 选监听地址用）
- [x] 空闲退出：没有任何外壳连着满 10 分钟实例自己退出；时长可配（设置里新键，默认 10 分钟，0 表示不退出）；退出前收尾——连接关闭、记录文件写完整，和旧版关窗一样
- [x] 空闲退出三种情况各有测试：到时退出、有外壳连着不退出、退出前收尾（补测项）
- [x] 显式退出接口方法：语义同空闲退出的收尾，退出后发现文件删掉；Ctrl+C 路径已有，回归确认收尾一致
- [x] 实例发现文件定稿：M0 原型（槽位 `instance.json` 加 `-2` 到 `-8`、0700 目录、0600 文件、过期接管）逐项核对转正，结论写进方案；`DEBUG_ASSISTANT_GUI_SOCK` 由它取代，约定写进方案
- [x] 两个实例并存：MCP 按槽位顺序找到活着的那一个（关掉主槽位实例后连到下一个，旧断言「关掉主路径实例后 MCP 仍可连」「自动落到存活实例」）
- [x] 接口集成测试与发现文件测试：以上每条至少一条测试
- [x] `just check` 全绿

## Notes

- 空闲退出是新行为（行为变化第 12 条），旧版没有对应物，测试按补测项写，没有旧断言可对。
- 空闲时长的计时从最后一个外壳断开算起；「外壳」包括 MCP 服务的连接，MCP 长连着就不退。
- 空闲退出是纯时长行为，不引入假时钟接缝（spec Testing Decisions）：时长可配，测试把时长设到极短实测。

## Comments

**2026-12-07 收尾完成（接手未完成的工作树）。** Status 保持 `ready-for-agent`，等 code-review。`just check` 全绿：fmt、clippy `-D warnings`、全 workspace 测试、`cargo deny --offline`、前端 typecheck/lint/test/build。

### 落点

- **设置落盘**（`crates/dbg-app/src/settings.rs`）——`default_path()` 按平台惯例：`$XDG_CONFIG_HOME/debug-port/settings.json`，没有就 `~/.config/debug-port/settings.json`（两处都没有则返回 `None`，设置只留内存并告警）。`load()` 文件不在/读不了/解不开都从默认值开始；`store()` 写缩进 JSON、末尾换行、自动建父目录。路径写进方案第 5 节 M3。
- **读写设置接口**（`crates/dbg-core/src/wire/methods.rs`、`dbg-app/src/core.rs`）——`get_settings` 回答全量；`set_settings` 全量写回并落盘，回答落盘后的全量设置；参数不对报错、不重置。设置模型 `Settings`/`Tabs`/`Net`/`Input`/`Window`/`Protocol` 加 `TS` 导出，生成物进 `ui/src/generated` 与 `crates/dbg-core/bindings`。
- **串口枚举**（`dbg-app/src/core.rs` 的 `list_serial_ports`）——接票 10 的 `dbg_transport::serial::available_ports()`，`SerialPortInfo { port, description }`，无串口返回空列表不报错。
- **本机地址枚举**（`crates/dbg-app/src/addresses.rs`）——`list_addresses` 用 `getifaddrs` 数 IPv4，去重、回环地址排最后，枚举不了兜底 `127.0.0.1`（旧版 `net.local_addresses`；选型按附录 D，用的既有 `libc` 依赖）。
- **空闲退出**（`dbg-app/src/core.rs`）——`idle_exit_seconds`（默认 600，0 = 不退出）落成 `idle_timeout`；实例开张即挂计时，`ShellJoined` 摘掉，`ShellLeft` 到最后一个外壳断开时重新挂上（MCP 长连接也算外壳）。`timeout_at` 到点且没有外壳就退出；到点同时挤进来的消息先办，下轮再看。退出走 `Core` 正常析构，页面连接随之关闭。
- **显式退出**（`quit` 方法）——回答 `{ "quitting": true }` 后核心收尾退出；停接口、删发现文件由监督任务做。
- **统一的收尾路**（`dbg-app/src/local_interface.rs`）——`RunningCore` 把核心任务交给监督任务（`hand_over_task`，自己留 `AbortHandle`），核心因空闲退出、`quit` 或被 abort 结束时，监督任务停接口、删发现文件、通知 `Instance::wait_exit`；Ctrl+C 的 `shutdown` 先 abort 核心再等同一条收尾。`Drop` 仍兜底 abort。
- **实例发现定稿**（`dbg-app/src/discovery.rs`、`dbg-app/tests/discovery.rs`）——逐项核对：槽位 `instance.json` + `instance-2` 到 `-8`；目录 0700；文件 0600（内有令牌）；死进程占用槽位可被新实例接管；同目录并发申请各占一格；第九个报「没有空槽位」。默认目录 `$XDG_RUNTIME_DIR/debug-port`，没有运行时目录落到临时目录按 uid 分的那份，`DEBUG_PORT_INSTANCE_DIR` 可改。模块文档从「M0 先这样定」改成定稿说明。
- **MCP 两实例**（`dbg-mcp/tests/discovery.rs`）——主槽位（有 SSH 页）与 `-2` 槽位（无页）并存，MCP 连主槽位；关掉主槽位后自动连到 `-2`，用「共 0 个页面」确认是后者在回答。对应旧断言「主路径实例 ping/pages 正常」「关掉主路径实例后 MCP 仍可连」「自动落到存活实例」。

### 测试

- `dbg-app/tests/settings.rs`：首次安装读默认且不落盘、从文件读、坏文件回默认、未知字段忽略、`set_settings` 写回并跨重启读回、参数不对报错不重置。
- `dbg-app/tests/instance_lifecycle.rs`：到时退出（含「没到点不退」下界）、有外壳连着不退出、`0` 不退出、计时从最后一个外壳断开算起、退出前收尾（串口页看到挂断 + 发现文件删掉 + 接口停）、`quit` 删发现文件、`quit` 关连接、Ctrl+C 的 `shutdown` 同一条收尾。
- `dbg-app/tests/local_interface.rs`：串口枚举设备名非空、地址枚举 IPv4/去重/回环最后。
- `dbg-app/tests/discovery.rs`：上述发现文件逐项。
- `dbg-mcp/tests/discovery.rs`：两实例按槽位找活。
- 设置文件一律注入临时目录（附录 C 第 7 条）；与生命周期无关的测试夹具默认写 `idle_exit_seconds: 0`，免得慢机器被 10 分钟默认值中途收走。

### 环境变量核对结论（本票只核对、不实现）

四个旧名都是**环境变量**，不是 QSettings 键；票 07 的 15 个旧键不包含它们，本票只加了空闲时长键，所以设置模型无需再补键。

| 变量 | 旧版读取点 | 新版时机 |
|---|---|---|
| `DBGMCP_AUTOSTART_GUI` | `mcp/gui_autostart.py` 自动拉起开关 | M5（MCP 自动拉起） |
| `DBGMCP_GUI_CMD` | 同上，自定义启动命令 | M5 |
| `DBGMCP_LOG_DIR` | 同上，拉起日志目录（默认 `/tmp/dbg-mcp`） | M5 |
| `DEBUG_ASSISTANT_THEME` | `theme.py` 强制 dark/light（测试与调试用） | M4（主题） |

本票没有读取或实现任何一个。`DEBUG_ASSISTANT_GUI_SOCK` 由实例发现文件取代：代码里不再读取它，约定写进方案第 5 节 M3 与第 7 节多实例一段。

### 提交列表（`m3-t16`）

- `2cff0e2` 设置模型补空闲退出时长键：默认 600 秒，0 不退出，Default 与缺字段同源（前一会话）
- `c4b8a88` 设置落盘、枚举接口与实例生命周期实现
- `3d3573b` 生命周期与两实例发现测试；方案定稿设置路径与发现约定

### 对票面的说明

- 前一会话的工作树在 `core.rs` 用了不存在的 `take_task`、生命周期测试的发现目录与设置目录不是同一个、收尾断言前没放掉夹具自己的伪终端从端；收尾时按骨架修好，未重做。
- 串口枚举的接口测试只能断言「设备名非空、描述可不给」（CI 常无串口）；USB 描述的 product/manufacturer 回退由票 10 的 `serial_loopback.rs` 钉住。
- 地址枚举沿用既有 `libc`，没引新依赖。
- 发现文件损坏（存在但读不出 JSON）时 `claim` 会跳过该槽位而不是删掉重占；M0 原型就是这个行为，按「逐项核对转正」未改，留作以后需要时再定。
