# 09: TCP Client / TCP Server / UDP 三种网络连接

**What to build:** 旧版 NetManager 的三种网络模式搬进传输层（ADR 0004），挂在 08 的事件面上。TCP Server：监听（0.0.0.0 或指定地址，listen 失败在打开时同步报错）、客户端列表（"ip:port"，连上/断开发变化事件）、断开指定客户端（空串 = 全部）。TCP Client：唯一的异步建立——打开立即返回，握手成功发已建立事件（页面的「连接中…」态靠它），远端关闭发「远程主机关闭了连接」错误事件。UDP：绑定成功即建立，数据报按条收、带发送方对端，单报上限 65536，往目标 "ip:port" 发。写目标语义照旧版：Server 发指定客户端或全部（没有客户端 = 没发出去），UDP 目标非法 = 没发出去。

**Blocked by:** 08 (连接抽象的事件面).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M2 一节，测试走接缝 4。

- [ ] TCP 回环：client 连 server，双向字节一致；对端标签正确（server 侧每个分片带客户端 "ip:port"，client 侧不带）
- [ ] 客户端列表：连上、断开各发一次变化事件，列表是存活客户端的 "ip:port"；主动断开指定客户端生效、空串断开全部、断不存在的对端不出错
- [ ] 写目标：发指定客户端只有它收到；发全部所有客户端收到；没有客户端时不吃掉数据也不算发送成功（旧版返回 0 的语义）
- [ ] TCP Client：握手成功出已建立事件；连不存在的端口出错收场不挂死（旧测试连 127.0.0.1:1 制造失败的做法）；远端关闭出「远程主机关闭了连接」
- [ ] UDP 回环：绑定后每条数据报带 sender 对端原样到达；往 "ip:port" 发的数据报原样到达；非法目标不算发送成功
- [ ] listen / bind 失败在打开时同步报错，错误信息可读（旧版 errorString，兜底「监听失败」「绑定失败」的语义）
- [ ] `just check` 全绿

## Notes

- 对端一律 "ip:port" 字符串，格式与旧版一致；UDP 发送目标也是这个格式（旧版 rpartition(":") 解析），M3 接口层照搬。
- UDP、TCP Server 都是打开返回即已建立（bind / listen 成功）；TCP Client 是唯一异步建立的种类。
- TCP Client 连接不加人工超时：旧版 connectToHost 没有超时，靠系统报错；SSH 的 10 秒超时是旧版 SshWorker 自己的参数，不外推到网络三种。
- 主动关闭期间的错误抑制沿用 08 的规则；server 的某个客户端断开只更新列表，不算连接的错误（旧版 `_on_client_disconnected` 只对 client 模式发致命错误）。
- 旧测试的对拍来源：`test_debug_assistant.py` 的 TCP 回环（两实例一 Server 一 Client 互发，验证实例独立）和 UDP 打开两条断言，在这张票的测试里逐条对上（方案附录 A.1）。
