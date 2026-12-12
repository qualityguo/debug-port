# 票 03：设置打散（数据日志/数据发送卡片顶行）

Type: task
Status: resolved
Blocked by: 01

## 内容

在票 01 的骨架上做两张卡片的顶行（参照 `ui/qt-preview.html` 定稿）：

- 数据日志顶行：「数据日志」标题紧挨编码（ASCII/HEX，从单选改下拉，语义不变）与字符集（GBK/UTF8）下拉；右侧一串接收设置（自动换行[默认勾选] + 间隔框、日志模式、暂停显示、锁定）；计数（收/发字节 + 清零）挂行右端。
- 数据发送顶行：标题紧挨编码/字符集下拉；右侧发送设置（解析转义、文件数据源、自动回车、自动校验、循环发送 + 周期框），分组间只用间距不画竖线；TCP Server 客户端栏 / UDP 远程主机栏挂行最右。
- 间隔/周期框只显示数字框，不带「ms」字样。
- 「记录」只在意图行出现，接收设置里不再重复。
- `update_options` 键（`rx_charset`/`tx_charset`、`hex`/`send_hex`、`wrap` 等）原样；`wrap` 默认勾选由界面初始 state 落。

## 验收

- e2e：编码/字符集下拉选 HEX/UTF8 落 `update_options`、自动换行默认勾选、计数与清零在场可用。
- 既有单测不破；`themeCss.test.ts` 全绿。

## Comments

- 落点（分支 `ticket-03`，基于 sr-relayout 顶端 2cfd059）：
  - d459f35 认领（claimed）。
  - 6ac2819 实现：两卡顶行照预览定稿——标题紧挨编码/字符集下拉（`rx-encoding`/`tx-encoding` 替代 `opt-hex` 勾选框与 ASCII/HEX 单选，`hex`/`send_hex` 键原样）；接收设置（自动换行+间隔、日志模式、暂停显示、锁定）与计数+清零都在数据日志顶行（计数 `margin-left:auto` 挂行右端）；发送设置（解析转义、文件数据源、自动回车、自动校验、循环发送+周期）在数据发送顶行，组间只用间距；TCP Server 客户端栏 / UDP 远程主机栏挪到数据发送顶行最右（spec story 14；02 在侧栏留的注释预告了这一步）；间隔/周期只留数字框，单位挪进 title tooltip；`wrap` 默认勾选由界面初始 state 落——`Settings` 无 wrap 键（纯运行时选项），usePageShell 的 ready 里同步一次 `update_options({wrap:true})`，显示与核心一致。
  - 12586e8 合入 sr-relayout 顶端（02 连接栏细化）：冲突解法 = 保留 02 的竖排表单/钉底 footer，UDP 栏与客户端栏照票 03 挪发送顶行；02 的「udp 表单在侧栏」单测断言随新位置改。
- 测试：vitest 全量 27 文件 226 用例绿（含 themeCss.test.ts）；tsc/eslint 干净；受影响 e2e（sr/record/splitter，共 33~34 条）全绿。
- 环境注意：本 worktree 首次 `cargo build` 时 build 脚本的 `env!("CARGO_MANIFEST_DIR")` 缓存自旧目录，嵌入的是旧 dist——`touch build.rs` 强制重跑后才吃到新产物。e2e 前记得 ui-build + cargo build（与 justfile e2e 次序一致）。
- 未尽事项（归票 04）：e2e 只做了受影响选择器的最小改（opt-hex→rx-encoding 等）与票面验收三点的补钉；全面改断言（顶行次序、置灰矩阵重排）归票 04。记录/数据源对话框流程未动。
