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

### review 修复（分支 review-fix）

双轴评审的六条收尾修复（分支 review-fix，基于集成分支顶端 f4a9972；Status 保持 resolved，记录在此）：

1. **harness 排版**：`ui/e2e/harness.ts` 的 `readDiscovery` 签名行与首语句被挤到同一行（票 02 提交带入），恢复常规换行。
2. **票号补引**：harness.ts 本分支新增的两处注释（shell 夹具里装路由的行注、`routeSerialScanWithBoard` 的文档注释）补上「票 sr-side-groups/02」，照文件既有注释惯例。
3. **portOptions 对齐终端页**：`SendReceivePage.tsx` 设备 `<option>` 渲染删掉 `description === ''` 的多出分叉（终端页只认 `null`），与 `TerminalPage.tsx`（628-674 行）逐字段一致——spec story 4 要求「逐字段一样」，以终端页形态为准。**顺手票素材（本票不抽）**：两页的 portOptions 计算与设备下拉渲染逐字同体，值得抽共享渲染——spec「不抽新纯函数」的约束在，留给后续顺手票。
4. **`.sr-row`/`.term-row` 复用统一——选 (a)：收发页 JSX 直接复用终端页类名，删 `.sr-row`**。理由：spec story 61 本就写收发页行式是「终端页 term-row 同款」，复用类名让「一样」从维护承诺变成结构事实；票 03 已有 `.term-summary` 复用的先例；`.sr-row` 不在 spec 点名的钩子清单里（`conn-type`/`conn-state`/`conn-toggle`/`opt-*`），e2e 也没有 `.sr-row` 断言——钩子全数保留，3.2em 不变量原样（themeCss 改钉 `.term-row`，不变量本身一字未动，用例标题未动）。落点：`SendReceivePage.tsx`（11 处）、`preview.tsx`（5 处）、`App.css`（删三条逐字同体规则与两处注释同步）、`SendReceivePage.test.ts`（行式结构断言与注释改 term-row）、`themeCss.test.ts`、`docs/人工核对清单.md`（两处落点引用）。
5. **connectSerial 上提**：`sr.spec.ts`/`record.spec.ts`/`reorder-ownership.spec.ts` 三份同名自备 helper 收拢进 `ui/e2e/harness.ts`（照既有 helper 的导出风格，JSDoc 记出处），三处改 import。按 record 版收最严（多等一步状态药丸报「已打开」）：其余两份的调用点本就紧跟同款断言或依赖已打开态，场景结局零变化；reorder-ownership 里与连 TCP 共用的一段注释随之归位。
6. **票 03 补登记**：评审发现票 03 的前提「connecting 照终端页（表单态）」不成立——终端页 connecting 实际走摘要分支（`closed ? 表单 : term-summary`）；收发页落法是 connecting 保持表单态、置灰落主按钮。这层出入已补进票 03 Comments（「review 补记」节），待人追认（接受现状，或另开票把 connecting 也折叠成摘要）。

未动（已登记/待人拍板）：「PTY 板子」用词（GLOSSARY 豁免待人拍板）、themeCss 钉底用例标题「打开/关闭」陈旧措辞（本票前文已自记）、其余全部已登记偏离。

**回归（全绿）**：vitest 全量 28 文件 236 用例（含 `themeCss.test.ts`）、tsc、eslint 干净；e2e 受影响三份全量 40 条全过（sr 22 + record 11 + reorder-ownership 7，1.5 分钟）；按 justfile 次序 ui-build → cargo build → fake_board 构建，新 worktree 保险 `touch build.rs` 重嵌产物。

### 2026-12-12（追认落地：「板子」→「调试机」）

维护者拍板（2026-12-12）：上文「未动（已登记/待人拍板）」里的「PTY 板子」用词条目就此落定——按 GLOSSARY 用语改，不豁免。范围收在本分支改动集（ac3762d..HEAD 文件集）内的中文注释/文案：`ui/e2e/harness.ts`（28 处，评审点名的「PTY 板子」注释在内）、`ui/e2e/sr.spec.ts`（18 处）、`ui/e2e/record.spec.ts`（12 处）、`ui/e2e/reorder-ownership.spec.ts`（1 处）、`ui/src/preview.tsx`（界面文案「确认板子温度」）、`docs/人工核对清单.md`（「真板子日志」）。复合词随同一口径：假板子→假调试机、PTY 板子→PTY 调试机、PTY 回声板子→PTY 回声调试机、真板子→真调试机。

口径（记档）：**英文标识符不改**——`startPtyBoard`/`routeSerialScanWithBoard`/`fake_board`/`FAKE_BOARD`/`board`/`boardAddr` 等跟随既有惯例，GLOSSARY 管中文人话，不管标识符。范围外不动：main 上既有而本分支未碰的文件（intent.spec/terminal.spec/tab-shell.spec、Rust 测试等）留待各自顺手票；两张已关票（本票与票 02）正文里的「PTY 板子」是历史记录（GLOSSARY 明言「已关的票等历史文件里写的『板子』就是它」），不改写。

同批落地的另一项追认（connecting 参数置灰照 spec 原文，落进 usabilityOf 矩阵）详见票 03 Comments。其 e2e 影响面已做文本核对：`sr.spec.ts`/`terminal.spec.ts` 均无钉「connecting 参数可编辑」的断言文本，零改动。e2e 按维护者指示未跑（改动面小，单测全绿足够）。测试：tsc、eslint 干净，vitest 全量 28 文件 236 用例全绿（含 `themeCss.test.ts`）。
