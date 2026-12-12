# 票 04：e2e 收尾与人工核对清单

Type: task
Status: resolved
Blocked by: 01, 02, 03

## 内容

三票合入后的整装收尾（spec Testing Decisions 的全量落地）：

- **e2e 全量过一遍**：`sr.spec.ts`（连接流、三组摆位、置灰矩阵、右键菜单、意图行/记录、设备原生下拉）、`record.spec.ts`、分隔条 e2e；确认无 `.device-suggest` 残留断言；断言只测外部行为。
- **回归面**：vitest 全量（含 `themeCss.test.ts`）、tsc、eslint 全干净。
- **人工核对清单**：把三票 Comments 里登记的观察项汇总进 `docs/人工核对清单.md`——三组总高一定；切类型/连接/断开/折叠四条路径下下方两组、两卡片与小组件不动；钉底按钮不漂；发送按钮与发送框同高同行最右；串口/TCP Client 模式发送标题行右端无模式控件、TCP Server/UDP 各自的模式控件靠右出现；矮窗口整栏滚动。
- **spec 对账**：逐条 User Story 与 Implementation Decisions 过一遍，缺的补、偏的记进本票 Comments（不改 spec——偏离要走人的追认）。

## 验收

- e2e 全绿、vitest 全绿、tsc/eslint 干净；人工核对清单条目齐全。

## Comments

### 2026-12-12（收尾记录）

**测试结果（全绿）**：

- **e2e 全量**：85 条全过（2.8 分钟，串行单 worker、本机零重试）——不只 sr/record/splitter/reorder-ownership，`ai-toggle`/`approval`/`intent`/`shell`/`tab-shell`/`terminal`/`theme` 全部跟随通过，重布局无溅射。`.device-suggest` 断言全仓无残留（唯一出现处是 `SendReceivePage.test.ts` 的反断言与注释）；「关闭连接」文案全界面不再出现（同理只剩注释与反断言）；断言只测外部行为（控件在场/点了发什么/界面怎么变，位置断言用 DOM 次序不钉像素）。
- **回归面**：`just quick` 全绿——cargo fmt/clippy/test 干净；tsc、eslint 干净；vitest 28 文件 236 用例全过（含 `themeCss.test.ts`，配色字面量检查与布局不变量都绿）。

**改动文件**：

- `docs/人工核对清单.md`：新增 sr-side-groups 段，11 条观察项汇总（票 01 六条 + 票 02 四条 + 票 03 三条的查漏补缺与措辞统一；票 02 已更新过的三条——自绘候选退役标注、竖排改行式、22rem 改 19rem——在其原段落保持不动）。
- `ui/src/App.css`：一处陈旧注释修正——`.sr-conn` 块内「值 18rem」改「值 19rem」（票 02 重估过、上方 `.sr-side` 块注释与实际值早已是 19rem，仅此内联注释漏改；纯注释，无行为影响）。
- 本票（按票面原则不改页面代码，上述为唯一带修）。

**spec 对账（逐条 User Stories 1–26 与 Implementation Decisions 过完）**：

- **无缺项**：三组骨架/锁高/钉底（story 1/2/7/8/9，机验：锁高 e2e 四路径 + themeCss 布局不变量）、终端页行式与串口六行逐字段（story 3/4，`.sr-row` 与 `term-row` 同构，标签文字/选项表/空态一致）、TCP 两式与 UDP 无参数行（story 5）、折叠摘要与「修改（先断开）」（story 6/10，e2e 全流程）、接收/发送设置组与成对紧跟（story 11–14）、自动校验五选项下拉（story 15）、两卡片顶行瘦身与模式控件出现条件（story 16–18，e2e 结构断言）、发送按钮同行同高钉最右（story 19，机验）、记录在意图行与间隔/周期不带 ms（story 20）、`DEFAULT_WRAP=true` 默认勾选且重连不重置（story 21）、矮窗口整栏滚动（story 22，480px 机验）、置灰照旧（story 23，`usabilityOf` 未动，e2e 置灰矩阵）、记忆照旧（story 24，e2e 各项记忆）、接口键零改动（story 25：`update_options` 十四键逐一对上 spec 清单，`connect`/`get_settings`/`set_settings` 通路照旧）、配色走主题变量（story 26，themeCss 全绿）。
- **偏离全部是三票 Comments 已登记项，无新偏离**：票 01——`.opt-group` 从属分组随拆格退场、自动校验右列「标签在上、下拉在下」形态、日志模式右列留空；票 02——「点开扫描」退役（节奏=首扫+2s 轮询）、PTY 板子路径 e2e 夹具（`harness.ts` WebSocket 路由）、两字标签「远程/本机」（spec 行文是「远程主机/本机地址」，3.2em 实测装不下四字，追加指示拍板）、锁高值重估 19rem；票 03——connecting 置灰落在主按钮（参数照 `usabilityOf` 可编辑）、摘要 DOM 形态（中部摘要行 + 既有钉底 footer，非终端页的整块 term-summary）、主按钮「连接中」文案新落。这些不改 spec，留待人追认。
- **Out of Scope 逐条确认未越界**：核心/MCP 面零改动、终端页布局未动、UDP 远程主机仍在数据发送顶行、「记录」/意图行/审批门/分隔条记忆未动。

**未带修的发现（记下，不动）**：

- `ui/src/shell/themeCss.test.ts` 钉底用例标题仍写「打开/关闭」——按钮自票 03 起是三态（打开连接/修改（先断开）/连接中），标题属陈旧措辞；测的是 `margin-top:auto` 钉底机制本身，判定不受影响。留待顺手票改标题。

**合并落点**：本分支基于集成分支顶端 135a9e1 开出，收尾后 `git merge sr-side-groups` 应为无分歧（集成分支无新提交）。

### 2026-12-12（合并落点）

已 `--no-ff` 合入集成分支 `sr-side-groups`：合并提交 5177262，票分支顶端 6fbfaa7。合并后回归 `just ui-typecheck ui-test` 全绿（28 文件 236 用例，含 `themeCss.test.ts`）。
