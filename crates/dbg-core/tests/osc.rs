//! OSC 3008 命令帧解析与等待判定：附录 B.4 向量 1–7、等待状态机的各条路径、
//! 附录 C 第 3 条的行为修正（字面量认帧边界）。

use dbg_core::osc::{FrameMemory, Pattern, WaitMachine, WaitOutcome, scan_markers};
use dbg_core::scrub::Scrubber;

const START: &str =
    "\x1b]3008;start=abc-123;machineid=m1;user=ghq;type=command;cwd=/home/ghq\x1b\\";
const END: &str = "\x1b]3008;end=abc-123;exit=success\x1b\\";
const FRAME_BODY: &str = "uname -a\r\nLinux board 6.0\r\n";

fn regex(pattern: &str) -> Pattern {
    Pattern::compile(pattern, true).unwrap()
}

// ---- 附录 B.4 向量 1–7：解析与记忆 ----

#[test]
fn a_full_command_frame_parses_into_two_markers() {
    let frame = format!("{START}{FRAME_BODY}{END}");
    let markers = scan_markers(&frame);
    assert_eq!(markers.len(), 2);
}

#[test]
fn the_start_marker_carries_type_command_and_uuid() {
    let markers = scan_markers(START);
    let p = &markers[0].params;
    assert_eq!(p.get("type"), Some(&"command"));
    assert_eq!(p.get("start"), Some(&"abc-123"));
}

#[test]
fn the_end_marker_carries_uuid_and_exit_code() {
    let markers = scan_markers(END);
    let p = &markers[0].params;
    assert_eq!(p.get("end"), Some(&"abc-123"));
    assert_eq!(p.get("exit"), Some(&"success"));
}

#[test]
fn a_marker_without_type_is_not_adopted_as_command_start() {
    let mut machine = WaitMachine::new(regex("READY"), None, false, 0.0, 30.0).unwrap();
    let mut memory = FrameMemory::new();
    // END 里没有 type=command，也没有 start：不认领，uuid 入记忆，继续等。
    assert_eq!(machine.feed(END, 0.1, &mut memory), None);
    assert!(memory.contains("abc-123"));
}

#[test]
fn bel_terminated_markers_parse_the_same() {
    let bel_start = START.replace("\x1b\\", "\x07");
    assert_eq!(scan_markers(&bel_start).len(), 1);
    // ST 写成两个字符分两次到，也不算丢：完整 ST 同样解析。
    let mut memory = FrameMemory::new();
    let mut machine = WaitMachine::new(regex("READY"), None, false, 0.0, 30.0).unwrap();
    assert_eq!(
        machine.feed("\x1b]3008;start=x1;type=command", 0.1, &mut memory),
        None
    );
    assert_eq!(machine.feed("\\", 0.1, &mut memory), None); // ST 的后半，标记完整但已扫过
}

#[test]
fn memorize_collects_the_frame_uuid() {
    let mut memory = FrameMemory::new();
    memory.memorize_in_text(&format!("{START}{FRAME_BODY}{END}"));
    assert!(memory.contains("abc-123"));
}

#[test]
fn text_without_osc_leaves_memory_untouched() {
    let mut memory = FrameMemory::new();
    memory.memorize_in_text("no osc here");
    assert_eq!(memory.len(), 0);
}

#[test]
fn the_memory_capped_at_1024_clears() {
    let mut memory = FrameMemory::new();
    for i in 0..1100 {
        memory.memorize(&format!("uid-{i}"));
    }
    assert!(!memory.contains("uid-0"));
    assert!(memory.contains("uid-1099"));
}

// ---- 等待状态机：认领、帧边界、pattern、idle、超时 ----

#[test]
fn a_frame_adopted_in_grace_time_ends_at_its_end_marker() {
    let mut machine = WaitMachine::new(regex("READY"), None, false, 0.0, 30.0).unwrap();
    let mut memory = FrameMemory::new();
    assert_eq!(
        machine.feed(&format!("{START}uname -a\r\n"), 0.1, &mut memory),
        None
    );
    // 帧结束是权威边界：END 一到就返回，即使 pattern（READY）还没出现。
    let outcome = machine
        .feed(&format!("{END}DONE"), 0.2, &mut memory)
        .unwrap();
    let WaitOutcome::FrameDone(result) = outcome else {
        panic!("应当是帧结束: {outcome:?}");
    };
    assert_eq!(result.exit, "success");
    assert!(!result.matched);
    assert_eq!(
        result.reason.as_deref(),
        Some("命令已结束(exit=success)但 pattern 未出现")
    );
    // 帧文本清洗过：正文保留、回车洗掉。
    assert_eq!(result.text, "uname -a\n");
    assert_eq!(result.bytes, "uname -a\r\n".len());
}

#[test]
fn start_and_end_in_one_chunk_still_returns_the_frame() {
    // 同一次收到完整帧：当场不返回（起始 uuid 刚入记忆，扫到结束标记时跳过），
    // 下一轮轮询整段重扫才给帧结局——旧版就是这个节拍。
    let mut machine = WaitMachine::new(regex("READY"), None, false, 0.0, 30.0).unwrap();
    let mut memory = FrameMemory::new();
    assert_eq!(
        machine.feed(&format!("{START}{FRAME_BODY}{END}"), 0.1, &mut memory),
        None
    );
    let outcome = machine.feed("", 0.2, &mut memory).unwrap();
    let WaitOutcome::FrameDone(result) = outcome else {
        panic!("应当是帧结束: {outcome:?}");
    };
    assert!(result.text.contains("Linux board 6.0"));
    assert!(!result.text.contains('\x1b'));
    assert!(!result.text.contains("3008"));
}

#[test]
fn a_regex_hit_returns_early_with_a_note_while_the_frame_is_open() {
    let mut machine = WaitMachine::new(regex("READY"), None, false, 0.0, 30.0).unwrap();
    let mut memory = FrameMemory::new();
    let outcome = machine
        .feed(&format!("{START}now READY"), 0.1, &mut memory)
        .unwrap();
    let WaitOutcome::PatternHit { matched, note, .. } = outcome else {
        panic!("应当是 pattern 命中: {outcome:?}");
    };
    assert_eq!(matched, "READY");
    assert_eq!(
        note.as_deref(),
        Some("pattern 命中提前返回;命令帧尚未结束,输出可能不完整")
    );
}

#[test]
fn a_literal_hit_still_returns_early_but_never_carries_a_note() {
    // 旧版行为保留：字面量在累计文本里出现照样提前命中；
    // 但旧版字面量分支从不带 note（note 只在正则分支），帧开着也没有。
    let mut machine = WaitMachine::new(
        Pattern::compile("READY", false).unwrap(),
        None,
        false,
        0.0,
        30.0,
    )
    .unwrap();
    let mut memory = FrameMemory::new();
    let outcome = machine
        .feed(&format!("{START}now READY"), 0.1, &mut memory)
        .unwrap();
    let WaitOutcome::PatternHit { matched, note, .. } = outcome else {
        panic!("应当是 pattern 命中: {outcome:?}");
    };
    assert_eq!(matched, "READY");
    assert_eq!(note, None);
}

#[test]
fn after_grace_expires_the_machine_falls_back_to_pattern_and_idle() {
    // START 在宽限期（1.5 秒）外才到：不认领，走 pattern/idle 老路。
    let mut machine = WaitMachine::new(regex("没有的词"), Some(1.0), false, 0.0, 30.0).unwrap();
    let mut memory = FrameMemory::new();
    assert_eq!(machine.feed(START, 2.0, &mut memory), None);
    // 文本没再变，停稳 1 秒即结束。
    let outcome = machine.feed("", 3.5, &mut memory).unwrap();
    let WaitOutcome::IdleSettled { reason, .. } = outcome else {
        panic!("应当是停稳: {outcome:?}");
    };
    assert_eq!(reason, "输出停稳 1s,视为结束");
}

#[test]
fn idle_does_not_settle_while_a_frame_is_open() {
    let mut machine = WaitMachine::new(regex("没有的词"), Some(0.5), false, 0.0, 30.0).unwrap();
    let mut memory = FrameMemory::new();
    machine.feed(START, 0.1, &mut memory);
    // 帧开着：过了停稳时限也不判停稳，继续等帧边界。
    assert_eq!(machine.feed("", 5.0, &mut memory), None);
    // 帧一结束，立刻给帧结局。
    let outcome = machine.feed(END, 5.1, &mut memory).unwrap();
    assert!(matches!(outcome, WaitOutcome::FrameDone(_)));
}

#[test]
fn timeout_carries_the_recent_tail_and_a_note_when_the_frame_is_open() {
    // pattern=None 的 send_and_wait 路径：Never 永不匹配，等帧边界或超时。
    let mut machine = WaitMachine::new(Pattern::Never, Some(3600.0), true, 0.0, 1.0).unwrap();
    let mut memory = FrameMemory::new();
    let padding = "x".repeat(1600);
    assert_eq!(
        machine.feed(&format!("{padding}{START}"), 0.5, &mut memory),
        None
    );
    let outcome = machine.feed("", 1.0, &mut memory).unwrap();
    let WaitOutcome::Timeout {
        reason,
        recent_tail,
        note,
    } = outcome
    else {
        panic!("应当是超时: {outcome:?}");
    };
    assert_eq!(reason, "1s 内未出现 '(?!)x'");
    // 尾巴按字符截到 1500（旧版 [-1500:]），起始标记在尾巴末尾。
    assert_eq!(recent_tail.chars().count(), 1500);
    assert!(recent_tail.ends_with(START));
    assert_eq!(
        note.as_deref(),
        Some("命令帧未结束,命令可能仍在运行(下次调用会跳过本帧)")
    );
}

#[test]
fn data_arriving_at_or_after_the_deadline_is_not_processed() {
    let mut machine = WaitMachine::new(regex("没有的词"), None, false, 0.0, 1.0).unwrap();
    let mut memory = FrameMemory::new();
    assert_eq!(machine.feed("DATA", 0.9, &mut memory), None);
    // 过点后连数据都不再收：recent_tail 只有上一轮的 DATA。
    let outcome = machine.feed("MORE", 1.5, &mut memory).unwrap();
    let WaitOutcome::Timeout { recent_tail, .. } = outcome else {
        panic!("应当是超时: {outcome:?}");
    };
    assert_eq!(recent_tail, "DATA");
}

// ---- 附录 C 第 3 条的行为修正：字面量认帧边界 ----

#[test]
fn a_literal_pattern_counts_at_frame_end() {
    // 附录 C 第 3 条的触发路径：正文和 END 同一轮到，帧结束分支先于 pattern
    // 分支返回——旧版在这里 rx=None 判「未命中」，尽管帧输出里就有这个字面量。
    // 修正后：帧结束时按帧文本子串判断。
    let mut machine = WaitMachine::new(
        Pattern::compile("uname", false).unwrap(),
        None,
        false,
        0.0,
        30.0,
    )
    .unwrap();
    let mut memory = FrameMemory::new();
    // 第一轮：只有起始标记。
    assert_eq!(machine.feed(START, 0.1, &mut memory), None);
    // 第二轮：帧输出和结束标记一起到。
    let outcome = machine
        .feed(&format!("uname -a\r\n{END}"), 0.2, &mut memory)
        .unwrap();
    let WaitOutcome::FrameDone(result) = outcome else {
        panic!("应当是帧结束: {outcome:?}");
    };
    assert!(result.matched);
    assert_eq!(result.matched_text.as_deref(), Some("uname"));
    assert!(result.reason.is_none());
}

#[test]
fn a_regex_pattern_counts_at_frame_end_the_same_way() {
    let mut machine = WaitMachine::new(regex("Linux board"), None, false, 0.0, 30.0).unwrap();
    let mut memory = FrameMemory::new();
    assert_eq!(machine.feed(START, 0.1, &mut memory), None);
    let outcome = machine
        .feed(&format!("{FRAME_BODY}{END}"), 0.2, &mut memory)
        .unwrap();
    let WaitOutcome::FrameDone(result) = outcome else {
        panic!("应当是帧结束: {outcome:?}");
    };
    assert!(result.matched);
    assert_eq!(result.matched_text.as_deref(), Some("Linux board"));
}

#[test]
fn send_and_wait_without_pattern_treats_frame_end_as_a_hit() {
    // pattern=None 路径：帧结束即命中（frame_success_on_end）。
    let mut machine = WaitMachine::new(Pattern::Never, Some(2.0), true, 0.0, 30.0).unwrap();
    let mut memory = FrameMemory::new();
    machine.feed(START, 0.1, &mut memory);
    let outcome = machine.feed(END, 0.2, &mut memory).unwrap();
    let WaitOutcome::FrameDone(result) = outcome else {
        panic!("应当是帧结束: {outcome:?}");
    };
    assert!(result.matched);
    assert_eq!(result.exit, "success");
    assert!(result.matched_text.is_none());
}

#[test]
fn never_without_idle_is_rejected() {
    let error = WaitMachine::new(Pattern::Never, None, true, 0.0, 30.0).unwrap_err();
    assert_eq!(error, "pattern 与 idle 至少给一个");
}

// ---- 幂等性：认领过/见过的 uuid 不重复认领 ----

#[test]
fn a_seen_start_uuid_is_never_adopted_twice() {
    let mut memory = FrameMemory::new();
    // 第一次调用：帧开着时 pattern 提前返回（start uuid 已入记忆）。
    let mut first = WaitMachine::new(regex("READY"), None, false, 0.0, 30.0).unwrap();
    let outcome = first
        .feed(&format!("{START}READY"), 0.1, &mut memory)
        .unwrap();
    assert!(matches!(outcome, WaitOutcome::PatternHit { .. }));
    // 第二次调用（新机器、同一份记忆）：残留的起始标记不再被认领。
    let mut second = WaitMachine::new(regex("READY"), None, false, 0.2, 30.0).unwrap();
    assert_eq!(second.feed(START, 0.2, &mut memory), None);
}

#[test]
fn frame_text_cleaning_reuses_the_merged_scrubber() {
    // 帧文本里的控制序列用 05 的状态机洗：与旧版 _clean_text 在共享向量上一致。
    let mut scrubber = Scrubber::new();
    assert_eq!(scrubber.scrub("\x1b[0m正文\r\n干净"), "正文\n干净");
}
