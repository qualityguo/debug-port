# 10: 串口完整参数 + 枚举 + M2 收口

**What to build:** 串口连接补全旧版收发页/终端页的完整参数（ADR 0004，三处拷贝的并集）：数据位 5/6/7/8、校验 无/偶/奇、停止位 1/2、流控 无/硬件 RTS-CTS/软件 XON-XOFF。串口枚举：设备名 + 可得的描述信息（页面的「设备  描述」格式化是 M4 的事）。串口独占与否定案——M0 在串口代码里挂着注释留给 M2 定：旧版 pyserial 默认不独占，沿用。M2 收口：抽象对照三处拷贝并集逐项对拍，两道关卡确认。

**Blocked by:** 08 (连接抽象的事件面), 09 (TCP Client / TCP Server / UDP 三种网络连接).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M2 一节，测试走接缝 4。

- [ ] 全参数进串口 Spec 并设进 serialport 的 builder；打开失败（设备不存在）照旧报错
- [ ] 停止位 1.5 照旧版 Linux 的实际行为：pyserial 在 POSIX 上把 1.5 当 2 处理（源码注释「there is no POSIX support for 1.5」），不报错；新版照此映射，差异写进代码注释
- [ ] 伪终端回环在完整参数下收发不变（PTY 不校验参数，测的是「能设、打开成功、字节照走」）
- [ ] 串口枚举：返回设备名 + 描述信息（USB 设备带上 product/manufacturer 一类可得的信息）；无串口的机器返回空列表不炸
- [ ] 独占与否定案写进代码：照旧版不独占，注释里写明依据
- [ ] M2 关卡一：TCP/UDP 回环测试全绿
- [ ] M2 关卡二：伪终端回环测试全绿（含拔出替身 → 错误事件）
- [ ] 并集对拍清单：NetManager 四种信号 × 三种模式、SerialWorker 读写错误、SshWorker established / resize / 远端关闭，逐项对上传输层测试；清单落在本票 Comments
- [ ] `just measure` 复跑不退化；`just check` 全绿

## Notes

- serialport 的停止位枚举只有 1/2，没有 1.5——正好和旧版在 Linux 上的实际行为（1.5 按 2 处理）对齐，不算搬丢。旧界面下拉框里的「1.5」要不要在新界面保留，M4 定。
- 波特率、数据位等参数在伪终端上不产生可观察行为，参数测试的断言只有「能设置、打开成功」；协议路径由回环测试覆盖。真 USB 串口的参数生效由维护者在日常机上验，问题当普通缺陷修。
- 串口拔出在 CI 里测不到真 USB 拔插：伪终端主端关闭产生的 EIO 是它的替身（方案第 7 节的既定手段）。
- 指令页（protocol_page）复用收发页的 SerialWorker / NetManager，对并集无新增，对拍清单里注明即可。
- 本机 IPv4 地址枚举（旧版 `local_addresses`，127. 排最后）不在 M2：M3 跟「枚举本机地址」接口方法一起落，引 getifaddrs 一类依赖时按附录 D 记选型。
