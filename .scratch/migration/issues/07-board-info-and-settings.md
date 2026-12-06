# 07: board_info + 设置模型

**What to build:** `board_info.py` 搬进 `dbg-core`：向上查找 `board_info.json`、两种顶层格式（`{'boards': [...]}` 和单板对象）、ssh/serial 条目解析、密码回退文件（一行密码，旧路径 `~/.config/scon/pass/<名字>`）、列表摘要格式（串口设备数组、SSH `user@host:port`）。查找起点和密码目录做成参数注入，测试用临时目录，不再写真实 `~/.config`（附录 C 第 7 条）。设置模型：旧版 QSettings 用到的键全部建模成有类型的字段，历史列表规则（去重、最新在前、最多 8 条）做成纯函数；序列化成 JSON（第 10 节第 2 条：设置改存 JSON 文件，不迁移旧 QSettings）。文件读写不在这张票，M3 的读写设置接口落盘。

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M1 清单里的 `board_info.py`、设置模型两项。

- [ ] 附录 B.5 六条向量：从 `<临时目录>/a/b` 向上找到板级文件、解析 `peer` 的 ssh 条目 `eth0`（`192.168.1.50:2222`，用户 `ol`）、密码回退文件生效、serial 条目（`/dev/ttyUSB9`，`9600`）、不存在的板名报错、列表摘要（串口 `["/dev/ttyUSB9"]`，SSH `["ol@192.168.1.50:2222"]`）。
- [ ] 旧 `test_mcp_core.py` 的 board_info 五条断言逐条对上新测试（向上查找、ssh 解析、回退密码、serial 解析、未知板名报错）。
- [ ] 错误路径各有测试：多板不指定 `board` 报错并列出名字；单板对象顶层格式能读；ssh 缺 `host`、serial 缺 `device` 报错；密码回退的优先级（配置里有密码不读文件；板名 → 条目名依次回退）。
- [ ] 设置模型：旧 QSettings 的键全建模（`net/port`、`net/remote_hosts`、`net/udp_remotes`、`input/wrap_interval`、`input/loop_interval`、`window/splitter`、`tabs/keys`、`tabs/titles`、`tabs/current`、`protocol/last_file`、`protocol/port`、`protocol/remote_hosts`、`protocol/udp_remotes`、`protocol/vsplit`、`protocol/hsplit`），各有类型和默认值。
- [ ] 历史列表规则：去重、最新在前、上限 8 条，纯函数加测试。
- [ ] JSON 往返：序列化再反序列化等于原值；未知字段不报错（向前兼容）。
- [ ] M1 收口：旧版纯逻辑断言（附录 A.1 的 35 条 + 游标行为）到新测试的映射总表落在本票 Comments；对不上的两条结构断言（`无头入口已移除`、`session/transports 已删除`）写明由架构保证、不设对等测试。
- [ ] `just check` 全绿。

## Notes

- `window/size` 不建模：浏览器管窗口大小（方案 M4 约定，旧版「窗口大小记忆」不适用）；`window/splitter` 照旧记忆。
- 设置的键以旧代码实际读写过的为准（`main_window.py`、`send_receive.py`、`protocol_page.py` 三处），不是 README 或设计文档里的键。2026-12-06 全文核对后把拆票时漏掉的四个键补进清单：`input/wrap_interval`、`input/loop_interval`（周期类输入）、`protocol/vsplit`、`protocol/hsplit`（指令页分隔条）。
- 新版设置文件放哪、叫什么，M3 定（跟着实例目录走）；这张票只定内存模型和 JSON 形状。
- 附录 B.7（自动拉起纯逻辑）在 M5 落，不在 M1 收口表里。
