//! 十六进制文本和字节的互转，规则同旧版 `hex_utils.py`。

/// 把 `AA BB`、`0xAA,0x0B`、`A B` 这样的文本解析成字节。
pub fn parse_hex_text(text: &str) -> Result<Vec<u8>, String> {
    let mut digits = String::new();
    for token in text.replace(',', " ").split_whitespace() {
        let token = token.trim_start_matches("0x").trim_start_matches("0X");
        if token.is_empty() {
            continue;
        }
        if !token.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return Err(format!("非法十六进制字符:{token}"));
        }
        // 落单的一个字符按低位半字节算：A 就是 0A。
        if token.len() % 2 != 0 {
            digits.push('0');
        }
        digits.push_str(token);
    }
    if digits.is_empty() {
        return Err("发送内容为空".to_owned());
    }
    Ok((0..digits.len())
        .step_by(2)
        .map(|index| {
            u8::from_str_radix(&digits[index..index + 2], 16).expect("上面查过都是十六进制字符")
        })
        .collect())
}

/// 字节写成大写的十六进制，空格隔开。
pub fn to_hex_display(data: &[u8]) -> String {
    data.iter()
        .map(|byte| format!("{byte:02X}"))
        .collect::<Vec<_>>()
        .join(" ")
}
