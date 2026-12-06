//! ANSI 清洗器状态机：附录 B.4 的清洗向量（8–12）、附录 C 第 5 条的分歧修复、
//! 附录 B.6 的记录向量（OSC 长串跨包）。

use dbg_core::scrub::{LogScrubber, Scrubber};
use dbg_core::tap::ByteTap;

// ---- 附录 B.4 的样例帧（起始 ST 终止、正文、结束） ----

const START: &str =
    "\x1b]3008;start=abc-123;machineid=m1;user=ghq;type=command;cwd=/home/ghq\x1b\\";
const END: &str = "\x1b]3008;end=abc-123;exit=success\x1b\\";
const FRAME: &str = "uname -a\r\nLinux board 6.0\r\n";

#[test]
fn cleaned_frame_keeps_body_and_newlines() {
    let mut scrubber = Scrubber::new();
    let clean = scrubber.scrub(&format!("{START}{FRAME}{END}"));
    assert!(clean.contains("uname -a"));
    assert!(clean.contains("Linux board 6.0"));
    assert!(clean.contains('\n'));
}

#[test]
fn cleaned_frame_has_no_esc_cr_or_marker() {
    let mut scrubber = Scrubber::new();
    let clean = scrubber.scrub(&format!("{START}{FRAME}{END}"));
    assert!(!clean.contains('\x1b'));
    assert!(!clean.contains('\r'));
    assert!(!clean.contains("3008"));
}

#[test]
fn cleaning_keeps_tabs() {
    let mut scrubber = Scrubber::new();
    assert_eq!(scrubber.scrub("a\tb\x1b[0m"), "a\tb");
}

#[test]
fn plain_text_passes_through_untouched() {
    let mut scrubber = Scrubber::new();
    assert_eq!(scrubber.scrub("hello, 世界!"), "hello, 世界!");
}

#[test]
fn pure_control_sequences_clean_to_empty() {
    let mut scrubber = Scrubber::new();
    assert_eq!(scrubber.scrub("\x1b[2J\x1b[H\x1b]0;title\x07\r\x07"), "");
}

// ---- 附录 C 第 5 条：合并后旧正则的字母残留消失 ----

#[test]
fn unrecognized_single_char_escape_leaves_no_letter() {
    // 旧正则不认识 ESC M（单字节序列）：ESC 被当 C0 控制符单删，字母 M 残留在文本里；
    // 状态机把它当序列吞掉。对照可执行：同一输入，两边结果不同。
    fn old_regex_clean(text: &str) -> String {
        // 旧版 mcp/server.py 的 _CLEAN_RE 原样移植：OSC、CSI、字符集选择、其余 C0 与 DEL。
        regex::Regex::new(
            r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;:?]*[A-Za-z]|\x1b[()][@-~]|[\x00-\x08\x0b-\x1f\x7f]",
        )
        .expect("对照用的旧正则本身要能编译")
        .replace_all(text, "")
        .to_string()
    }
    assert_eq!(old_regex_clean("\x1bM7text"), "M7text");
    let mut scrubber = Scrubber::new();
    assert_eq!(scrubber.scrub("\x1bM7text"), "7text");
    // ESC ( B 这类带中间字节的旧正则认识的，两边都吞。
    assert_eq!(old_regex_clean("\x1b(B纯文本"), "纯文本");
    assert_eq!(scrubber.scrub("\x1b(B纯文本"), "纯文本");
}

// ---- 状态跨块连续：序列被任意分片 ----

#[test]
fn csi_split_across_chunks_stays_continuous() {
    let mut scrubber = Scrubber::new();
    assert_eq!(scrubber.scrub("\x1b[31"), "");
    assert_eq!(scrubber.scrub("mRED\x1b[0m"), "RED");
}

#[test]
fn double_esc_keeps_waiting() {
    let mut scrubber = Scrubber::new();
    assert_eq!(scrubber.scrub("\x1b\x1b[0mok"), "ok");
}

#[test]
fn control_char_interrupting_csi_restarts_cleanly() {
    // CSI 里混进换行：打断畸形序列，换行按正文重新处理。
    // 打断后状态回正文，后面的 m 也按正文放行——旧版就是这个行为。
    let mut scrubber = Scrubber::new();
    assert_eq!(scrubber.scrub("\x1b[31\nmX"), "\nmX");
}

#[test]
fn osc_interrupted_by_csi_switches_to_csi() {
    let mut scrubber = Scrubber::new();
    assert_eq!(scrubber.scrub("\x1b]0;title\x1b[2Jdone"), "done");
}

#[test]
fn fast_path_matches_the_char_by_char_result() {
    // 不含 ESC 的整块文本走快路径；逐块（含劈成单字符）走状态机，结果必须一致。
    let text = "正文\r带着\x7f控制符\n和制表符\t";
    let mut whole = Scrubber::new();
    let fast = whole.scrub(text);
    let mut pieced = Scrubber::new();
    let mut slow = String::new();
    for ch in text.chars() {
        slow.push_str(&pieced.scrub(&ch.to_string()));
    }
    assert_eq!(fast, "正文带着控制符\n和制表符\t");
    assert_eq!(fast, slow);
}

// ---- 附录 B.6 后三条：clean 视图与原始字节同源，记录跨包长串不落盘 ----

#[test]
fn peek_clean_sees_readable_text_while_raw_keeps_escapes() {
    // 只看不取：清洗视图用全新的清洗器逐次近似，游标不动，原样读取仍含 ESC。
    let mut tap = ByteTap::new();
    tap.feed(b"\x1b[31mRED \x1b[0mplain");
    let mut fresh = LogScrubber::new("utf-8").unwrap();
    let clean = fresh.feed(tap.peek(4096));
    assert!(clean.contains("RED plain"));
    assert!(!clean.contains('\x1b'));
    // 原样读取：仍含 ESC，游标没动。
    assert!(tap.peek(4096).starts_with(b"\x1b[31m"));
    assert_eq!(tap.pending(), b"\x1b[31mRED \x1b[0mplain".len());
}

#[test]
fn terminal_record_survives_a_osc_string_split_across_writes() {
    // 终端记录分三次写入：反显的 RAW<LOG>、OSC 长串前半、后半加 ST 和 CLEAN。
    // 记录保留 RAW<LOG> 和 CLEAN，不含 ESC、回车、3008、cwd=。
    let mut scrubber = LogScrubber::new("utf-8").unwrap();
    let mut log = String::new();
    log.push_str(&scrubber.feed(b"\x1b[7mRAW<LOG>\x1b[0m\r\n"));
    log.push_str(&scrubber.feed(b"\x1b]3008;start=abc"));
    log.push_str(&scrubber.feed(b";cwd=/home\x1b\\CLEAN\n"));
    assert!(log.contains("RAW<LOG>"));
    assert!(log.contains("CLEAN"));
    assert!(!log.contains('\x1b'));
    assert!(!log.contains('\r'));
    assert!(!log.contains("3008"));
    assert!(!log.contains("cwd="));
}
