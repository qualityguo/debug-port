# 票 06：e2e 场景汇总与人工核对清单

Type: task
Status: resolved
Blocked by: 02, 03, 04, 05

## 内容

- **新场景文件**（真实外壳 + 真实核心，Playwright）汇总覆盖 spec 的行为清单：入口状态点两态；面板建页（序号、自动选中）；面板连接（串口/TCP/UDP/SSH 各一连）→ 摘要折叠 → 「修改（先断开）」换目标；页签摘要三态（未连页名/已连摘要/换目标跟着变）；卡头图标（暂停两态、锁定/日志模式常亮、「⋯」弹层与自动换行）；收发分区显示两栏与恢复单栏；定时发送周期性发送；状态栏计数增长/清零/终端页隐藏；Esc/点外收层。
- **既有用例**：sr/terminal/tab-shell/splitter 的位置类断言按新布局更新（语义不变，只改定位）。
- **人工核对清单**：汇总登记 `docs/人工核对清单.md`（照 sr-side-groups/04 先例）——深浅两主题全貌、矮窗（480px 高）面板滚动与卡头折行、图标常亮态对比度、面板锚点与页签行关系、分栏观感、页签摘要截断。
- **环境注意**：e2e 前按 justfile 次序 ui-build + cargo build；新 worktree 首次 cargo build 后若 e2e 吃到旧产物，`touch build.rs` 强制重跑（sr-relayout 票 03 Comments 的实录）。

## 验收

- e2e 全量绿；vitest/tsc/eslint 干净；人工核对清单落档并在本票 Comments 记录结果。

## Comments

- **实现记录（config-popup-ticket-06 落地，三提交：5fb8082 认领 / 997f389 e2e+清单批 / 本条实现记录）**
  - **覆盖盘点结论**：spec 43 条 user story 逐条对照现有 e2e（config-popup.spec.ts + sr/terminal/tab-shell/splitter/reorder-ownership/record/shell/ai-toggle 已面板化的场景），41 条已有机钉、2 个真缺口补掉：
    - story 43（面板开着数据照常滚/键入，非模态的硬要求）此前无场景——补两条（见下）；
    - story 15（面板默认关/刷新后也默认关）的「刷新半边」此前未钉——补一条。
    - 其余 41 条的落点：入口/菜单栏骨架（describe 1）、状态点两态与跟随页签（describe 5，色值断言）、建页序号/自动选中/「+」退役（describe 4 + tab-shell）、面板连接与摘要折叠/「修改（先断开）」换目标（describe 6/7/12：串口、TCP Client、SSH；UDP 与 TCP Server 经面板的连接+摘要在 sr.spec 连接区四类型与端到端场景，票 02 已面板化——不重建）、页签摘要三态与等宽/title（describe 6/7 + reorder-ownership 的摘要认页）、面板跟随页签切换（describe 3）、Esc/外点/面板内不误关（describe 2 + 「⋯」弹层 describe 8）、卡头图标与弹层（describe 8）、分区两栏/恢复单栏/计数同源/暂停两栏停（票 04 三场景）、定时发送周期真发（sr.spec 闹钟弹层场景）、状态栏计数增长/清零/置灰矩阵/终端页隐藏（describe 9/10）、左栏退役与正文占满（describe 6 + terminal.spec 492）、置灰矩阵套面板（sr.spec 1005/1053）、分隔条记忆（splitter.spec）、状态栏全局按钮（ai-toggle/approval/tab-shell）。
  - **新增场景清单（净增 3，全在 `ui/e2e/config-popup.spec.ts`）**：
    1. 「面板开着时数据照常到」收发页侧：connectSerial 后重开面板（摘要态），fill+focus+Ctrl+Enter 键盘路径发送——外点收层只认 pointerdown（App.tsx），键盘路径全程不触外点，PTY 回声帧照常进页、面板全程不收；
    2. 同 describe 的终端页侧：假板子 say-every 每 2s 报时，先等第一报数出基准条数、再开面板等下一报——「报时」条数在面板开着期间增长才证明的是开面板后照常滚，不是开面板前的旧账；
    3. 「面板默认关、刷新后也默认关」（story 15）：开着 reload 回来 count(0)，且刷新后入口照常能开（不持久化 ≠ 开不了）。
  - **既有用例巡检**：grep 全量 e2e 无漏网旧定位——`.sr-side`/`.term-side`/`.tab-add` 只剩 count(0) 反断言（描述退役的反向钉）；terminal.spec 连接段已 `panel()` 化；splitter/tab-shell/reorder-ownership/record 的定位 01–05 已迁，无新发现、零改动。
  - **人工核对清单**：`docs/人工核对清单.md` 新增 `## config-popup` 小节（照 sr-side-groups/04 先例）：票 01–05 Comments 的人工观察项逐条汇总共 11 条出处——深浅两主题全貌、矮窗面板内部滚动与卡头折行、图标常亮态对比度（深色 accent #0e639c 重点）、面板锚点与页签行关系（z-index 30）、状态点三态可辨度、页签摘要截断、分栏观感（窄卡收缩/小标题层次/切换滚动/粘行边角）、状态栏计数与药丸协调、弹层观感与 ms 后缀、发送卡头折行次序、连接段高度变化与连接中瞬态。
  - **测试结果**：`npx tsc -b` 干净；eslint 干净；`npx vitest run` 31 文件 276 例全绿（= 基线 e0ca767，本票无 vitest 增量）；全量 playwright **107 passed**（3.6m，workers=1 = 基线 104 + 本票净增 3）；新场景与「面板开着切页签」grep 单跑 4 passed（9.5s）。环境实录：开工 `rm target && mkdir target` 解除共享符号链接；`ui-build` 出 `index-XnoVR2x1.css`（与票 04 同 hash——本票不动 src/，属预期），`cargo build` 后二进制 grep 计 2、`icon-btn-lit` 也在内，未遇旧产物、无需 `touch build.rs`；fake_board 照 justfile 次序重编。
  - **TDD 说明（纯 e2e/清单票的红绿）**：本票零产品代码——场景钉的行为 01–05 已全部实现，e2e 场景无红阶段可言（红即真回归）；按「先写场景后跑」执行，新场景直接绿即验收。清单登记无红绿。
  - **偏离与取舍**：
    1. **票面「面板连接（串口/TCP/UDP/SSH 各一连）」不在汇总文件里重建 UDP**——串口/TCP Client/SSH 已在 config-popup.spec.ts，UDP 与 TCP Server 经面板的连接+摘要+端到端已在 sr.spec（票 02 面板化时落位），照票面「已覆盖的不重建，只补真缺口」处理，盘点指针如上。
    2. **story 43 收发页侧的「照常键入」落成键盘发送路径**：点发送按钮/页面体都会触发外点收面板，与「面板开着」互斥——fill+focus+Ctrl+Enter 是「边看数据边改配置」语义下不经 pointerdown 的唯一人手发送入口（终页面用报时流则完全不碰页面体）。这也是对「外点收层只认 pointerdown」这一实现选择的钉法：若日后收层扩到 focus/blur 类事件，本场景会红。
    3. **story 14 的「面板里输入不误关」不另加场景**：「修改（先断开）」场景里 selectOption/fill 全程面板开着已隐式钉住（fill 若触发收层后续点击会失败），票 01 的「点面板内非交互件不误关」钉容器判定；不重复建设。
    4. **过滤器实录**：`npx playwright test config-popup` 实际跑了全量（107 passed）——恰好就是验收要的全量数字，未再单独重跑；新场景单跑复验用 `-g` 完成。

### 合并落点

- 合并提交：`3ba3174`（integration 分支 `config-popup`，`--no-ff` 合并 config-popup-ticket-06 04214a0，无冲突）。
- 票分支顶端：`04214a0`（领先 3 提交：5fb8082 认领 / 997f389 e2e+清单批 / 04214a0 实现记录）。
- 合并后复验：树一致性校验 `git diff config-popup config-popup-ticket-06` 为空；按约定未重跑全量测试——tsc/eslint 干净、vitest 31 文件 276 例全绿、playwright **107 passed** 均照实现者记录（04214a0）。
- 要点：spec 43 条 user story 覆盖盘点全落（41 条已有机钉 + 补 3 条真缺口场景——面板开着数据照常滚/键入两条、reload 后面板默认关一条）；人工核对清单 `docs/人工核对清单.md` 增 `## config-popup` 小节共 11 条。
