# 票 01：接收/发送设置搬进左栏（三组骨架 + 发送框行按钮 + 顶行瘦身）

Type: task
Status: resolved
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

## Comments

### 2026-12-12（实现记录）

**改动文件**：

- `ui/src/shell/sendReceive/SendReceivePage.tsx`：aside 三组骨架（连接组原样不动 + 新增接收设置/发送设置两组）；两张卡片顶行瘦身；发送框与发送按钮包进 `.send-row`。
- `ui/src/App.css`：`.sr-side` 改三组竖排 flex 列（新增 `--sr-opt-col1` 侧栏作用域变量）；新增 `.sr-opt-group`/`.sr-opt-grid`/`.sr-opt-select`/`.send-row`（按钮固定宽 6rem、高度随框）。
- `ui/src/shell/sendReceive/SendReceivePage.test.ts`：渲染断言改到新结构（左栏三组、顶行瘦身、发送框行、新位置的置灰断言）。
- `ui/e2e/sr.spec.ts`：次序断言扩到左栏三组；「卡片顶行结构」改钉瘦身后的顶行、左栏两组与发送框行（只改位置类，语义不变）。
- `ui/e2e/splitter.spec.ts`：对齐算式里的「设置行」换成「发送框行」（顶行 + 发送框行 + 间距 + 衬垫 ≈ 发送区总高）。

**测试结果**：vitest 28 文件 235 用例全绿（含 themeCss）；tsc、eslint 干净；e2e sr/record/splitter/reorder-ownership 43 条全绿。

**偏离与取舍**：

1. 「循环发送+周期」的从属分组 `.opt-group`（ui-polish2/03）随拆格退场——两列网格里成对关系由同行相邻交代；该 class 不在保留钩子清单，样式规则保留（preview.tsx 静态预览页还在用）。
2. 自动校验照票面保留下拉，在右列以「标签在上、下拉在下」摆（conn-field 同款行式）——Qt 版是 checkbox+combo 两件，本工程早已合并成一个带标题的下拉，不回退。
3. 接收组「日志模式」独占一行、右列留空（Qt 版右列是「记录」，本工程记录在意图行），让「暂停显示+锁定」照 Qt 同行成对。
4. 接口键零改动核实过：搬动的控件只动 JSX 位置，`update_options`/`connect`/设置快照通路与 `usabilityOf` 判定逐字未动。

**摆位观察项（机器测不了，请人工过，汇总归票 04）**：

- 左栏三组在场：连接 → 接收设置 → 发送设置，切换连接类型/连接/断开时下方两组与右侧两卡片、小组件不动。
- 两列网格松紧：左列 88px、右列 80px，「文件数据源」等五字标签实测放得下；嫌挤调 `.sr-side` 的 `--sr-opt-col1`。
- 间隔/周期数字框与自动校验下拉右缘齐平（量测均在 199px，曾实测溢出 8px 已修 box-sizing）。
- 发送按钮与发送框同行同高（量测 sameHeight=true、按钮 96px 钉行最右），拖分隔条时高度跟随。
- TCP Server 客户端栏 / UDP 远程主机栏挂数据发送顶行右端；串口/TCP Client 模式顶行右端无模式控件。
- 矮窗口整栏滚动（480px 视口量测 scrolls=true）；深浅两主题下左栏观感（侧栏控件原生外观，与连接组一致）。

**合并落点**：已 `--no-ff` 并入 sr-side-groups（合并提交 `0c19970`，分支顶端 `7a5a9a0`）；合并后回归 tsc + vitest 全绿（28 文件 235 用例，含 themeCss.test.ts）。
