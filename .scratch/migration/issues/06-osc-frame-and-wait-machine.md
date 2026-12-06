# 06: OSC 3008 命令帧解析 + 等待判定纯状态机

**What to build:** OSC 3008 命令帧解析与等待判定搬进 `dbg-core`。等待判定写成纯状态机，喂文本和时间就能测（M1 关卡原话）：轮询循环、`send` 的排空与记忆预填、MCP 工具壳是 M5 的事，这里只做判定本体。解析层：起始/结束标记（ST 和 BEL 两种终止）、参数键值、记忆集合（uuid 防旧帧重复认领，上限 1024 清空）。判定层照旧版 `_gui_wait` 的次序：发送后 1.5 秒宽限期内认领起始帧（`type=command`）；帧开着时不做 idle 停稳；正则 pattern 命中提前返回；帧结束是权威边界，给 exit 退出码；超时带末尾 1500 字符的 `recent_tail`。

**Blocked by:** 05 (帧文本的清洗用清洗器).

**Status:** resolved

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M1 清单里的「OSC 3008 命令帧解析与等待判定」，行为常量见附录 A.3。

- [x] 附录 B.4 向量 1–7：完整命令帧解析出两标记、起始 `type=command`/`start=abc-123`、结束 `end=abc-123`/`exit=success`、无 `type` 的标记不认领、BEL 终止同样解析、记忆收起始与结束 uuid、无 OSC 的文本不影响记忆。
- [x] 等待状态机喂 `(文本块, 时刻)` 可测：宽限期内认领起始帧；帧结束返回 exit 与帧文本（清洗过）；正则命中提前返回（帧开着带 note）；宽限期过仍无帧起始回退 pattern/idle 老路；idle 停稳判定（帧开着不判）；超时带 `recent_tail`。
- [x] 附录 C 第 3 条的行为修正：字面量模式在帧结束时按帧文本子串判断（旧版返回未命中）；字面量在累计文本里出现仍提前命中（旧版行为保留）。
- [x] `send_and_wait` 的 pattern=None 路径：帧结束即命中（`frame_success_on_end`）；pattern 与 idle 都没有时报错。
- [x] 记忆集合超 1024 清空；整段重扫幂等（认领过/见过的 uuid 不重复认领）。
- [x] `just check` 全绿。

## Notes

- 以旧代码的实际行为为准（ADR 0004）：`_gui_wait` 逐行对照，包括「帧结束返回时结束 uuid 不再记入记忆」「超时时帧还开着，返回带 note，下次调用靠记忆跳过本帧」这两处不直观的细节。
- 时间是注入的（调用方传时刻），状态机自己不看钟，测试才测得稳。
- 正则 pattern 用 `regex` crate（新依赖，记进 Comments）；帧标记扫描手写（模式简单，不值得引依赖）。
- 帧文本的清洗复用 05 的字符级清洗器（旧版 `_frame_result` 调 `_clean_text`）。

## Comments

**2026-12-06 双轴评审修复。** Spec/Standards 两轴合起来的四处，全部落地：

- **第 4 处钉住的行为分歧**（评审抓到）：旧版字面量分支提前命中**从不带 note**（note 只在正则分支），我原先一视同仁——已改成 note 只给正则命中（ADR 0004 照搬），补测试 `a_literal_hit_still_returns_early_but_never_carries_a_note` 钉住；「字面量在累计文本里出现仍提前命中」也由这条覆盖（票面验收项原先只有实现没测试）。
- `Marker::uid()` 抽出（feed 和 memorize_in_text 共用 start-or-end 语义）。
- **旧版 `bytes` 字段的归属**：PatternHit/IdleSettled 的 `bytes` = `len(text.encode())`，text 是原始文本所以等于 `text.len()`，M5 转 JSON 时派生，不进结构体；`FrameResult.bytes` 保留字段（text 是清洗过的，字节数派生不出来）。
- 记忆清空时机：旧版每次调用入口查，新版逐次插入查（超 1024 即清），单次调用内可超限的旧行为不同，良性，披露于此。

**2026-12-06 实现完成，待 code-review。** `osc.rs` 三块：`scan_markers`（手写扫描，等价旧版 `_OSC3008_RE`，含「悬着不算完整标记」的语义）、`FrameMemory`（每连接一份的 uuid 记忆，等价旧版模块级 `_FRAME_SEEN`，M5 层持有）、`WaitMachine`（判定本体，喂 `(文本, 时刻, 记忆)`）。正则用 `regex` crate（05 先进来的 dev 依赖转正），编译时加 `(?m)` 对齐旧版 `re.M`，原始写法留作超时提示。

21 条测试。移植时钉住的三处旧行为（都不直观，但 ADR 0004）：

- **同一次收到完整帧不当场返回**：起始 uuid 认领后立刻入记忆，同一个扫描循环走到结束标记时 `uid not in seen` 已不成立，要等下一轮轮询整段重扫（`elif adopted is not None` 分支）才返回。测试 `start_and_end_in_one_chunk_still_returns_the_frame` 钉住这个节拍。
- **C#3 的真正触发路径**：帧输出和 END 同一轮到达时，帧结束分支先于 pattern 分支返回，旧版此刻 rx=None 判「未命中」——同 chunk 一起到反而逃过 bug（pattern 分支先行命中）。测试按正确路径摆（START 先到一轮）。
- **超时后过点的数据不再收**：旧版循环顶先查超时，`recent_tail` 只有上一轮的内容。测试 `data_arriving_at_or_after_the_deadline_is_not_processed` 钉住。

另：`(?!)x` 是 Python look-ahead 语法，Rust regex 不支持——旧版拿它当「永不匹配」的内部占位，新版用 `Pattern::Never` 表达，超时提示的显示名保留 `(?!)x` 对齐旧文案。

**2026-12-06 状态对齐：实现与双轴评审均已完成（各票的评审修复提交见 git log），此前 Status 停在 ready-for-agent 是流程漏翻，不是欠工作。待维护者验收。**

**2026-12-06 维护者验收通过，工单关闭。**
