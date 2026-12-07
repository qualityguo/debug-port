//! 字符集增量解码：跨块不碎字、非法字节替换成 U+FFFD（附录 C 第 2 条的行为修正）。

use dbg_core::charset::CharsetDecoder;
use dbg_core::tap::ByteTap;

#[test]
fn ascii_passes_through() {
    let mut decoder = CharsetDecoder::new("utf-8").unwrap();
    assert_eq!(decoder.feed(b"board ready\n"), "board ready\n");
}

#[test]
fn a_multibyte_char_split_across_chunks_stays_whole_gbk() {
    // 「汉」的 GBK 编码是 BA BA，劈成两半喂。
    let mut decoder = CharsetDecoder::new("gbk").unwrap();
    assert_eq!(decoder.feed(&[0xBA]), "");
    assert_eq!(decoder.feed(&[0xBA]), "汉");
}

#[test]
fn a_multibyte_char_split_across_chunks_stays_whole_utf8() {
    // 「调」的 UTF-8 编码是 E8 B0 83，劈成两半喂。
    let mut decoder = CharsetDecoder::new("utf-8").unwrap();
    assert_eq!(decoder.feed(&[0xE8, 0xB0]), "");
    assert_eq!(decoder.feed(&[0x83]), "调");
}

#[test]
fn invalid_bytes_become_one_replacement_each_and_do_not_spread() {
    let mut decoder = CharsetDecoder::new("utf-8").unwrap();
    assert_eq!(decoder.feed(b"a\xFFb"), "a\u{FFFD}b");
    // 下一块不受影响。
    assert_eq!(decoder.feed(b"c"), "c");
}

#[test]
fn gbk_invalid_byte_becomes_replacement() {
    // 0xFF 在 GBK 里不是合法首字节。
    let mut decoder = CharsetDecoder::new("gbk").unwrap();
    assert_eq!(decoder.feed(&[0xFF, b'a']), "\u{FFFD}a");
}

#[test]
fn unknown_label_is_an_error() {
    assert!(CharsetDecoder::new("ebcdic").is_err());
}

// ---- 编码（发送路径）：文本按字符集变字节，映射不了的字符换成 ? ----

#[test]
fn encode_maps_text_through_the_charset() {
    // 「汉字」的 GBK 编码，和接收路径的解码向量互为镜像。
    assert_eq!(
        dbg_core::charset::encode("gbk", "汉字").unwrap(),
        [0xBA, 0xBA, 0xD7, 0xD6]
    );
    assert_eq!(
        dbg_core::charset::encode("utf-8", "汉").unwrap(),
        "汉".as_bytes()
    );
    assert_eq!(dbg_core::charset::encode("gbk", "AT\n").unwrap(), b"AT\n");
}

#[test]
fn encode_replaces_unmappable_characters_with_question_marks() {
    // 螃蟹Emoji GBK 映射不了：旧版 errors="replace" 给一个 '?'，不是数字字符引用。
    assert_eq!(dbg_core::charset::encode("gbk", "a🦀b").unwrap(), b"a?b");
    assert_eq!(
        dbg_core::charset::encode("utf-8", "a🦀b").unwrap(),
        "a🦀b".as_bytes()
    );
}

#[test]
fn encode_rejects_unknown_labels() {
    assert_eq!(
        dbg_core::charset::encode("ebcdic", "x").unwrap_err(),
        "不认识的字符集:ebcdic"
    );
}

// ---- 附录 B.6 的游标读回向量：ByteTap + 解码器的组合 ----

#[test]
fn a_reader_gets_exactly_what_arrived_and_the_next_read_is_empty() {
    let mut tap = ByteTap::new();
    tap.feed(b"board ready\n");
    let mut decoder = CharsetDecoder::new("utf-8").unwrap();
    assert_eq!(decoder.feed(tap.take(4096)), "board ready\n");
    // 游标已消费，紧接着再读得 0 字节。
    assert!(tap.take(4096).is_empty());
}

#[test]
fn mixed_chunks_decode_as_one_stream() {
    // 分片到达：半个汉字等着，下一块补上尾字节，ASCII 照常通过。
    // 「汉」= BA BA，「好」= BA C3。
    let mut decoder = CharsetDecoder::new("gbk").unwrap();
    assert_eq!(decoder.feed(&[0xBA]), "");
    assert_eq!(decoder.feed(&[0xC3, b'!']), "好!");
    // GBK 的尾字节可以是 ASCII 区：BA 41 是合法一对，解出「篈」，
    // 和冻结基准 b'\xbaA'.decode('gbk') 一致。
    assert_eq!(decoder.feed(&[0xBA]), "");
    assert_eq!(decoder.feed(&[0x41]), "篈");
}
