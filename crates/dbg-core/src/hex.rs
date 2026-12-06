//! 十六进制文本和字节的互转，规则同旧版 `hex_utils.py`。

/// 把 `AA BB`、`0xAA,0x0B`、`A B` 这样的文本解析成字节。
pub fn parse_hex_text(text: &str) -> Result<Vec<u8>, String> {
    let mut digits = String::new();
    for token in text.replace(',', " ").split_whitespace() {
        // `0x` 前缀不分大小写，只剥一次：`0x0x11` 报错，不是收下 `11`（对拍旧版）。
        let token = if token.len() >= 2 && token[..2].eq_ignore_ascii_case("0x") {
            &token[2..]
        } else {
            token
        };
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

/// 转义表：`\n` `\r` `\t` `\0` `\\` `\a` `\b` `\v`，同旧版 `hex_utils.py`。
const ESCAPES: [(char, char); 8] = [
    ('n', '\n'),
    ('r', '\r'),
    ('t', '\t'),
    ('0', '\0'),
    ('\\', '\\'),
    ('a', '\x07'),
    ('b', '\x08'),
    ('v', '\x0b'),
];

fn is_hex(c: char) -> bool {
    c.is_ascii_hexdigit()
}

/// 把文本里的转义符解析成对应字符：`\n` 换行、`\x41` 即 `A`。
///
/// 未识别的转义按原样保留；其余字符（含中文）不受影响。
pub fn parse_escapes(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '\\' && i + 1 < chars.len() {
            let n = chars[i + 1];
            // \x 后面要凑够两位十六进制才认，否则原样保留（连反斜杠一起）。
            if n == 'x' && i + 3 < chars.len() && is_hex(chars[i + 2]) && is_hex(chars[i + 3]) {
                let value =
                    chars[i + 2].to_digit(16).unwrap() * 16 + chars[i + 3].to_digit(16).unwrap();
                out.push(char::from_u32(value).expect("\\x 最多 ff，都是合法字符"));
                i += 4;
                continue;
            }
            if let Some((_, mapped)) = ESCAPES.iter().find(|(letter, _)| *letter == n) {
                out.push(*mapped);
                i += 2;
                continue;
            }
        }
        out.push(c);
        i += 1;
    }
    out
}

/// 按所选方式在数据尾部追加校验字节；自定义方式与未知方式不追加，同旧版。
///
/// 方法名按开头分发：`累加和`（SUM8）、`异或`（XOR）、`CRC16`（Modbus，低字节在前）。
pub fn checksum_bytes(data: &[u8], method: &str) -> Vec<u8> {
    let mut out = data.to_vec();
    if method.starts_with("累加和") {
        out.push(data.iter().fold(0u8, |sum, b| sum.wrapping_add(*b)));
    } else if method.starts_with("异或") {
        out.push(data.iter().fold(0u8, |acc, b| acc ^ b));
    } else if method.starts_with("CRC16") {
        // Modbus CRC16，低字节在前。
        let mut crc: u16 = 0xFFFF;
        for byte in data {
            crc ^= u16::from(*byte);
            for _ in 0..8 {
                crc = if crc & 1 != 0 {
                    (crc >> 1) ^ 0xA001
                } else {
                    crc >> 1
                };
            }
        }
        out.push((crc & 0xFF) as u8);
        out.push((crc >> 8) as u8);
    }
    out
}
