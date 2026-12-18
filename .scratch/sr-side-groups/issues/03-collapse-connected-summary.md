# 票 03：连接态折叠成摘要（照终端页）

Type: task
Status: resolved
Blocked by: 02

## 内容

照终端页的连接态折叠（`ui/src/shell/TerminalPage.tsx` 的 `closed ? 表单 : .term-summary`，ui-polish2/03 语义）改造收发页连接组：

- **打开（open）后折叠成摘要**：目标（类型标签 · `page.target`）+ 状态药丸；主按钮变「修改（先断开）」——点击断开（`connect open:false`）并展开表单（回配置态）。
- **连接中（connecting）照终端页**：表单态、参数置灰。
- **「关闭连接」直关按钮退场**：关闭走「修改（先断开）」同一条路（spec Further Notes 的既定收敛）。
- **折叠不改组高**：组高票 02 已锁定，摘要态与配置态同高，下方接收/发送设置组与右侧两卡片纹丝不动。
- **其余语义照旧**：断开原因展示（状态药丸带 reason、连接断开的状态栏通知）、`conn-state`/`conn-toggle` 钩子保留、循环发送勾随断开弹回的既有 effect 不动。
- 可用性判定照旧：`usabilityOf` 只认连接态，折叠是纯展示层的事。

## 验收

- e2e 连接流全改：打开 → 摘要（目标 + 已打开药丸）→ 修改（先断开）→ 表单展开 + 已关闭 → 再打开；关闭类断言不再找直关按钮。
- vitest 全量绿（含 `themeCss.test.ts`）；tsc、eslint 干净。

## 环境注意

- e2e 前按 justfile 次序 ui-build + cargo build；新 worktree 首次 cargo build 后若 e2e 吃到旧产物，`touch build.rs` 强制重跑。

## Comments

- 已实现（2026-12-12）：open 态连接组中部折叠成摘要（`.term-summary`/`.term-summary-target`，复用终端页同类名同皮肤，零新增 CSS），目标一行 = 类型标签（`CONN_TYPE_TEXT[asConnType(page.conn_type)]`）· `page.target`；状态药丸与主按钮仍在组底 footer（spec story 9 的钉底不变，`.conn-state`/`.conn-toggle` 缝的 DOM 位置不动，锁高用例直接受益）。主按钮三态：配置态「打开连接」、open 态「修改（先断开）」（点击走既有 toggleConnection 关闭分支，`connect open:false` 同一条路）、connecting 态置灰（文案「连接中」，直关退场）。「关闭连接」文案全界面不再出现。
- 解读偏离（记备考）：票面 connecting 条目写「表单态、参数置灰」。按同一票面的「可用性判定照旧：usabilityOf 只认连接态」与 spec story 23（置灰规则与现在完全一致）落地为：connecting 保持表单态、参数照 usabilityOf 现行矩阵可编辑（connecting 不是半可用态，与终端页/收发页既有判定一致），置灰落在主按钮上。若「参数置灰」确指真 disabled，需要动 usabilityOf 矩阵，另开票再议。
- 摘要的 DOM 形态与终端页不同（终端页把目标/药丸/按钮堆进一个 term-summary；收发页是「中部摘要行 + 既有钉底 footer」）——为保 `.conn-state`/`.conn-toggle` 缝与钉底/锁高语义，观感一致（目标一行 + 底部药丸 + 主按钮）。
- e2e 全改：`sr.spec.ts` 连接流走「打开 → 摘要（目标 + 已打开药丸）→ 修改（先断开）→ 表单展开 + 已关闭 → 再打开」；置灰矩阵用例的 open 态断言从「参数区 disabled」改为「表单收起（toHaveCount(0)）+ 摘要在」（终端页 terminal.spec 的同款收敛）；锁高用例补摘要态/断开后同高断言。`record.spec.ts`/`reorder-ownership.spec.ts` 只用打开流，零改动。
- 测试：vitest 全量 236 绿（含 themeCss.test.ts；SendReceivePage.test.ts 的 open/connecting 结构断言随折叠翻新，另钉「open 无表单、connecting 有表单且 conn-toggle disabled」）；tsc、eslint、cargo fmt/clippy/test 全干净；e2e 全量 85 绿（含锁高、置灰、记忆、循环发送弹回）。
- 人工核对观察项（机器测不到的）：① 连接中（TCP Client 握手在途）「表单态 + 药丸连接中 + 主按钮置灰」的观感与置灰档位——串口/TCP Server/UDP 都是同步建立，e2e 钉不到这个瞬态，vitest 只钉了结构；② 摘要行在 200px 栏里的留白与 footer 松紧（组高锁定已机验，观感归人工）；③ connecting 主按钮文案「连接中」是本票新落（无既有文案可照），顺眼与否待核。

### 2026-12-12（合并落点）

`ticket-03`（8bfec0b）以 `--no-ff` 合入集成分支 `sr-side-groups`，合并提交 1041635；回归 `just ui-typecheck ui-test` 全绿（28 文件 236 用例，含 themeCss.test.ts）。

### 2026-12-12（review 补记：connecting 形态与终端页的出入）

双轴评审发现：票面「连接中（connecting）照终端页：表单态、参数置灰」的前提不成立——终端页的 connecting 实际走摘要分支（`TerminalPage.tsx` 的 `closed ? 表单 : term-summary`，`closed = info.state === 'closed'`，connecting 不在其内，看到的是摘要不是表单）。本票落地的是收发页 `page.state === 'open' ? 摘要 : 表单`——connecting 保持表单态、参数照 usabilityOf 现行矩阵可编辑、置灰落在主按钮（文案「连接中」）。即 connecting 一态两页形态不同（终端页摘要、收发页表单），这层出入此前未登记，现补记，待人追认——追认可选：接受现状（connecting 只是瞬态，spec story 23 置灰语义照旧），或另开票把收发页的 connecting 也折叠成摘要。

### 2026-12-12（追认落地：connecting 参数置灰，照 spec 原文）

维护者拍板（2026-12-12）：上文 review 补记的两个选项都不取——「参数置灰」确指真 disabled，照 spec 原文「连接中的形态照终端页（表单态、参数置灰）」落地：connecting 保持表单态（不折叠），连接表单参数置灰。

落法照可用性架构（票 ui-availability/01 的「判定收口在 usabilityOf，页面不手写条件」）：`ui/src/shell/usability.ts` 矩阵改为 params 组（`params`/`serialParams`/`remoteHost`/`listenAddr`）只在 `closed` 可编辑、connecting 置灰，页面零改动（disabled 接线原样消费判定）。主按钮「连接中」disabled 照本票现状保留。矩阵终端页共用：终端页 connecting 走摘要分支不渲染表单，视觉零变化，同步的只有注释（`TerminalPage.tsx`「connecting 不是半可用态」条改为「connecting 置灰视觉不可见——表单走摘要分支不渲染」）与断言——`usability.test.ts`（连接参数区用例翻转、互斥组收口补 connecting 断言）、`SendReceivePage.test.ts`（connecting 块从「serial-baud 可编辑」翻成类型/设备/波特率全真 disabled，头注释同步）、`TerminalPage.test.ts`（头注释同步）。

e2e 影响面（文本核对，未改）：`sr.spec.ts` 参数区 `toBeEnabled` 断言全在已关闭/断开语境，`terminal.spec.ts` 无 connecting 断言——两份都没有钉「connecting 参数可编辑」的用例（串口/TCP Server/UDP 同步建立、TCP Client 握手瞬态钉不住，置灰矩阵用例本就只断言 closed/open 两态）；「连接中主按钮置灰」（sr.spec 记忆用例）照旧成立。e2e 按维护者指示未跑（改动面小，单测全绿足够）。测试：tsc、eslint 干净，vitest 全量 28 文件 236 用例全绿（含 `themeCss.test.ts`）。

### 2026-12-18（票 panel-create-draft/02 修订）

「已连接折叠成摘要 + 『修改（先断开）』」退役：票 panel-create-draft/02 把连接段安进页签「⋯」的弹层后，已连接时表单照常可改——头部一行（状态药丸 + 「类型 · 目标」）接替摘要行的位置，脚部按钮三态（未连接「连接」；已连接「断开连接」，表单改过再加「按新参数重连」= 显式两步重连；连接中置灰）。两页一致；「关闭连接」直关没有回来，断开走「断开连接」的同一条 connect open:false。
