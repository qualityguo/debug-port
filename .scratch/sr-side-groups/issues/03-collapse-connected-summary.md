# 票 03：连接态折叠成摘要（照终端页）

Type: task
Status: ready-for-agent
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
