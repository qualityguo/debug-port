//! 十六进制文本和字节的互转，规则同旧版 `hex_utils.py`。

use dbg_core::hex::{parse_hex_text, to_hex_display};

#[test]
fn hex_text_accepts_spaces_commas_and_the_0x_prefix() {
    assert_eq!(parse_hex_text("AA BB").unwrap(), [0xAA, 0xBB]);
    assert_eq!(parse_hex_text("0xAA,0x0B").unwrap(), [0xAA, 0x0B]);
    assert_eq!(parse_hex_text("aabb").unwrap(), [0xAA, 0xBB]);
}

#[test]
fn a_lone_digit_counts_as_the_low_half_of_a_byte() {
    assert_eq!(parse_hex_text("A B").unwrap(), [0x0A, 0x0B]);
}

#[test]
fn anything_else_is_an_error_saying_why() {
    assert_eq!(parse_hex_text("AG").unwrap_err(), "非法十六进制字符:AG");
    assert_eq!(parse_hex_text("  ").unwrap_err(), "发送内容为空");
}

#[test]
fn bytes_show_as_uppercase_hex_separated_by_spaces() {
    assert_eq!(to_hex_display(&[0x01, 0xab, 0xff]), "01 AB FF");
    assert_eq!(to_hex_display(&[]), "");
}
