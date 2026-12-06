# 04: hex 补全 + 字符集增量解码 + 日志前缀

**What to build:** 把旧版剩下的小纯函数搬齐进 `dbg-core`：`hex_utils.py` 里还没搬的 `parse_escapes` 和 `checksum_bytes`；字符集增量解码（utf-8、gbk，errors=replace 语义，跨块不碎字——附录 C 第 2 条的行为修正在这层做掉）；日志前缀格式（`[时:分:秒.毫秒] [RX][UTF8]` 加对端后缀）。附录 B.6 的游标读回两条向量落在解码器和现有 `ByteTap` 的组合上。

**Blocked by:** None (can start immediately).

**Status:** ready-for-agent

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

**顺带处理了一件 workspace 级的事**：漏洞库今天刷新后 RUSTSEC-2026-0543 报 chrono 全版本不再维护。chrono 是 rmcp 3.12 的 default features（`chrono`）带进来的，3.12.0 起新加。处理：dbg-mcp 的 rmcp 改 `default-features = false`，显式列出要的 `base64`、`macros`、`server`、`client`、`transport-io`——chrono 整个退出依赖树，deny 不打豁免，关卡不松。新代码的本地时间用 advisory 推荐的 `jiff`（不引 chrono）。
