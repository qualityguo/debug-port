# 04: connect 只改串口参数（目标不变）时，已连接的页面不重连

**Type:** bug
**Status:** needs-triage

Spec: `.scratch/panel-create-draft/spec.md`（票 02 落地前的附带发现）

## 现象

已连接的收发页，调 `connect { page, baud: 9600, open: true }`（不带 device，或带同一个 device）：回答 `ok`、页面仍是 `open`，但连接**没有重建**——监听 `pages_changed` 零事件；新波特率存进了页面，要到下次断开再连才生效。

对照：显式 `connect { open: false }` 再 `connect { baud, open: true }`，收到 closed → connecting → open 三条事件，重连成立。

实测环境：e2e 夹具（send-receive-pty）+ PTY 调试机，2026-12-17。临时实验文件已删，没留脚本。

## 根因（`crates/dbg-app/src/page.rs` 的 `PageSession::connect`）

```rust
let changed = refilled && current != before;
if self.is_open() && (need_switch || changed) {
    self.disconnect(); // 换设备/换目标先断开旧连接
}
```

`before` / `current` 都是 `current_device()`——串口只返回设备路径，网络三种返回 `host:port`。只改波特率、数据位等时 `refilled` 为真，但目标串没变，`changed` 为假，于是不断开；随后 `is_busy() == params.open`，也不 toggle。函数头与 `refill_send_receive` / `SerialParams::apply` 的注释都写着「动了且连接开着，调用方先断旧连接」——代码只对「目标变了」成立。

## 影响

- 界面（票 02 的「改参数」）：走显式两步即可，不依赖这条。
- AI / MCP：对已连接的页面调 connect 换波特率，拿到 ok 但参数没生效——静默失败。
- 旧版对这种情况的行为没核对（旧代码不在本仓库）；按注释的意图应当重连。

## 修法候选

1. `refill_send_receive` 把「目标变了」和「参数变了」分开回报，`changed = 目标变了 || 参数变了`。注意网络三型现在是「给了 host 就算动」，要改成按值比较，免得幂等的 connect（AI 常用同样的参数确保连着）引起无谓重连。
2. 不改核心：接口文档写明「只改参数要显式断开再连」，界面照此实现。

## Comments
