# 票 01：接收/发送设置搬进左栏（三组骨架 + 发送框行按钮 + 顶行瘦身）

Type: task
Status: ready-for-agent
Blocked by:

## 内容

照 `.scratch/sr-side-groups/spec.md` 重排收发页：`aside` 三组竖排——连接组（本票只搭骨架，组内内容维持 sr-relayout/02 的现状，重做归票 02）、接收设置组、发送设置组。

- **接收设置组**：自动换行（默认勾选，`opt-wrap`）+ 间隔框（`opt-wrap-interval`，紧跟自动换行，只留数字框不带 ms，单位在 title tooltip）、日志模式（`opt-log-mode`）、暂停显示（`opt-paused`）、锁定（`opt-locked`）。照 Qt 参照版 `/home/ghq/qt/debug-assistant/debug_assistant/send_receive.py` 的 `_build_receive_options_group` 两列网格摆法。
- **发送设置组**：解析转义（`opt-send-escape`）、文件数据源（`opt-send-file`）、自动回车（`opt-send-newline`）、自动校验（`opt-checksum`，保留下拉）、循环发送（`opt-autosend`）+ 周期框（`opt-autosend-interval`，紧跟循环发送）。照 Qt 版 `_build_send_options_group` 的网格摆法。
- **卡片顶行瘦身**：数据日志顶行 = 标题 + 编码 + 字符集 + 计数/清零（右端）；数据发送顶行 = 标题 + 编码 + 字符集 + 模式控件（右端：TCP Server 客户端栏 / UDP 远程主机栏，出现条件照旧）。编码/字符集常驻标题旁。
- **发送框行**：发送框 + 发送按钮同行——`.send-button` 钉该行最右，与发送框同高（Qt 版竖排发送按钮形态：按钮宽度固定、高度随框伸缩）。发送框高度仍归分隔条记忆管（票 23 通路零改动）。
- **左栏**：栏宽 200px、卡片式描边照旧；三组排不下时整栏 `overflow-y: auto`（终端页同款）。
- **样式**：一律主题 `var()`；布局量挂侧栏作用域变量，不进 `:root` 主题变量组（`--sr-conn-min-h` 的先例）。
- **可用性照旧**：`usabilityOf` 判定原样套到新位置的控件。
- 接口键零改动（`update_options`/`connect`/设置快照全部原样）；连接组内的表单逻辑本票不动。

## 验收

- vitest 全量绿（含 `themeCss.test.ts`）；tsc、eslint 干净。
- e2e（`ui/e2e/sr.spec.ts`、`record.spec.ts`、分隔条）：控件 hook 原样（`.opt-*` 跟着组件走），断言如需改只改位置类；发送按钮点击断言照旧。
- 人工观察项登记进本票 Comments（左栏三组在场、发送按钮与框同行同高），汇总登记 `docs/人工核对清单.md` 归票 04。

## 环境注意

- e2e 前按 justfile 次序 ui-build + cargo build；新 worktree 首次 cargo build 后若 e2e 吃到旧产物，`touch build.rs` 强制重跑（sr-relayout 票 03 Comments 的实录）。
