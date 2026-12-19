# 04: connect 只改串口参数（目标不变）时，已连接的页面不重连

**Type:** bug
**Status:** resolved（2026-12-19，按修法一落地）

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

- **2026-12-19 实现（修法一）**：`refill_send_receive` 的「动没动」拆成两半分开回报——新类型 `Refilled { target, serial_params }`（page.rs），`connect` 改判 `changed = refilled.changed()`，不再拿 `current_device()` 字符串重新推导（旧推导只认「目标变」，串口五参数天生不在目标串里，这正是根因）。顺带修了票面点名的坑：网络 host 原先「给了就算变」（page.rs refill 的 host 分支无比较），改按值比较——幂等的 connect（AI 常用来「确保连着」）不会惹出无谓重连；串口侧 `SerialParams::apply` 本来就按值比，零改动。终端页的凭据照旧「下次打开才生效」（M0 语义，显式写进 refill 注释）。
- **测试（先红后绿）**：`page.rs` 单测三张——`connect_changing_only_serial_params_reopens_an_open_page`（本票场景，修复前红：会话还挂着旧连接）、`connect_with_unchanged_serial_params_leaves_an_open_page_connected`（幂等守卫）、`connect_network_target_compares_by_value_not_by_presence`（host/port 同值不拆、真变才重连）。缝是既有的 `core::test_handle` + 私有字段直摆 `Phase::Open`，判据 `is_open()`。
- **集成层为什么不用 pages_changed 钉**：单条 connect 里断开+重连一气呵成，清单指纹（`(key, state, reason, clients)`，core.rs:1965）前后不变 → 零事件（票面观察法只对显式两步成立）。重连决策的实证在单测层；断开路径本身有既有集成测试（换设备先断开）共用。
- **验收**：`cargo test -p dbg-app` 全绿（lib 68 + page_session 66 等）；tsc/eslint/vitest/playwright 见票务清账提交。

