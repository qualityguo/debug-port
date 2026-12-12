# 票 02：连接栏细化（竖排表单、状态/按钮钉底、设备自绘下拉搬迁）

Type: task
Status: resolved
Blocked by: 01

## 内容

在票 01 的骨架上细化左连接栏（参照 `ui/qt-preview.html` 定稿）：

- 「连接」一组：类型下拉、串口设备 + 五参数（或网络地址/端口）竖排表单；切网络模式行数变少，栏高按串口模式锁定（右侧不动）。
- 状态药丸与「打开/关闭」按钮钉在分组底部，不随参数行数漂移。
- ui-polish3/04 的设备自绘下拉（候选/回填/空态/键盘/置灰不弹）原样搬进新连接栏。
- 配色走主题变量。

## 验收

- e2e：类型切换参数面板换、设备自绘下拉在新栏内照常（候选/回填/空态/键盘/置灰不弹）、状态与按钮在场。
- `themeCss.test.ts` 全绿；既有单测不破。

## Comments

- 落点：分支 `ticket-02`（基于 sr-relayout 顶端 2cfd059），claim 1078720、实现 8fb7cbf。要点：「连接」分组标题 + 竖排表单（`.conn-form`/`.conn-field`，标签在上控件在下）；状态药丸与「打开/关闭」进 `.sr-conn-footer` 钉底（`margin-top:auto`，z-index 压过候选弹层、弹层限高 16rem 滚动——fill 后点按钮不被弹层挡住，e2e connectSerial 通路）；`.sr-conn` min-height 22rem 按串口模式锁定；ui-polish3/04 设备自绘下拉原样搬进新栏，e2e 缝（conn-type/conn-device/conn-state/conn-toggle/data-conn-form）不动；配色全 var()。
- 测试：vitest 27 文件 222 用例全绿（含新增 SendReceivePage 连接栏结构三用例与 themeCss 的钉底/栏高/竖排三条机器缝）；e2e sr.spec 19、splitter/theme/shell/tab-shell 全过（worktree 内自建 debug-port 二进制跑的）。未尽：观感（min-height 数值、字段间距）归人工核对；TCP Server 客户端栏仍留在连接栏（挪数据发送标题行归票 03）。
