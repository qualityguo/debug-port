# 09: TCP Client / TCP Server / UDP 三种网络连接

**What to build:** 旧版 NetManager 的三种网络模式搬进传输层（ADR 0004），挂在 08 的事件面上。TCP Server：监听（0.0.0.0 或指定地址，listen 失败在打开时同步报错）、客户端列表（"ip:port"，连上/断开发变化事件）、断开指定客户端（空串 = 全部）。TCP Client：唯一的异步建立——打开立即返回，握手成功发已建立事件（页面的「连接中…」态靠它），远端关闭发「远程主机关闭了连接」错误事件。UDP：绑定成功即建立，数据报按条收、带发送方对端，单报上限 65536，往目标 "ip:port" 发。写目标语义照旧版：Server 发指定客户端或全部（没有客户端 = 没发出去），UDP 目标非法 = 没发出去。

**Blocked by:** 08 (连接抽象的事件面).

**Status:** resolved

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M2 一节，测试走接缝 4。

- [x] TCP 回环：client 连 server，双向字节一致；对端标签正确（server 侧每个分片带客户端 "ip:port"，client 侧不带）
- [x] 客户端列表：连上、断开各发一次变化事件，列表是存活客户端的 "ip:port"；主动断开指定客户端生效、空串断开全部、断不存在的对端不出错
- [x] 写目标：发指定客户端只有它收到；发全部所有客户端收到；没有客户端时不吃掉数据也不算发送成功（旧版返回 0 的语义）
- [x] TCP Client：握手成功出已建立事件；连不存在的端口出错收场不挂死（旧测试连 127.0.0.1:1 制造失败的做法）；远端关闭出「远程主机关闭了连接」
- [x] UDP 回环：绑定后每条数据报带 sender 对端原样到达；往 "ip:port" 发的数据报原样到达；非法目标不算发送成功
- [x] listen / bind 失败在打开时同步报错，错误信息可读（旧版 errorString，兜底「监听失败」「绑定失败」的语义）
- [x] `just check` 全绿

## Notes

- 对端一律 "ip:port" 字符串，格式与旧版一致；UDP 发送目标也是这个格式（旧版 rpartition(":") 解析），M3 接口层照搬。
- UDP、TCP Server 都是打开返回即已建立（bind / listen 成功）；TCP Client 是唯一异步建立的种类。
- TCP Client 连接不加人工超时：旧版 connectToHost 没有超时，靠系统报错；SSH 的 10 秒超时是旧版 SshWorker 自己的参数，不外推到网络三种。
- 主动关闭期间的错误抑制沿用 08 的规则；server 的某个客户端断开只更新列表，不算连接的错误（旧版 `_on_client_disconnected` 只对 client 模式发致命错误）。
- 旧测试的对拍来源：`test_debug_assistant.py` 的 TCP 回环（两实例一 Server 一 Client 互发，验证实例独立）和 UDP 打开两条断言，在这张票的测试里逐条对上（方案附录 A.1）。

## Comments

**2026-12-06 实现完成，待 code-review。** 七步小提交，接缝 4 新增 15 条网络回环测试（`net_loopback.rs`），接缝 1 新增 2 条 TCP Client 页面测试；原有串口 7 条、SSH 6 条、接缝 1 的 29 条原样全绿，`just check` 全绿。

落点：

- `dbg-transport/src/net.rs`——三种网络连接，net.py 的语义逐条照搬：UDP（`open_udp`/`udp_pump`/`udp_send`，单报 65536，空数据报跳过——旧版 `if dg.data():`）；TCP Server（accept 循环 + 每客户端一个读写任务，读端分片带 "ip:port"，写经各客户端的发送队列递进去——旧版 `sock.write` 的缓冲语义；客户端 EOF/出错只摘列表，不算连接的错误）；TCP Client（会话任务连上后装发送队列、发 `Established`，EOF 报「远程主机关闭了连接」——旧版只有 client 模式把远端断开当致命错误；连接无人工超时，照旧版 connectToHost）。
- `dbg-transport/src/lib.rs`——`Spec` 加 `TcpServer`/`TcpClient`/`Udp`（共用 `NetSpec { host, port }`，""/"0.0.0.0" 照旧版归一成 AnyIPv4）；`ConnectError` 加 `Listen`/`Bind`（「监听失败：」「绑定失败：」前缀 + 系统报错，打开时同步返回）；`send` 加 `peer: Option<&Peer>` 参数；`disconnect_client(None=全部/Some=指定)` 控制操作；主动关闭踢光 server 客户端（旧版 stop() 逐个 disconnectFromHost）。
- `dbg-app/src/core.rs`——连接守护接上 `Established`（见定案一）；`describe` 补 tcp-server/tcp-client/udp；`ClientsChanged` 空臂留 M3。
- `dbg-transport/tests/net_loopback.rs`——接缝 4：板子那一头由 tokio 的 `TcpStream`/`TcpListener`/`UdpSocket` 充当；旧测试的 probe 探端口做法照搬（bind :0 再让给业务）。

两个定案：

- **`BoardOpen` 时机**：TCP Client 推迟到 `Established`，其余四种照旧打开返回即发。理由：页面的「已连接」（writer 有没有）必须和真实连通一致——握手没完成时页面挂在「连接中…」，`send` 落空；要是打开就发，连不上的页面会短暂「已连接」，字节悄悄消失。接缝 1 两条测试钉住两头：黑洞地址的页面一直不算连接上、send 落空；连上之后字节经连接到得了板子。
- **`ClientsChanged` 载荷**：保持全量列表。理由：照旧版 `clients_changed(list)`，M3 客户端栏整表拿去填就行；没有增量语义的硬理由（列表规模是几个客户端），顺序用插入序对齐旧版 dict。连上、断开、被踢各发一次，踢不存在的对端不报。

提交列表（`m2/09`，基于 10d0f33）：

- `9bf0109` UDP：绑定成功即建立，数据报带 sender 对端一条条收，往 "ip:port" 发
- `944a18d` TCP Server：监听、客户端列表、写目标、踢客户端
- `95463b3` TCP Client：打开立即返回，握手成功出已建立，远端关闭出旧文案
- `214368d` 核心守护接上已建立：TCP Client 连上了才告诉核心
- `6c55c51` 旧测试对拍补齐：两连接 TCP 回环互发、UDP 关闭断开
- `1aae621` clippy：accept 循环写成 while let，测试里冗余的 matches! 改 is_err
- `6db5828` 连接被重置也是「远端关闭」：ECONNRESET/EPIPE 归旧文案（SO_LINGER 0 制造 RST 的测试钉住）

对拍与偏离，各一句话：

- **`send` 带上了 `peer` 参数**（08 的 `send(data)` 签名变了）：写目标语义是这张票的，串口、SSH 不认识对端、带了也发往唯一的对端；M3 的 UDP/Server 发送直接用这个参数。
- **「没得发」返回 `Err` 但不发错误事件**（server 没有客户端、UDP 目标非法或没带、TCP Client 还没连上）：连接没废，旧版此时 `write` 返回 0、页面拿 0 就知道没发出去；连接废了的写失败仍是 `Err` + 错误事件收尾（08 语义）。
- **网络的写是「交出去了」不算「冲出去了」**：server 进各客户端的发送队列、TCP Client 进会话任务的队列（旧版 sock.write 的缓冲语义），客户端死活由读路径发现、变成列表变化；「写满冲出去才算成功」只对串口、SSH 成立（08 原样保留）。
- **server 客户端的读写错误一律只更新列表**：Qt 实测把这类错误归 `RemoteHostClosedError`（`_on_socket_error` 静默、列表照常更新），照实际行为收敛。
- **UDP 读错误上报并收尾**：旧版 QUdpSocket 的 errorOccurred 没接、错误被吞，但读废了的套接字只会一直空转，按 08 的读规则明说更好。
- **accept 失败静默停住**：旧版没接 QTcpServer 的 acceptError，照搬（已连上的客户端照常干活）。
- **踢客户端直接关套接字**：排队没发完的字节不保证送达（旧版 disconnectFromHost 会先冲缓冲）——踢人不用讲究。
- **写目标照旧版原话**：指定的对端不在列表里时发全部（`[clients[peer]] if peer in clients else list(clients.values())`，空串也走全部）——UI 调用方永远给活客户端或空串，这个分支到不了，照搬只为对拍一致。
- **死端口测试修正了 08 合同的一处误读**：致命错误是事件流的最后一个事件，但 `recv` 不返回 `None`（句柄还攥着事件流发送的一端），主动关掉之后才收尾——测试里先 close 再断言 None。
- **TCP Client 的连接被重置也算「远端关闭」**：旧版 Qt 把 ECONNRESET/EPIPE 归 RemoteHostClosedError（静默后由 disconnected 发同一句旧文案），这里同样归旧文案；别的错误带原因收尾。SO_LINGER 0 制造 RST 有一条测试钉住。
- **UDP 空数据报跳过**：旧版 `if dg.data():` 的原话。

**2026-12-06 评审修正：上面「server 客户端的读写错误一律只更新列表」这条偏离记录失准，补全。** 它只对断开类错误成立。核旧版 `_on_socket_error`（net.py 142–150）：server 模式的客户端套接字也接了它，里面分两路——Qt 归 `RemoteHostClosedError` 的静默返回（远端正常关闭由 disconnected 分支处理）；其余错误只要 `errorString()` 非空就 emit 致命 `error_occurred`，页面 `on_net_error` 收到就 `close_net()` 关掉整条连接。照实补记：

- 旧版：RST/EOF 断开类静默移除、只更新列表（server 模式）；非 RST 的客户端错误是致命错误，页面关整条连接。原记录「Qt 实测归 RemoteHostClosedError」覆盖的只是断开类。
- 新版：一切客户端读写错误都降为列表更新（摘掉、报变化），server 连接本身不废。
- 这是真实的行为分歧，方向是新版比旧版宽：一个客户端的错误不会再拖死整个 server 连接。按 GBK 0x80 分歧的先例（方案第 10 节第 14 条，26d40d7）记入第 10 节第 15 条，待确认。
- 测试覆盖：断开类路径有测试钉住（远端关闭、SO_LINGER 0 制造 RST）；非 RST 路径 CI 造不出，没有测试。
- 本次只补记录和文档，不改行为。

**2026-12-06 双轴评审（Standards/Spec）完成，修复已合入集成分支（m2-transport `c14b3e8`）。实现、评审、修复、对拍清单、量测数字齐备，待维护者自己过一遍验收。**

**2026-12-06 维护者验收通过，工单关闭。**

**2026-12-06 维护者追认第 15 条**（server 客户端的非断开错误不再致命）：分歧落档方案第 10 节，维持新版语义。本票关闭。
