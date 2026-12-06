//! 十六进制文本和字节的互转，规则同旧版 `hex_utils.py`。

use dbg_core::hex::{checksum_bytes, parse_escapes, parse_hex_text, to_hex_display};

#[test]
fn hex_text_accepts_spaces_commas_and_the_0x_prefix() {
    assert_eq!(parse_hex_text("AA BB").unwrap(), [0xAA, 0xBB]);
    assert_eq!(parse_hex_text("0xAA,0x0B").unwrap(), [0xAA, 0x0B]);
    assert_eq!(parse_hex_text("aabb").unwrap(), [0xAA, 0xBB]);
    // 前缀不分大小写。
    assert_eq!(parse_hex_text("0XBB").unwrap(), [0xBB]);
}

#[test]
fn a_lone_digit_counts_as_the_low_half_of_a_byte() {
    assert_eq!(parse_hex_text("A B").unwrap(), [0x0A, 0x0B]);
}

#[test]
fn anything_else_is_an_error_saying_why() {
    assert_eq!(parse_hex_text("GG").unwrap_err(), "非法十六进制字符:GG");
    assert_eq!(parse_hex_text("AG").unwrap_err(), "非法十六进制字符:AG");
    assert_eq!(parse_hex_text("  ").unwrap_err(), "发送内容为空");
    // 0x 前缀只剥一次，剥完不合法照报（对拍旧版：b'0x0x11' 报错）。
    assert_eq!(
        parse_hex_text("0x0x11").unwrap_err(),
        "非法十六进制字符:0x11"
    );
}

#[test]
fn bytes_show_as_uppercase_hex_separated_by_spaces() {
    assert_eq!(to_hex_display(&[0x01, 0xab, 0xff]), "01 AB FF");
    assert_eq!(to_hex_display(&[]), "");
}

// ---- 转义解析（附录 B.2）----

#[test]
fn escapes_turn_n_into_newline() {
    assert_eq!(parse_escapes("A\\nB"), "A\nB");
}

#[test]
fn escapes_turn_x41_into_a_letter() {
    assert_eq!(parse_escapes("\\x41BC"), "ABC");
}

#[test]
fn unrecognized_escapes_stay_as_written() {
    // \t 认得、\\ 认得、\q 不认识：q 和反斜杠都原样留下。
    assert_eq!(parse_escapes("a\\tb\\\\c\\q"), "a\tb\\c\\q");
}

#[test]
fn escapes_cover_the_full_old_table() {
    assert_eq!(parse_escapes("\\r\\0\\a\\b\\v"), "\r\0\x07\x08\x0b");
}

#[test]
fn short_x_escape_stays_as_written() {
    // \x 后不足两位十六进制：原样保留，不吞字符。
    assert_eq!(parse_escapes("\\x4"), "\\x4");
    assert_eq!(parse_escapes("\\xzz"), "\\xzz");
    // 恰好两位才认。
    assert_eq!(parse_escapes("\\x4A"), "J");
}

// ---- 校验（附录 B.3）----

#[test]
fn checksum_sum8_appends_one_byte() {
    assert_eq!(checksum_bytes(b"AB", "累加和(SUM8)"), b"AB\x83");
}

#[test]
fn checksum_xor_appends_one_byte() {
    assert_eq!(checksum_bytes(b"AB", "异或(XOR)"), b"AB\x03");
}

#[test]
fn checksum_crc16_modbus_appends_low_byte_first() {
    assert_eq!(
        checksum_bytes(&[0x01, 0x03, 0x00, 0x00, 0x00, 0x02], "CRC16(Modbus)"),
        [0x01, 0x03, 0x00, 0x00, 0x00, 0x02, 0xC4, 0x0B]
    );
}

#[test]
fn checksum_custom_appends_nothing() {
    assert_eq!(checksum_bytes(b"AB", "自定义"), b"AB");
    assert_eq!(checksum_bytes(b"AB", "没听说过的方式"), b"AB");
}
