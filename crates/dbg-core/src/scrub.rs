//! ANSI 清洗器：字节流/文本 → 可读文本。
//!
//! 旧版有两个清洗器——界面侧 `_LogScrubber` 是状态机，MCP 侧 `_clean_text` 是正则，
//! 行为不一致（附录 C 第 5 条：正则会把没识别的 ESC 序列的字母留在文本里）。
//! 这里合并成一个状态机，两处共用（第 10 节第 8 条）；以界面侧的状态机为准。
//! 序列可能被任意分片（如 OSC 长串跨包），状态跨调用连续，所以逐字符跟踪，不靠正则。
//!
//! 只保留可见文字、换行与制表符；颜色码、光标移动、清屏、OSC（shell 集成长串）、
//! 响铃、`\r` 等显示专用字符全部去除。

use crate::charset::CharsetDecoder;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
enum State {
    /// 正文：可见字符、换行、制表符直接放行。
    #[default]
    Ground,
    /// 见到 ESC，等序列的下一个字符。
    Esc,
    /// `ESC [` 开头的 CSI 序列：吞参数和中间字节，到终止字节（0x40..=0x7e）为止。
    Csi,
    /// ESC 后跟中间字节（0x20..=0x2f）的序列，如 `ESC ( B`。
    EscInt,
    /// OSC 序列（shell 集成长串），吞到 BEL（`0x07`）或 ST（`ESC \`）为止。
    Osc,
    /// OSC 里见到 ESC：可能是 ST 的开头。
    OscEsc,
}

/// 正文态放行的字符：换行、制表符、其余可见字符（DEL 除外）。
fn readable(c: char) -> bool {
    c == '\n' || c == '\t' || (c >= ' ' && c != '\x7f')
}

/// 字符级清洗器。给已经解码成文本的路径用（MCP 的 clean）。
#[derive(Debug, Default)]
pub struct Scrubber {
    state: State,
}

impl Scrubber {
    pub fn new() -> Self {
        Self::default()
    }

    /// 洗一段文本，回来只留可读内容。
    pub fn scrub(&mut self, text: &str) -> String {
        // 快路径：正文态收到整块不含 ESC 的文本，直接滤控制符，不逐字符跑状态机。
        if self.state == State::Ground && !text.contains('\x1b') {
            return text.chars().filter(|&c| readable(c)).collect();
        }
        let mut out = String::with_capacity(text.len());
        for ch in text.chars() {
            // 控制符打断 ESC/CSI 序列时，状态回正文并重新处理该字符（旧版递归的直写版）。
            loop {
                match self.state {
                    State::Ground => {
                        if ch == '\x1b' {
                            self.state = State::Esc;
                        } else if readable(ch) {
                            out.push(ch);
                        }
                        // \r 及其余 C0 丢弃：日志按行读，\r 只会造成行尾杂符。
                        break;
                    }
                    State::Esc => match ch {
                        '[' => {
                            self.state = State::Csi;
                            break;
                        }
                        ']' => {
                            self.state = State::Osc;
                            break;
                        }
                        '\x1b' => break, // 连续 ESC，继续等待
                        c if (' '..='/').contains(&c) => {
                            self.state = State::EscInt;
                            break;
                        }
                        c if ('0'..='~').contains(&c) => {
                            self.state = State::Ground; // ESC M / ESC 7 等单字节序列，吞掉字母本身
                            break;
                        }
                        _ => {
                            self.state = State::Ground;
                            continue; // 其余控制符打断序列：重新处理该字符
                        }
                    },
                    State::Csi => {
                        if ch == '\x1b' {
                            self.state = State::Esc;
                            break;
                        }
                        if ('@'..='~').contains(&ch) {
                            self.state = State::Ground; // 终止字节，序列结束
                            break;
                        }
                        if ch < ' ' {
                            self.state = State::Ground;
                            continue; // 控制符打断畸形序列：重新处理该字符
                        }
                        break; // 参数/中间字节（0x20..=0x3f）和 DEL（0x7f）继续吞
                    }
                    State::EscInt => {
                        if ('0'..='~').contains(&ch) {
                            self.state = State::Ground;
                        } else if ch == '\x1b' {
                            self.state = State::Esc;
                        }
                        // 其余字符留在 EscInt 里继续吞
                        break;
                    }
                    State::Osc => {
                        if ch == '\x07' {
                            self.state = State::Ground; // BEL 终止
                        } else if ch == '\x1b' {
                            self.state = State::OscEsc;
                        }
                        break;
                    }
                    State::OscEsc => match ch {
                        '\\' => {
                            self.state = State::Ground; // ST，OSC 结束
                            break;
                        }
                        '\x1b' => break, // 仍是 ESC，继续等
                        '[' => {
                            self.state = State::Csi; // OSC 被 CSI 打断
                            break;
                        }
                        _ => {
                            self.state = State::Osc; // 不是 ST，回到 OSC 继续
                            break;
                        }
                    },
                }
            }
        }
        out
    }
}

/// 字节流清洗器：增量解码 + 字符级状态机。给「记录」落盘这类从原始字节取文本的路径用。
///
/// 跨包分片在这里是连续的：解码器和状态机的状态都跟着实例走。
pub struct LogScrubber {
    decoder: CharsetDecoder,
    scrubber: Scrubber,
}

impl LogScrubber {
    /// 字符集标签沿用旧版的写法："utf-8" / "gbk"。
    pub fn new(label: &str) -> Result<Self, String> {
        Ok(Self {
            decoder: CharsetDecoder::new(label)?,
            scrubber: Scrubber::new(),
        })
    }

    /// 喂进新到的一块字节，回来清洗后的可读文本。
    pub fn feed(&mut self, bytes: &[u8]) -> String {
        let text = self.decoder.feed(bytes);
        self.scrubber.scrub(&text)
    }
}
