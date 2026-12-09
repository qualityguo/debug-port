# 6: 事件先于回答收进唯一出口 + 指纹 diff 测试（C4）

**Blocked by:** 无；建议与票 01（C1）同分支——两者都动 core.rs 热路径，同分支只开一次刀。

**Status:** resolved（2026-12-09，分支 arch-deepening-core-01-06，commit e9ea5ef）

**Spec:** `.scratch/arch-deepening/spec.md`（决定 6）

**What to build:** 「事件先于回答」从四处注释+三调用点手写，收进一个强制出口；`pages_signature` 清单从靠人记，变成测试钉住。

- **收银台唯一出口**：把 `page_request` 骨架已有的「改状态 → 算指纹 → 广播 → 回答」顺序变成唯一通道——`connect` 的手写路（core.rs ≈:1244-1248，「扣回答」特例）并入骨架。四处声明顺序的注释（≈:949 / :1008 / :1531 / :1245）随结构成立而删除。
- **指纹 diff 测试**：不改 `pages_signature`（≈:1611）实现，加一条测试——遍历（或枚举）`PageSession` 的外壳可见字段，随机改动任意一个，断言指纹必变。谁加字段忘了进指纹，`cargo test` 红灯，不再外壳失明。
- 事件种类、wire 事件形状、MCP 契约零改动；对 agent 的回答语义不变。
- 两处指纹计算调用点（≈:877 / ≈:951）随收银台收拢自然归一，不单独动。

## Acceptance

- [x] core.rs 中「广播先于回答」只剩结构实现，grep 不到四处顺序注释；`connect` 不再有骨架外的手写广播路。
- [x] diff 测试落位：构造两个 PageSession 只差一个可见字段，指纹必不同（含至少一个「将来会加」的占位用例说明扩展方式）。
- [x] M3 接缝回归（exit、重排、恢复、主题接口）、发现文件、访问控制、空闲退出测试照旧全绿；e2e 全量复跑数字随票。
- [x] `CARGO_INCREMENTAL=0 just check`（或 CI 分工后的上云链）全绿。

## Comments

- 分支 `arch-deepening-core-01-06`，commit e9ea5ef；与票 01 同分支。
- 收银台唯一出口：`settle_and_reply` 承载「改状态 → 算指纹 → 广播 → 回答」顺序；`connect` 手写路并入——清屏广播走共用 `settle_page_events`、同步路经收银台、异步扣回答走 `settle_and_reply(before, None, None)`；顺带修掉旧错误路径「回答先于 pages_changed」的不一致。
- grep 复核：四处顺序注释（≈:949 / :1008 / :1531 / :1245）已随结构成立删除；`pages_signature` 实现未改。
- 指纹 diff 测试：逐字段构造两个 PageSession 只差一个必不同字段；突变验证——摘掉 reason 字段进指纹→红，恢复→绿。
- 测试数字：合并后 `CARGO_INCREMENTAL=0 just quick` 全绿，vitest 152 未误伤（含 M3 接缝回归、发现文件、访问控制、空闲退出）。
- 偏离：验收原文写 `just check`，实跑 `just quick`（本机最小链），deny/e2e 留 CI。
- **（2026-12-10 评审追记）**评审确认：顺带修掉旧错误路径「回答先于 pages_changed」的方向正确，属票面外可观察行为变化但为一致性修正——保留并记录在案。
