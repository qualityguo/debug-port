//! 字符集增量解码：跨块的多字节字符不碎（附录 C 第 2 条的行为修正）。
//!
//! 旧版界面路径用 `codecs.getincrementaldecoder`，MCP 路径按块整解码，半个多字节
//! 字符会变成替换符；新版统一走这里。没凑齐的字节尾巴存在解码器里，下一块接着用。

use encoding_rs::Encoding;

/// 一路字节流的解码器，构造时定字符集。
pub struct CharsetDecoder {
    decoder: encoding_rs::Decoder,
}

impl CharsetDecoder {
    /// 标签沿用旧版的写法：`"utf-8"` / `"gbk"`。不认识的标签报错。
    pub fn new(label: &str) -> Result<Self, String> {
        match Encoding::for_label(label.as_bytes()) {
            Some(encoding) => Ok(Self {
                decoder: encoding.new_decoder(),
            }),
            None => Err(format!("不认识的字符集:{label}")),
        }
    }

    /// 喂进新到的一块字节，回来解码出的文本。非法字节按旧版 `errors="replace"`
    /// 的语义各自变成一个 U+FFFD，后面的字节不受影响。
    pub fn feed(&mut self, bytes: &[u8]) -> String {
        // decode_to_string 往备用容量里追加、不扩容，每块自己开一个 String。
        // 容量给足：最坏情况每个字节都替换成一个 U+FFFD（3 字节）。替换模式下
        // 它永远成功（出错信息都换成了 U+FFFD），返回值里的错误标记不用管。
        let mut out = String::with_capacity(bytes.len() * 3 + 4);
        let _ = self.decoder.decode_to_string(bytes, &mut out, false);
        out
    }
}

/// 文本按字符集编码成字节（发送路径用）。映射不了的字符换成 `?`，同旧版
/// `text.encode(self.tx_encoding, errors="replace")`。
pub fn encode(label: &str, text: &str) -> Result<Vec<u8>, String> {
    let encoding =
        Encoding::for_label(label.as_bytes()).ok_or_else(|| format!("不认识的字符集:{label}"))?;
    let (bytes, _, had_errors) = encoding.encode(text);
    if !had_errors {
        return Ok(bytes.into_owned());
    }
    // 整段里有映射不了的字符：逐个字符重编，映射不了的换成 `?`（Python 的
    // replace 语义；encoding_rs 默认的替换是数字字符引用，和旧版对不上）。
    let mut out = Vec::with_capacity(text.len());
    for ch in text.chars() {
        // Cow 会借住入参（ASCII 直通），String 先绑住再编。
        let piece = ch.to_string();
        let (bytes, _, had_errors) = encoding.encode(&piece);
        if had_errors {
            out.push(b'?');
        } else {
            out.extend_from_slice(&bytes);
        }
    }
    Ok(out)
}
