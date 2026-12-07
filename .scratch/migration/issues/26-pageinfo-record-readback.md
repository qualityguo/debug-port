# 26: PageInfo 读回 recording/send_file 状态

**What to build:** 与票 25 给 `send_text` 立的读回同性质：`PageInfo` 缺记录/数据源状态字段，刷新后核心仍在记录、数据源仍挂着，但界面勾选框不知道——勾选框说谎；再勾会撞「已在记录中」。核心把状态带回 `PageInfo`（wire 字段命名贴 `send_text` 先例），外壳如实渲染。

**Blocked by:** None (interfaces and pages are on main).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md` User Stories 30–33、44–45、56–57。缺口现场：票 22 `## Comments` 第 10 条（2026-12-07 实现）。字段与测试的样式先例：票 25 的 `PageInfo.send_text`（`page_session::send_text_is_page_state_readable_back_after_an_ai_send`）。

- [ ] `PageInfo` 带记录中/数据源路径状态（wire 命名贴先例），接缝 1 测试：勾选记录/选数据源后 `pages` 回来如实
- [ ] 刷新后勾选框如实：核心在记录 → 勾着且路径可见；挂着数据源 → 勾着；场景各一条
- [ ] 再勾语义：已在记录中时勾选框如实为勾，不触发「已在记录中」报错；取消流程照旧
- [ ] `just check` 全绿

## Notes

- 2026-12-08 M4 双轴评审（Spec 轴）建议 M5 前落：刷新后「勾选框说谎」是人核对 AI 行为时的信任缺口。
- 范围归 M5 开工时一并排；不阻塞 m4-gate 已收口的四道关卡（对齐清单无此条，票 22 的「路径保留」条已过）。
