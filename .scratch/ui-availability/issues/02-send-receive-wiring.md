# 2: 收发页接线——断开置灰与互斥灰

**Blocked by:** 01

**Status:** resolved（ui-availability-integration 集成分支）

**Spec:** `.scratch/ui-availability/spec.md`（决定 2、3、4）

**What to build:** 收发页消费票 01 的判定输出，把可用性落到每个控件组。

- 断开/连接中：操作区（发送框、发送六项、文件数据源、循环发送、记录、清零）真 disabled；连接参数区（种类选择、串口参数、远程主机、监听地址）保持可编辑；「正在打开」时打开按钮照旧变「关闭连接」可点。
- 已连接：按连接种类互斥灰——串口参数组只属 serial、远程主机组只属 tcp_client/udp、监听地址组只属 tcp_server；字符集/换行类恒可用。
- **提示路径退场**：未连接开记录这类「点了才弹状态栏提示」的守卫随真 disabled 删掉（spec 决定 2）；MCP 侧对应报错保留不动。
- 页面状态来源照旧（App props / 既有轮询），不碰连接层与 usePageShell。

## Acceptance

- [x] e2e（sr.spec 增补少量场景）：断开时置灰控件点击无效果、连接后切换连接种类置灰区跟随。
- [x] 既有「未连接点记录弹提示」类断言已盘点并同步改写或删除，改写去向记票评。
- [x] sr/terminal/reorder 既有 e2e 场景复跑全绿（数字随票）。
- [x] vitest / typecheck / lint 全绿。

## Comments

实现（2026-12-10，分支 uia/02-send-receive-wiring）：

- `SendReceivePage.tsx` 消费票 01 的 `usabilityOf`：表单四格标签经 `asUsabilityConnType` 映射成判定模块的五格口径，页面只挂 `disabled={!usability.xxx}`，不在组件里手写条件。
- 断开/连接中置灰（`actions=false`）：发送框（send-text）、解析转义、文件数据源、自动回车、自动校验、循环发送、周期、记录、清零、发送按钮；「正在打开」等同断开（usabilityOf 的口径），打开按钮照旧变「关闭连接」可点。
- 已连接置灰：类型选择、设备与串口五参数（serialParams）、远程主机+端口（remoteHost）、本机监听地址+端口（listenAddr）。互斥组按判定挂——表单本身按种类切换渲染，disabled 是第二道闸。TCP Server 的客户端栏（选客户端/断开）是操作不是参数，连接后保持可点。
- 恒可用照 spec 决定 3：接收区 HEX/日志模式/换行+间隔/暂停/锁定、发送区 ASCII/HEX、两处字符集。
- **提示路径退场**（spec 决定 2）：`toggleAutosend` 的「请先打开连接再启用循环发送」守卫删除。盘点结果——页面里没有别的「点了才弹提示」守卫（记录此前就先弹类型弹窗、无未连接守卫；发送按钮早已 disabled），只有这一处。
- e2e 改写去向（既有用例随交互收窄同步改）：
  - `sr.spec` 循环发送：「未连接勾选弹回提示」改写为「断开置灰点击无效果」（force 点击 disabled 控件，勾不动、无提示）；「周期非法回 3000」移到连接后验（周期属操作区，断开真 disabled）。
  - `sr.spec` 各项记忆：循环周期的写入改在连接后落（夹具换 send-receive-pty）；刷新断言补「先关连接再动类型选择」（连接后参数区 disabled）。
- 新增场景：`可用性置灰` 两则——置灰区跟随连接状态（断开灰操作区/连后灰参数区，关闭恢复，全种类选项恒不灰）；断开时切换四种连接种类各表单参数区可编辑。
- 判定矩阵本身仍钉在票 01 的 `usability.test.ts`；本票在 `SendReceivePage.test.ts` 补首帧渲染接线测试（closed/open/connecting 三态的 disabled 分布，seam 是 renderToString 的渲染输出，先例照票 03）。

验证：vitest 23 文件 195 用例全绿；`tsc -b` 通过；eslint 维持基线（SendReceivePage.tsx 2 errors/3 warnings 既有问题，未新增）；e2e sr.spec 16 通过、terminal.spec + reorder-ownership.spec 21 通过。
