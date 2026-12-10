# 2: 收发页接线——断开置灰与互斥灰

**Blocked by:** 01

**Status:** ready-for-agent

**Spec:** `.scratch/ui-availability/spec.md`（决定 2、3、4）

**What to build:** 收发页消费票 01 的判定输出，把可用性落到每个控件组。

- 断开/连接中：操作区（发送框、发送六项、文件数据源、循环发送、记录、清零）真 disabled；连接参数区（种类选择、串口参数、远程主机、监听地址）保持可编辑；「正在打开」时打开按钮照旧变「关闭连接」可点。
- 已连接：按连接种类互斥灰——串口参数组只属 serial、远程主机组只属 tcp_client/udp、监听地址组只属 tcp_server；字符集/换行类恒可用。
- **提示路径退场**：未连接开记录这类「点了才弹状态栏提示」的守卫随真 disabled 删掉（spec 决定 2）；MCP 侧对应报错保留不动。
- 页面状态来源照旧（App props / 既有轮询），不碰连接层与 usePageShell。

## Acceptance

- [ ] e2e（sr.spec 增补少量场景）：断开时置灰控件点击无效果、连接后切换连接种类置灰区跟随。
- [ ] 既有「未连接点记录弹提示」类断言已盘点并同步改写或删除，改写去向记票评。
- [ ] sr/terminal/reorder 既有 e2e 场景复跑全绿（数字随票）。
- [ ] vitest / typecheck / lint 全绿。
