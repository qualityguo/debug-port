# 06: OSC 3008 命令帧解析 + 等待判定纯状态机

**What to build:** OSC 3008 命令帧解析与等待判定搬进 `dbg-core`。等待判定写成纯状态机，喂文本和时间就能测（M1 关卡原话）：轮询循环、`send` 的排空与记忆预填、MCP 工具壳是 M5 的事，这里只做判定本体。解析层：起始/结束标记（ST 和 BEL 两种终止）、参数键值、记忆集合（uuid 防旧帧重复认领，上限 1024 清空）。判定层照旧版 `_gui_wait` 的次序：发送后 1.5 秒宽限期内认领起始帧（`type=command`）；帧开着时不做 idle 停稳；正则 pattern 命中提前返回；帧结束是权威边界，给 exit 退出码；超时带末尾 1500 字符的 `recent_tail`。

**Blocked by:** 05 (帧文本的清洗用清洗器).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M1 清单里的「OSC 3008 命令帧解析与等待判定」，行为常量见附录 A.3。

- [ ] 附录 B.4 向量 1–7：完整命令帧解析出两标记、起始 `type=command`/`start=abc-123`、结束 `end=abc-123`/`exit=success`、无 `type` 的标记不认领、BEL 终止同样解析、记忆收起始与结束 uuid、无 OSC 的文本不影响记忆。
- [ ] 等待状态机喂 `(文本块, 时刻)` 可测：宽限期内认领起始帧；帧结束返回 exit 与帧文本（清洗过）；正则命中提前返回（帧开着带 note）；宽限期过仍无帧起始回退 pattern/idle 老路；idle 停稳判定（帧开着不判）；超时带 `recent_tail`。
- [ ] 附录 C 第 3 条的行为修正：字面量模式在帧结束时按帧文本子串判断（旧版返回未命中）；字面量在累计文本里出现仍提前命中（旧版行为保留）。
- [ ] `send_and_wait` 的 pattern=None 路径：帧结束即命中（`frame_success_on_end`）；pattern 与 idle 都没有时报错。
- [ ] 记忆集合超 1024 清空；整段重扫幂等（认领过/见过的 uuid 不重复认领）。
- [ ] `just check` 全绿。

## Notes

- 以旧代码的实际行为为准（ADR 0004）：`_gui_wait` 逐行对照，包括「帧结束返回时结束 uuid 不再记入记忆」「超时时帧还开着，返回带 note，下次调用靠记忆跳过本帧」这两处不直观的细节。
- 时间是注入的（调用方传时刻），状态机自己不看钟，测试才测得稳。
- 正则 pattern 用 `regex` crate（新依赖，记进 Comments）；帧标记扫描手写（模式简单，不值得引依赖）。
- 帧文本的清洗复用 05 的字符级清洗器（旧版 `_frame_result` 调 `_clean_text`）。
