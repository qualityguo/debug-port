# 1: MCP 启动时一次性绑定实例，实例换了永远连旧地址

**Status:** resolved（2026-12-08 子代理）

## 现象（2026-12-08 实录）

`DebugPortMcp::connect_with_restart`（`crates/dbg-mcp/src/lib.rs`）只在 MCP 进程启动时跑一次 `discovery::find_alive`，把 `LocalClient` 存进 `client` 字段终身持有。之后实例换了（GUI 重启换了核心、`gui_restart` 拉起新实例、人工重启 GUI），MCP 仍连着旧地址：调用全部失败或 `transport_list` 空转，只能重启 MCP 进程自救。

**依赖**：`.scratch/zombie-instance-alive/issues/01-is-alive-counts-zombie-as-alive.md`（僵尸不算活着，重扫才不会被死实例骗住）。

## 修复方向

`call()`（以及 `transport_list` 等 `self.client` 的消费点）在客户端为 `None` 或调用报「连接层失败」（不是页面级业务错误）时：重扫 `find_alive`，换到第一个连得上的实例，更新 `client` 与 `gui_url`，本次调用用新客户端重试一次。注意：

- 换实例意味着 `frames`（帧记忆）里的页号可能整体错位——换成功后清空 `frames`，等价换目标重来；
- 业务错误（页面不存在、参数错）**不触发**重扫重试，避免掩盖真实错误；
- `transport_list` 的 `gui_url` 要随重绑更新。

## Acceptance

- [x] 实例地址换掉后（测试里：第一个实例停掉、起第二个写新发现文件），下一次 MCP 调用自动连上新实例并成功。
- [x] 换实例后 `frames` 被清空，`wait_for` 不拿旧实例的帧记忆误判。
- [x] 业务错误不触发重绑（测试：页面不存在报错原样返回，client 不动）。
- [x] `cargo test -p dbg-mcp` 全绿（现有 56 个不回退），workspace 测试不回退。

## Comments（2026-12-08 子代理）

**沿革（2026-12-11，票 single-instance）**：本票建立的重绑机制（「重扫目录连第一个活着的」）被 `.scratch/single-instance/spec.md` 指名连取代——MCP 的绑定目标启动时定死（默认 → `instance.json`，`DEBUG_PORT_INSTANCE` 给名 → `instance-<名字>.json`），连不上报「实例没起来」，绝不换实例；「换实例清帧记忆」的补偿随之下线。`rebind.rs`/`call_with_rebind` 已删除，集成接缝 `crates/dbg-mcp/tests/rebind.rs` 按新语义改写。

**改动文件**

- `crates/dbg-mcp/src/lib.rs`：
  - `client`/`gui_url` 两个字段收拢成私有结构 `Connection`，放进 `Arc<tokio::sync::RwLock<..>>` 拿内部可变性——公共 API 不动，`&self` 里也能换客户端。
  - 新增 `current_client()`（读锁克隆句柄，不占锁跨 await）和 `rebind()`（重扫 `find_alive` → 第一个连得上的实例：更新 client + `gui_url`，清空 `frames`；全连不上返回 `None`，现有连接原地不动）。
  - `call()`：client 为 `None` 时先 `rebind` 一次（实例可能晚于 MCP 才起来）；调用回来是**连接层失败**（error 恰为 `dbg_app::client::core_gone()` 那句，业务错误不长这样）时 `rebind` 并用新客户端把本次调用重试一次；重绑失败原样报连接失败。
  - `recv` 工具和 `wait.rs` 的 `recv_raw` 是不经 `call()` 的第二条读路径，同样接了「None→重扫、连接层失败→重绑+重试一次」。
  - `transport_list`：client 为 `None` 先 `rebind`；`gui_url` 改为输出时再读锁——前面的 `call` 可能已经重绑过。
  - `gui_restart` 的收尾 `exit` 改成直接用现客户端、尽力而为：不走会重绑的 `call()`，否则实例 A 死了会误把另一个活实例 B 的 `exit` 当收尾做掉。
- `crates/dbg-mcp/src/wait.rs`：`run_wait` 和 `send_and_wait` 的残留排空改为**先 `recv_raw` 再拿帧记忆的锁**——`recv_raw` 里可能重绑（要清空 `frames`），攥着记忆锁跨过去会死锁，记进去的也是旧实例的残留。
- `crates/dbg-mcp/src/lib.rs` 新增 `#[cfg(test)] mod tests`、`crates/dbg-mcp/tests/rebind.rs` 新增。

**测试证据（TDD：先红后绿）**

- `tests/rebind.rs` 2 个集成测试（真实例 + 内存管道，接缝同 `discovery.rs`）：
  - `after_the_bound_instance_dies_the_next_call_rebinds_to_the_new_one`：第一个实例停掉、第二个占坑后不重启 MCP，`transport_list` 的 `gui_url` 随重绑换到第二个实例的地址、`send gui:0` 通到新实例。实现前红（连接失败原样报错）。
  - `business_errors_do_not_rebind`：两个实例都在，绑第一个时 `send gui:0` 报「收发页未连接」（业务错误）原样返回，`gui_url` 仍是第一个实例——没跳槽。
  - lib 单元测试 `rebind_switches_instance_and_clears_frame_memory`：重绑后 `frames` 清空、`gui_url` 更新。
- `cargo test -p dbg-mcp`：56 → **59**（lib 8 → 9，新增 rebind 2 个），现有套件不回退；workspace `cargo test` 全绿；`cargo fmt --check`、`cargo clippy --workspace --all-targets -- -D warnings` 全过。

**取舍与已知限制**

- 连接层失败的判定复用 `LocalClient::core_gone()` 那句话，不在 `dbg-app` 里加新 API；代价是这句话改了判定就跟着断（两边同 crate 同步演进，可接受）。
- 实例死掉后的**第一次**调用要等满 `LocalClient` 的 30 秒 `CALL_TIMEOUT` 才判连接层失败、触发重绑——这是现有超时行为，不在本票范围；重绑一次后后续调用立即走新实例。若要快，得让 `LocalClient` 在写失败/读关闭时快速返回，属另一张票。
- 发现文件里的实例「活着但连不上」（addr 变了等）时 `rebind` 会逐个试连、跳过，最后原样报错——不会把好客户端换坏。
