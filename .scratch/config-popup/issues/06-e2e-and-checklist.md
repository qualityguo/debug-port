# 票 06：e2e 场景汇总与人工核对清单

Type: task
Status: ready-for-agent
Blocked by: 02, 03, 04, 05

## 内容

- **新场景文件**（真实外壳 + 真实核心，Playwright）汇总覆盖 spec 的行为清单：入口状态点两态；面板建页（序号、自动选中）；面板连接（串口/TCP/UDP/SSH 各一连）→ 摘要折叠 → 「修改（先断开）」换目标；页签摘要三态（未连页名/已连摘要/换目标跟着变）；卡头图标（暂停两态、锁定/日志模式常亮、「⋯」弹层与自动换行）；收发分区显示两栏与恢复单栏；定时发送周期性发送；状态栏计数增长/清零/终端页隐藏；Esc/点外收层。
- **既有用例**：sr/terminal/tab-shell/splitter 的位置类断言按新布局更新（语义不变，只改定位）。
- **人工核对清单**：汇总登记 `docs/人工核对清单.md`（照 sr-side-groups/04 先例）——深浅两主题全貌、矮窗（480px 高）面板滚动与卡头折行、图标常亮态对比度、面板锚点与页签行关系、分栏观感、页签摘要截断。
- **环境注意**：e2e 前按 justfile 次序 ui-build + cargo build；新 worktree 首次 cargo build 后若 e2e 吃到旧产物，`touch build.rs` 强制重跑（sr-relayout 票 03 Comments 的实录）。

## 验收

- e2e 全量绿；vitest/tsc/eslint 干净；人工核对清单落档并在本票 Comments 记录结果。

## Comments
