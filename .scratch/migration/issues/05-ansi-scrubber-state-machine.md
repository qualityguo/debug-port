# 05: ANSI 清洗器合并成一个状态机

**What to build:** 旧版两个清洗器合并成一个状态机搬进 `dbg-core`（第 10 节第 8 条、附录 C 第 5 条）：以界面侧 `_LogScrubber` 的状态机为准（GROUND/ESC/CSI/ESC_INT/OSC/OSC_ESC 六态，逐字符转移照旧），MCP 侧的正则 `_clean_text` 废弃。对外两层：字符级清洗器（str 进 str 出，给 MCP 的 clean 用）和 `LogScrubber`（字节进文本出，解码器 + 清洗器，给记录落盘用）。OSC 长串跨包的状态连续性（附录 B.6 终端记录向量）在这层测。

**Blocked by:** 04 (字符集增量解码).

**Status:** ready-for-agent

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M1 清单里的「两个 ANSI 清洗器（合并成一个状态机）」。

- [x] 六态状态机逐字符转移照旧版 `_LogScrubber`：`ESC M`、`ESC 7` 单字节序列；`ESC ( B` 带中间字节；CSI 参数/中间字节吞到终止字节；OSC 以 BEL 和 ST（`ESC \`）两种终止；控制符打断 ESC/CSI 序列时重新处理该字符。
- [x] 附录 B.4 清洗向量 8–12：清洗后保留正文和换行、不含 ESC/回车/`3008`、保留制表符（`a`、制表符、`b`、`ESC[0m` 得 `a`、制表符、`b`）、普通文本原样（`hello, 世界!`）、纯控制序列清洗后为空。
- [x] 附录 B.6 后三条：只看不取开清洗（清洗视图含 `RED plain` 不含 ESC，原样视图仍含 ESC 且游标没动）、终端记录分三次写入的 OSC 长串劈半（记录保留 `RAW<LOG>` 和 `CLEAN`，不含 ESC、回车、`3008`、`cwd=`）。
- [x] 附录 C 第 5 条的分歧修掉：`ESC M` 这类旧正则不认识的单字节序列，字母不再残留在文本里（一条对照测试：同一输入，旧正则留 `M`，状态机不留）。
- [x] 快路径：GROUND 态收到不含 ESC 的整块文本时直接滤控制符，结果和逐字符路径一致。
- [x] `just check` 全绿。

## Notes

- 合并的含义：两处共用这一个实现（第 10 节第 8 条）。MCP 的 `_clean_text` 在 M5 接工具时改调这里的字符级清洗器，界面记录路径在 M3/M4 接 `LogScrubber`。
- 旧正则会把 `ESC M` 的 `M` 留在文本里（`_CLEAN_RE` 只认 `ESC [ ) (` 开头的序列），状态机天然不吃——这条差异是合并的动机，要有测试钉住。
- 清洗器的输入是解码后的文本，解码器在 04。

## Comments

**2026-12-06 实现完成，待 code-review。** `scrub.rs` 两个入口：`Scrubber`（字符级，给 MCP 的 clean）和 `LogScrubber`（字节级 = 解码器 + 状态机，给「记录」落盘）。六态转移逐行对照旧版 `_LogScrubber`，快路径保留（正文态整块无 ESC 直接滤控制符）。测试 13 条：B.4 清洗向量 8–12、C#5 的 `ESC M` 分歧对照、跨块连续（CSI 劈半、连续 ESC、控制符打断、OSC 被 CSI 打断）、快路径与逐字符等价、B.6 的 peek-clean 和三分片终端记录。

状态转移里两处「打断后重新处理该字符」的语义用循环直写（旧版是递归 `_step`），行为对拍一致：`\x1b[31\nmX` → `\nmX`（打断后回正文，`m` 按正文放行）。
