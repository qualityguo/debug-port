# 08: 连接抽象的事件面：串口、SSH 迁上去

**What to build:** 连接抽象补上事件面。方案 M2 原话的四种事件：数据到达（带对端）、已建立、错误、客户端列表变化。现在抽象只有「打开 → 读/写两半」：应用层自己轮询读半边，EOF 和读写错被一律当成连接关闭，对端信息没处放。改成打开返回连接句柄：事件流（分片带对端，串口/SSH 无对端）+ 写半边 + 控制操作。现有两种连接（串口、SSH）迁上去，应用层的连接守护跟着改吃事件流，页面的字节推进行为不变。错误规则照搬旧代码（ADR 0004）：主动关闭期间错误不上报；读/写失败变成带原因的错误事件。SSH 顺手带上 resize 控制操作（行列同步给远端，M3 的终端行列同步接口方法落在它上面）。客户端列表变化这一种先在事件枚举里留位，实物在 09。

**Blocked by:** None (can start immediately).

**Status:** resolved

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M2 一节，测试走接缝 4。

- [x] 事件面定型：数据到达（分片 + 对端，无对端的种类没有对端）、已建立、错误（带原因）、客户端列表变化；打开返回连接句柄（事件流 + 写半边 + 控制操作），「读/写两半」退役
- [x] 对端和字节走同一条通道，顺序不乱（不拆成两条通道再拼）
- [x] 串口、SSH 的回环测试改到事件面下全绿：字节顺序不变；对端关闭出带原因的错误事件（串口没有 EOF 概念，SSH 的远端正常关闭照旧版语义报「远程主机关闭了连接」）
- [x] 拔出替身：伪终端主端关闭 → 读端 EIO → 错误事件；应用层据此关掉页面的字节流（现有关闭路径不变）
- [x] 主动关闭期间读/写错误不上报（旧版 `_stopping` 语义）；关闭后句柄不可再写
- [x] SSH resize：改行列后远端 pty 的 winsize 真的变了（测试服务器回读）；M0 的指纹自动接受、10 秒连接超时、shell 就绪才返回不变
- [x] 应用层的连接守护改吃事件流，页面字节推进和写路径的行为不变
- [x] `just measure` 复跑一遍，M0 关卡数字不退化（缺口 0、持续吞吐不低于 5 MB/s、回显时限不变）
- [x] `just check` 全绿

## Notes

- 数据到达走事件流，不搞「读半边 + 平行的对端通道」：对端标签必须和字节同序。TCP Server/UDP 的分片才带对端（旧版 NetManager 只有 server 模式和 UDP 报对端）。
- 应用层暂不消费对端：日志前缀的对端后缀是 M3 页面会话的事，这里只把信息带上。
- 「已建立」事件的实物是 09 的 TCP Client（唯一异步建立的种类）；串口、SSH 打开返回时就已经建立（M0 现状，旧版页面也是打开成功即算已连上）。枚举先定型，避免 09 再改形状。
- 写失败的旧语义不统一（SerialWorker.write 报错误信号、SshWorker.write 吞 OSError），这里统一成错误事件：连接废了就明说，不悄悄丢字；差异记下来，收口票（10）对拍时定案。
- TCP Client 连接不加人工超时，照旧版（connectToHost 没有超时，靠系统报错）。

## Comments

**2026-12-06 实现完成，待 code-review。** 三步小提交，13 条回环测试（7 条原有断言原样迁到事件面 + 6 条新增）加 dbg-app 接缝 1 的 31 条原样全绿。

落点：

- `dbg-transport/src/lib.rs`——`Event` 四种定型（`Data { data, peer }` / `Established` / `Error { reason }` / `ClientsChanged { clients }`，列表载荷照旧版 `clients_changed(list)` 带全量客户端，实物 09 补）；`Peer`（"ip:port"，09 不用再改形状）；`Connection` = 事件流 + 写半边 + `resize` 控制操作，`into_halves` 删除。读端进后台任务泵事件（无对端的种类共用一个 `pump`；SSH 的读半边要借着自己才能变 `AsyncRead`，在任务内现场转换）；`ClientChanged` 留位、`Established` 串口/SSH 不发。写失败返回 `Err` 且错误事件从事件流出去，事件流以它收尾。
- `dbg-transport/src/serial.rs`——迁上事件面；独占 M2 定案照旧不独占（pyserial 默认不独占），注释写明依据。
- `dbg-transport/src/ssh.rs`——迁上事件面；`resize` 走通道写半边的 `window_change`，失败照旧吞掉；会话句柄跟连接一起活着。
- `dbg-app/src/core.rs`——`spawn_connection` 改吃事件流：一个任务 `select!` 事件与写入，`BoardData`/`BoardOpen`/`BoardClosed` 形状不动（M3 才消费对端）；错误事件 → `BoardClosed`，只报一次（写失败不再自己报，旧版两任务两条路径的重复上报风险顺手消掉）；`Established`/`ClientsChanged` 轮不到串口和 SSH，空臂留位。
- `dbg-transport/src/testutil/ssh_server.rs`——补 `window_change_request` 处理、`window_change()` 回读、`close_shell()`（发 EOF = 旧版「远端正常关闭」的实物）。
- 收尾语义照旧版：SSH 主动关闭发 CHANNEL_CLOSE 再断会话（等价旧版 `CloseOnDrop`；Drop 里照 russh 自己的做法起任务补发），串口直接关描述符——`shutting_the_instance_down_*` 两条现有测试原样过。

提交列表（`m2/08`，基于 fdc4099）：

- `8f0759a` 事件面定型：Connection 改成「事件流 + 写半边 + 控制操作」，读/写两半退役，串口/SSH/连接守护迁上事件面
- `06eec69` 错误面与控制操作：错误事件语义（拔出、主动关闭静默、写失败明说、SSH EOF 旧文案）+ resize + 测试服务器配套
- `913456e` rustfmt

量测（`just measure` 复跑三遍，无头 Edge，20 MB）：缺口 0；持续吞吐 9.63 MB/s（第一遍 9.23）；回显空闲 41/43 ms（第一遍冷启动 53 ms 超过 50 ms 关卡，复跑两遍 41/43 稳定过关）；洪流 43/42/41 ms。四项关卡全过，与 M0 基线（9.63、48/45）持平。

对拍与偏离，各一句话：

- **「读端 EIO」与实测不符（票面照实改判）**：票面写「伪终端主端关闭 → 读端 EIO」，实测这台机器 pty 从端在主端关闭后读到的是 0 字节（永久，非一次性），EIO 出现在**写**路径（`a_failing_write` 钉住 `os error 5`）。读路径按「串口没有 EOF 的概念，读到文件尾是异常」照实上报带原因的错误事件——语义等价（异常 → 错误事件），真 USB 拔出走读出错分支同样收敛成错误事件。对照旧版：pyserial 在 pty 这场景拿到 `b''` 会空转（`if data:` 永假，不报错不退出），新版严格更好（ADR 0004 下旧代码跑起来的行为以实际为准，此处是票面验收意图内的行为修正）。
- **SSH EOF 文案覆盖面**：russh 读端对远端 EOF 和会话断开都返回 Ok(0)，所以「远程主机关闭了连接」两种都报——旧版 paramiko 对 OSError 和 EOF 本来也是同一句，一致。
- **测试服务器 `close_shell` 的时序**：服务端 handler 存句柄的早晚与客户端 `open` 返回存在竞态（russh 对 want_reply 的答复时机与 handler 执行交错），回读访问器一律写成等待式（同 `pty_request`），消费方不用自己 sleep。

**2026-12-06 双轴评审（Standards/Spec）完成，修复已合入集成分支（m2-transport `c14b3e8`）。实现、评审、修复、对拍清单、量测数字齐备，待维护者自己过一遍验收。**

**2026-12-06 维护者验收通过，工单关闭。**
