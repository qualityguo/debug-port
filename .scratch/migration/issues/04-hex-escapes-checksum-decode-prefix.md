# 04: hex 补全 + 字符集增量解码 + 日志前缀

**What to build:** 把旧版剩下的小纯函数搬齐进 `dbg-core`：`hex_utils.py` 里还没搬的 `parse_escapes` 和 `checksum_bytes`；字符集增量解码（utf-8、gbk，errors=replace 语义，跨块不碎字——附录 C 第 2 条的行为修正在这层做掉）；日志前缀格式（`[时:分:秒.毫秒] [RX][UTF8]` 加对端后缀）。附录 B.6 的游标读回两条向量落在解码器和现有 `ByteTap` 的组合上。

**Blocked by:** None (can start immediately).

**Status:** resolved

**Spec:** `.scratch/migration/spec.md`（迁移）。对应方案第 5 节 M1 清单里的 hex、字符集增量解码、日志前缀格式三项。

- [x] `parse_escapes`：附录 B.2 三条向量（`\n`、`\x41`、未识别原样保留）各一条测试；没写断言但代码里有的行为也各一条：`\r` `\0` `\a` `\b` `\v`、`\x` 后不足两位原样保留。
- [x] `checksum_bytes`：附录 B.3 四条（SUM8、XOR、CRC16 Modbus 低字节在前、自定义不追加）；按方法名开头分发（`累加和`/`异或`/`CRC16`）各有测试。
- [x] 现有 `hex.rs` 对照附录 B.1 补缺的向量：`GG` 报错、空输入报「发送内容为空」、`0x` 前缀不分大小写。
- [x] 字符集增量解码器：utf-8 和 gbk；跨块的多字节字符不碎（三字节汉字劈成两半喂，解码结果完整）；非法字节序列变 U+FFFD 不再扩散；附录 B.6 前两条向量（读一次就消费、紧接着再读得 0 字节）。
- [x] 日志前缀：格式 `[HH:MM:SS.mmm] [RX][UTF8]`，网络模式带 `[对端] ` 后缀，gbk 显示 `GBK`；旧断言「时间戳已加」「记录:带日志前缀帧」的格式来源逐字段对上。
- [x] `just check` 全绿。

## Notes

- 以旧代码的实际行为为准（ADR 0004）；`hex.rs` 的解析和显示、`tap.rs` 的游标在 M0 已经搬了，这张票只补缺并对照附录 B 核向量。
- 解码用 `encoding_rs`（纯 Rust，WHATWG 编码标准实现；gbk 标签按标准映射到 gb18030 解码器，对合法 GBK 字节序列结果一致）。新依赖记进 Comments。
- **一处已知且披露的分歧（0x80 字节）**：旧版 Python 的 gbk 编解码器把 0x80 当非法首字节（`errors="replace"` 出一个 U+FFFD，实测基准环境 `b'\x80a'` → `\uFFFDa`）；WHATWG gb18030 解码器解成欧元符号 €。0x80 同时能当合法尾字节（`b'\xb0\x80'` 解出「皜」），无法在不破坏合法序列的前提下预过滤对齐。严重性低：只有设备按 CP936 发欧元符号时新旧显示不同（旧版显示替换符，本身也是坏显示），M5 接 `recv` 时沿用本模块，不再重复处理。
- 旧版 `recv` 不是增量解码（附录 C 第 2 条），界面路径才是；新版统一用增量解码，所以这张票只做解码器本体，`recv` 在 M5 接上。
- 附录 B.7（自动拉起的纯逻辑）不在这张票：它属于 `dbg-mcp` 的单元测试，M5 落。

## Comments

**2026-12-06 实现完成，待 code-review。** `parse_escapes` 和 `checksum_bytes` 进 `hex.rs`（名字沿用旧版，好对照）；增量解码器 `charset::CharsetDecoder`（`encoding_rs`，gbk 标签按 WHATWG 映射到 gb18030 解码器）；前缀 `log_prefix::log_prefix`（`jiff`，旧版砍微秒尾三位 = 毫秒截断，格式从访问器拼出来，不靠 strftime 方言）。

旧测试映射（`test_debug_assistant.py` 的 13 条纯逻辑断言 → 新测试）：

| 旧断言 | 新测试 |
|---|---|
| `hex: 'AA BB'` | `hex_text_accepts_spaces_commas_and_the_0x_prefix` |
| `hex: '0xAA,0x0B'` | 同上 |
| `hex: 'A B'(单字符补零)` | `a_lone_digit_counts_as_the_low_half_of_a_byte` |
| `hex: 小写 aabb` | `hex_text_accepts_spaces_commas_and_the_0x_prefix` |
| `hex: 非法字符应报错` | `anything_else_is_an_error_saying_why` |
| `hex 显示` | `bytes_show_as_uppercase_hex_separated_by_spaces` |
| `转义: \n` | `escapes_turn_n_into_newline` |
| `转义: \x41` | `escapes_turn_x41_into_a_letter` |
| `转义: \t\\原样保留未识别` | `unrecognized_escapes_stay_as_written` |
| `校验: 累加和 SUM8` | `checksum_sum8_appends_one_byte` |
| `校验: 异或 XOR` | `checksum_xor_appends_one_byte` |
| `校验: CRC16(Modbus)` | `checksum_crc16_modbus_appends_low_byte_first` |
| `校验: 自定义未实现不追加` | `checksum_custom_appends_nothing` |

对拍：GBK 的分片行为和冻结基准一致（`b'\xbaA'.decode('gbk')` 解出「篈」——尾字节可以是 ASCII 区，测试里钉了这个案例），`b'\xffa'` 变单个 U+FFFD 不扩散。

**顺带处理了一件 workspace 级的事**：漏洞库今天刷新后 RUSTSEC-2026-0543 报 chrono 全版本不再维护。chrono 是 rmcp 3.12 的 default features（`chrono`）带进来的，3.12.0 起新加。处理：dbg-mcp 的 rmcp 改 `default-features = false`，显式列出要的 `macros`、`server`、`client`、`transport-io`——chrono 整个退出依赖树，deny 不打豁免，关卡不松。新代码的本地时间用 advisory 推荐的 `jiff`（不引 chrono）。

**2026-12-06 双轴评审修复。** Spec 轴：验收六条全落实；抓到一处未披露分歧（0x80 欧元字节），已如实写进 Notes——0x80 在 Python gbk 里是非法首字节、在 WHATWG gb18030 里是 €，但它也能当合法尾字节（`B0 80` → 「皜」），预过滤会误伤，只能披露。Standards 轴：无硬违规，四处判断项——`0x` 前缀原来用 `trim_start_matches` 反复剥（对拍实证旧版只剥一次，`0x0x11` 旧版报「非法十六进制字符:0x11」，已改成剥一次并加测试）；rmcp 的 `base64` feature 疑似多余（去掉后编译测试全过，实锤多余，已删）；`charset::feed` 丢返回值补注释；log_prefix 测试头的附录引用错位（A.3 没有前缀常量，改成引用旧断言出处）。

**2026-12-06 追认落档**：0x80 欧元字节分歧升级为方案第 10 节第 14 条（行为变化清单的第 14 条），维护者同日追认通过，encoding_rs 的 WHATWG 行为维持不变。治理口子补上：以后行为分歧当场进第 10 节，不只写 ticket。相关背景见 ADR 0006。

**2026-12-06 状态对齐：实现与双轴评审均已完成（各票的评审修复提交见 git log），此前 Status 停在 ready-for-agent 是流程漏翻，不是欠工作。待维护者验收。**

**2026-12-06 维护者验收通过，工单关闭。**
