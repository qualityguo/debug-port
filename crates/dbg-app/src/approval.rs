//! 审批门的判定零件（票 `.scratch/ai-operation-modes/issues/01-approval-gate.md`）。
//!
//! 判定链的顺序归核心（总闸 > 免问白名单 > 黑名单警示 > 默认审批），这里只放
//! 两个纯函数：写的归类标签（同类豁免按它记账）和黑名单警示（best-effort
//! 荧光笔——只警示不拦截，不承诺完备，拦截已由审批门兜底）。

use dbg_core::hex::{parse_hex_text, to_hex_display};
use dbg_core::wire::SendParams;

/// 解析归类原语：把 send 参数解析成「框上展示的原文 + 是不是 hex」。文本
/// 原样；hex 是带空格的 HEX 展示（解析失败退回原串）。归类（[`write_class`]）
/// 与展示（[`write_display`]）都从它起，别处不再各自 match 一遍。
fn classify(params: &SendParams) -> (String, bool) {
    match (params.text.as_deref(), params.hex.as_deref()) {
        (Some(text), _) => (text.to_owned(), false),
        (_, Some(hex)) => match parse_hex_text(hex) {
            Ok(bytes) => (to_hex_display(&bytes), true),
            Err(_) => (hex.trim().to_owned(), true),
        },
        (None, None) => (String::new(), false),
    }
}

/// 写的归类标签：同类豁免（「本会话此类免问」）按它记账。终端页的文本命令按
/// 首词归（`ls -la` 和 `ls /` 是一类）；其余（文本帧、hex 帧）按整段原文归——
/// 帧是字节不是 shell 语法，整段相同才算同类，保守不放。纯控制字符/空白
/// （比如单发一个回车）切不出首词，退回可视化原文归类——标签永不为空，
/// 「」类这种空标签进不了白名单的账。
pub fn write_class(params: &SendParams, is_terminal: bool) -> String {
    let (display, is_hex) = classify(params);
    if is_hex {
        return display;
    }
    if is_terminal {
        match display.split_whitespace().next() {
            Some(word) => word.to_owned(),
            None if !display.is_empty() => visible_text(&display),
            None => String::new(),
        }
    } else {
        let trimmed = display.trim();
        if trimmed.is_empty() && !display.is_empty() {
            visible_text(&display)
        } else {
            trimmed.to_owned()
        }
    }
}

/// 控制字符按转义序列原样显示（审批框展示与归类兜底共用）：`\r` / `\n` / `\t`
/// 就写成字面的 `\r` / `\n` / `\t`，其余控制符转 `\u{XX}` 字面——原文框里
/// 不再出现「看不见的空框」，AI 写了什么回车换行人一眼读得出来。
pub fn visible_text(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\r' && chars.peek() == Some(&'\n') {
            chars.next();
            out.push_str("\\r\\n");
        } else if c == '\r' {
            out.push_str("\\r");
        } else if c == '\n' {
            out.push_str("\\n");
        } else if c == '\t' {
            out.push_str("\\t");
        } else if c.is_control() {
            out.push_str(&format!("\\u{{{:02X}}}", c as u32));
        } else {
            out.push(c);
        }
    }
    out
}

/// 框上显示的原文：文本过 [`visible_text`]（控制字符现形）；hex 是带空格的
/// HEX 展示（解析失败退回原串）。
pub fn write_display(params: &SendParams) -> (String, bool) {
    let (display, is_hex) = classify(params);
    if is_hex {
        return (display, true);
    }
    (visible_text(&display), false)
}

/// 黑名单荧光笔：命中的给一句警示文案，没命中给 None。只认文本命令——帧是
/// 字节，核心不解读，进了默认审批就够了。
pub fn danger_reason(text: &str) -> Option<&'static str> {
    let lowered = text.to_lowercase();
    let words: Vec<&str> = lowered.split_whitespace().collect();
    let first = words.first().copied().unwrap_or_default();

    // 危险整词：重启/关机、格式化、裸内存写。
    if matches!(first, "reboot" | "shutdown" | "poweroff" | "halt") {
        return Some("危险：重启/关机会打断调试机上的业务");
    }
    if first == "mkfs" || lowered.contains("mkfs.") {
        return Some("危险：mkfs 会整盘格式化");
    }
    if first == "devmem" {
        return Some("危险：devmem 直写物理内存");
    }
    // dd / 块设备重定向：整盘 dd 与写块设备都算。
    if lowered.contains("dd ") && (lowered.contains("of=/dev/") || lowered.contains("if=/dev/")) {
        return Some("危险：dd 直接读写块设备，整盘操作不可逆");
    }
    if lowered.contains(">/dev/sd") || lowered.contains("> /dev/sd") {
        return Some("危险：字节直接重定向进块设备");
    }
    // rm -rf 落在根或盘根上。
    if lowered.contains("rm -rf /") && !lowered.contains("rm -rf ./") {
        return Some("危险：rm -rf 从根删起，波及整个文件系统");
    }
    // 烧写工具名（best-effort：常见的那几个）。
    if matches!(
        first,
        "flashrom" | "avrdude" | "openocd" | "esptool.py" | "stm32flash" | "dfu-util"
    ) {
        return Some("危险：烧写工具会改写设备的固件");
    }
    // 装卸内核驱动。
    if matches!(first, "insmod" | "rmmod" | "modprobe") {
        return Some("危险：装卸内核驱动影响整机设备");
    }
    // 写 /sys /proc：重定向或 tee 进去都算（每路各自括起来，别靠运算符优先级）。
    if (lowered.contains(">/sys/")
        || lowered.contains("> /sys/")
        || (lowered.contains("/sys/") && lowered.contains("tee")))
        || (lowered.contains(">/proc/")
            || lowered.contains("> /proc/")
            || (lowered.contains("/proc/") && lowered.contains("tee")))
    {
        return Some("危险：写内核参数，影响整机行为");
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text_params(text: &str) -> SendParams {
        SendParams {
            page: "gui:0".to_owned(),
            text: Some(text.to_owned()),
            hex: None,
            append_newline: false,
            intent: None,
            timeout: None,
            resume: None,
        }
    }

    #[test]
    fn terminal_text_classes_by_first_word() {
        let params = text_params("  ls -la ");
        assert_eq!(write_class(&params, true), "ls");
    }

    #[test]
    fn display_makes_control_chars_visible() {
        // 单发一个回车：框上不再是看不见的空框，「」类的空标签也没了。
        assert_eq!(visible_text("ls\r"), "ls\\r");
        assert_eq!(visible_text("\r\n"), "\\r\\n");
        assert_eq!(visible_text("\t"), "\\t");
        assert_eq!(visible_text("\u{1b}[2J"), "\\u{1B}[2J");
        assert_eq!(visible_text("uname -a"), "uname -a");
        let enter = text_params("\r");
        assert_eq!(write_display(&enter), ("\\r".to_owned(), false));
        assert_eq!(write_class(&enter, true), "\\r");
        // 命令带回车（一条 send 的正常形态）：归类仍按首词，转义不并进类。
        let command = text_params("ls\r");
        assert_eq!(write_display(&command), ("ls\\r".to_owned(), false));
        assert_eq!(write_class(&command, true), "ls");
    }

    #[test]
    fn frame_text_classes_by_whole_text() {
        let params = text_params(" ping 01 ");
        assert_eq!(write_class(&params, false), "ping 01");
    }

    #[test]
    fn hex_classes_and_displays_by_bytes() {
        let params = SendParams {
            page: "gui:0".to_owned(),
            text: None,
            hex: Some("01 0300".to_owned()),
            append_newline: false,
            intent: None,
            timeout: None,
            resume: None,
        };
        assert_eq!(write_display(&params), ("01 03 00".to_owned(), true));
        assert_eq!(write_class(&params, false), "01 03 00");
    }

    #[test]
    fn text_display_is_verbatim() {
        assert_eq!(
            write_display(&text_params("uname -a")),
            ("uname -a".to_owned(), false)
        );
    }

    #[test]
    fn danger_hits_the_blacklist_examples() {
        let hits: &[(&str, &str)] = &[
            ("rm -rf /", "rm -rf"),
            ("reboot", "重启"),
            ("shutdown now", "重启"),
            ("poweroff", "重启"),
            ("dd if=/dev/zero of=/dev/sda", "dd"),
            ("cat img.bin > /dev/sdb", "块设备"),
            ("mkfs.ext4 /dev/sda1", "mkfs"),
            ("flashrom -w bios.rom", "烧写"),
            ("modprobe foo", "驱动"),
            ("echo 1 > /sys/class/leds/x/brightness", "内核参数"),
            ("echo 1 >/proc/sys/vm/x", "内核参数"),
            ("tee /proc/sys/vm/x", "内核参数"),
            ("devmem 0x1000 32 1", "devmem"),
        ];
        for (text, needle) in hits {
            let reason = danger_reason(text).unwrap_or_else(|| panic!("{text} 该命中黑名单"));
            assert!(reason.contains(needle), "{text} → {reason} 缺 {needle}");
        }
    }

    #[test]
    fn danger_misses_innocuous_commands() {
        for text in [
            "ls -la",
            "cat /proc/cpuinfo",
            "ps aux",
            "echo hi",
            "dd bs=1 count=0",
        ] {
            assert_eq!(danger_reason(text), None, "{text} 不该命中");
        }
    }
}
