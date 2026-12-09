# 4: ADR 0003 回写：令牌实际走查询串（C-ADR）

**Status:** resolved（2026-12-09 回写已落，本票留档走查来源）

**Spec:** `.scratch/arch-deepening/spec.md`（决定 4）

**What to build:** 架构走查发现 ADR 0003 规则 2 的条文与实现不符（ADR 写令牌在 `#` 片段「不会随请求发出」，实际 WS 握手走 `/ws?token=`，会随握手发出），已回写 ADR 而非改实现——实现是对的（浏览器 WebSocket API 发不了自定义头、片段进不了握手请求，查询串是唯一可行位；兜底靠回环绑定 + Origin/Host 校验），条文错了。

## 已落（2026-12-09）

- `docs/adr/0003-local-interface-security.md` 规则 2 改写为：界面地址令牌在 `#` 片段（片段不随请求发出）；WS 握手令牌在查询串（`/ws?token=令牌`），随握手发出，兜底靠规则 1、3。
- 实现零改动：`local_interface.rs`（:6 注释、:234 校验）与 `ui/src/protocol/connection.ts`（:83）照旧。

## Acceptance

- [x] ADR 0003 条文与实现一致，且记录了「为何放弃片段方案」的因果（WebSocket API 限制），未来走查不再把它当未决问题。
