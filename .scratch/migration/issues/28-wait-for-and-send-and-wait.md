# 28: wait_for / send_and_wait：接上 OSC 3008 帧等待

**What to build:** 票 06 已把等待判定做成纯状态机（喂文本和时间就能测），本票把它接进 `dbg-mcp` 的 `wait_for` 与 `send_and_wait` 两个工具，语义照旧版 `_gui_wait`：发送后 1.5 秒宽限期内认领起始帧（`type=command`），帧开着时不做 idle 停稳；正则 pattern（`(?m)` 对齐 `re.M`）命中提前返回；帧结束是权威边界，带 exit 退出码；超时带末尾 1500 字符的 `recent_tail`。记忆集合（uuid 防旧帧重复认领，上限 1024 清空）照票 06 的解析层。行为修正一处（附录 C 第 3 条）：字面量模式和帧边界同生效——设备有 shell 集成时，帧输出里出现该字面量也按命中返回，不再因为「帧没结束」报未命中。回退路径照旧：宽限期内没见到命令帧起始 = 设备没有 shell 集成，回退到正则/字面量匹配或 idle 停稳判定。

**Blocked by:** 27 (工具面与 recv 语义), 06 (纯状态机本体).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md` User Stories MCP 段；方案第 5 节 M5 原文、附录 A.2 的 `_OSC_GRACE` 表、附录 C 第 3 条。先例：票 06 的状态机测试形状。

- [ ] `wait_for` / `send_and_wait` 接上状态机：认领窗口、帧边界权威、退出码、`recent_tail` 各有协议层测试
- [ ] 正则提前返回（pattern 命中不等帧结束）一条
- [ ] 字面量 + 帧边界同生效（C 第 3 条行为修正）一条：帧输出里出现字面量即命中
- [ ] 回退路径：无 shell 集成时走正则/字面量或 idle 停稳，一条
- [ ] 记忆集合：旧帧不重复认领、超 1024 清空（解析层已有钉子则注明去处）
- [ ] `just check` 全绿

## Notes

- 时间驱动的判定在工具层用注入时钟测（状态机本身吃文本和时间，接缝不变），不 sleep。
- `send_and_wait` 的 send 半边复用票 27 的 `send` 路径，不另写发送逻辑。
