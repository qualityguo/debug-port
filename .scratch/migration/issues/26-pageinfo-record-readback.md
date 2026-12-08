# 26: PageInfo 读回 recording/send_file 状态

**What to build:** 与票 25 给 `send_text` 立的读回同性质：`PageInfo` 缺记录/数据源状态字段，刷新后核心仍在记录、数据源仍挂着，但界面勾选框不知道——勾选框说谎；再勾会撞「已在记录中」。核心把状态带回 `PageInfo`（wire 字段命名贴 `send_text` 先例），外壳如实渲染。

**Blocked by:** None (interfaces and pages are on main).

**Status:** resolved（2026-12-08 维护者验收）

**Spec:** `.scratch/migration/spec.md` User Stories 30–33、44–45、56–57。缺口现场：票 22 `## Comments` 第 10 条（2026-12-07 实现）。字段与测试的样式先例：票 25 的 `PageInfo.send_text`（`page_session::send_text_is_page_state_readable_back_after_an_ai_send`）。

- [x] `PageInfo` 带记录中/数据源路径状态（wire 命名贴先例），接缝 1 测试：勾选记录/选数据源后 `pages` 回来如实
- [x] 刷新后勾选框如实：核心在记录 → 勾着且路径可见；挂着数据源 → 勾着；场景各一条
- [x] 再勾语义：已在记录中时勾选框如实为勾，不触发「已在记录中」报错；取消流程照旧
- [x] `just check` 全绿

## Notes

- 2026-12-08 M4 双轴评审（Spec 轴）建议 M5 前落：刷新后「勾选框说谎」是人核对 AI 行为时的信任缺口。
- 范围归 M5 开工时一并排；不阻塞 m4-gate 已收口的四道关卡（对齐清单无此条，票 22 的「路径保留」条已过）。

## Comments

**2026-12-08 实现（代理，worktree m5-26-pageinfo，基于 m5-integration 5dfbba9，完工前并回 afe36c1）。** Checklist 逐条落点，提交按 TDD 红-绿小步走（f9fdaff → e84079a，共 2 个行为提交）。

1. **wire 两个开关字段**（f9fdaff）：`PageInfo` 增 `recording: bool`（核心在记录：收发页 `SendReceive::recording()`、终端页 `terminal_record.is_some()`）与 `send_file: bool`（文件数据源开着，终端页恒 false），命名贴票 25 `send_text` 先例（snake_case 布尔，`serde(default)` 旧外壳兼容）。路径复用现成的 `selected_path`（记录与数据源在核心本就是同一份选中状态，票 15）——「勾着且路径可见」不需要新字段。生成物经 `just gen-types` 刷新（`ui/src/generated/PageInfo.ts`）。
2. **接缝测试两条**（`crates/dbg-app/tests/page_session.rs`，名字贴先例风格）：`record_and_send_file_state_is_readable_back_through_pages` 走全路径——没开时两开关 false、勾记录后 `recording` 如实且 `selected_path` 带回路径、挂数据源后 `send_file` 如实且记录不受影响、停记录/关数据源各自回落互不牵连；`terminal_recording_is_readable_back_through_pages` 钉终端页 recording 与 send_file 恒 false。红（E0061/E0609）确认后落实现，`page_session` 63 条全绿。
3. **界面绑定**（e84079a）：收发页「记录」「文件数据源」两个勾选框与终端页「记录」勾选框各自绑定轮询回来的 `page.recording` / `page.send_file`——只在页面状态变化的沿上对齐（微任务里 setState，贴现有 lint 约定），流程里的乐观更新（对话框保存才勾上、失败弹回）不受影响：轮询值反映的已是操作后的真相，不会闪。票 22 Comments 第 10 条描述的「刷新后说谎」整段换掉。
4. **场景三条**（`ui/e2e/record.spec.ts` 新增「刷新后的勾选框如实」「终端页记录刷新」两个 describe）：刷新后核心在记录 → 勾选框如实勾着、状态栏无「已在记录中」，取消流程照旧（提示「记录已停止」），再勾选对话框如实带着原路径、保存即开不撞「已在记录中，先停止记录」；刷新后数据源挂着 → 勾着且发送照旧取文件原始字节（DE AD）；终端页刷新后记录勾选框如实。红-绿有据：暂存掉界面绑定跑新场景两条失败（勾选框说谎复现），恢复后三条全过。
5. **门禁**：`CARGO_INCREMENTAL=0 just check` 全绿（cargo 全套件 ok、vitest 113、e2e 59）。备注：全量并行跑时见过两处偶发（`the_display_log_pushes_two_million…` 推来 0 字节、`sr.spec.ts` 字符集场景 RX 一句没等到），单跑与复跑均绿、与本票改动无关，判定为负载下的偶发；另按票 22 Comments 第 11 条的共享 target 坑，e2e 前 `touch build.rs` 强制重嵌 dist。
6. 完工前并回 m5-integration 新 tip（afe36c1，票 27 落地），合并后 clippy `-D warnings` 与 dbg-app/dbg-mcp 测试复跑无失败。
