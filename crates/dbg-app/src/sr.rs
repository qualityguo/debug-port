//! 收发页的实体：接收路径与显示日志。
//!
//! 显示日志是核心状态（ADR 0002）：日志模式（默认开）每帧占一整行，前缀用
//! [`log_prefix`]（时间戳、RX、字符集，网络连接带对端）；日志模式关时按 ASCII 或
//! HEX 显示。分片在 50 毫秒窗口内并成一帧，字节持续到达则不断顺延；来源对端变了
//! 先落旧帧，不和别的对端混成一行（旧 `_handle_rx` 的语义）。
//!
//! 对外壳的增量：每次追加一条带序号的文本事件（[`CoreEvent::PageLog`]），
//! 序号防缺口。两百万字符超限裁掉前一半，裁的是核心自己留的日志，
//! 推给外壳的增量不受影响——不重复、不跳字。

use std::time::Duration;

use bytes::BytesMut;
use dbg_core::charset::{CharsetDecoder, encode};
use dbg_core::hex::{checksum_bytes, parse_escapes, parse_hex_text, to_hex_display};
use dbg_core::log_prefix::log_prefix;
use dbg_core::wire::{SendChecksum, UpdateOptionsParams};
use tokio::time::Instant;

/// 接收分片合并窗口：字节流空闲该时长才认定一帧结束（附录 A.3 的 `RX_BURST_MS`）。
pub const RX_BURST: Duration = Duration::from_millis(50);
/// 显示日志的字符上限，超限裁掉前一半（附录 A.3 的 `MAX_TEXT_LEN`）。
pub const MAX_TEXT_LEN: usize = 2_000_000;
/// 自动换行间隔：默认 200 毫秒，合法范围 10 到 3,600,000 毫秒。
pub const WRAP_INTERVAL_DEFAULT_MS: u32 = 200;
pub const WRAP_INTERVAL_MIN_MS: u32 = 10;
pub const WRAP_INTERVAL_MAX_MS: u32 = 3_600_000;
/// 默认字符集（旧版两个编码下拉框的初值）。
pub const DEFAULT_CHARSET: &str = "gbk";

/// 显示日志的一次追加：推给订阅的外壳（[`CoreEvent::PageLog`]）。
#[derive(Debug, Clone, PartialEq)]
pub struct LogAppend {
    pub seq: u64,
    pub text: String,
}

/// 显示日志本体：追加文本、超限裁前一半、按行取尾部。
#[derive(Debug, Default)]
struct DisplayLog {
    text: String,
    /// 文本里的字符数，增量维护，免得每次裁剪都全量数一遍。
    chars: usize,
    /// 下一次追加的序号，从 1 起。
    seq: u64,
}

impl DisplayLog {
    /// 追加一段文本，返回它的序号。超限在这里裁。
    fn append(&mut self, text: &str) -> LogAppend {
        self.seq += 1;
        let seq = self.seq;
        self.text.push_str(text);
        self.chars += text.chars().count();
        self.trim();
        LogAppend {
            seq,
            text: text.to_owned(),
        }
    }

    /// 超过两百万字符时裁掉前一半（旧版 `_append_receive` 的裁法）。
    fn trim(&mut self) {
        if self.chars <= MAX_TEXT_LEN {
            return;
        }
        let cut = self.chars / 2;
        let offset = self
            .text
            .char_indices()
            .nth(cut)
            .map(|(index, _)| index)
            .unwrap_or(self.text.len());
        self.text.replace_range(..offset, "");
        self.chars -= cut;
    }

    /// 接收日志的尾部 `n` 行（旧版 `_screen` 的 `text.splitlines()[-40:]`）。
    /// 核心这份日志按 `\n` 分行。
    fn tail_lines(&self, n: usize) -> String {
        let start = self.text.lines().count().saturating_sub(n);
        self.text.lines().skip(start).collect::<Vec<_>>().join("\n")
    }
}

/// 收发页的实体状态。归 [`crate::page::PageSession`] 所有，核心消息循环之外谁都不碰。
pub struct SrState {
    // ---- 接收设置（旧版左侧设置栏） ----
    /// HEX 显示：整帧一行 `DE AD 01`。日志模式开时这项不参与显示。
    hex: bool,
    /// 日志模式：每帧带前缀占一整行。默认开。
    log_mode: bool,
    /// 自动换行：只在日志模式关时生效。
    wrap: bool,
    wrap_interval_ms: u32,
    /// 暂停显示：显示、计数、记录全停。游标照常喂，字节流照常推。
    paused: bool,

    // ---- 字符集：接收、发送各一份，默认 GBK ----
    rx_charset: String,
    tx_charset: String,
    /// 显示路径的增量解码器，每页面一份，跨帧连续：半字符留到下一帧。
    rx_decoder: CharsetDecoder,

    // ---- 发送设置（旧版右侧发送设置栏）----
    /// HEX 发送（false = ASCII，旧版发送区的单选钮）。send 按当下选项发。
    tx_hex: bool,
    /// 解析转义：ASCII 发送时把 `\n`、`\xHH` 等解析成对应字节（04 的 parse_escapes）。
    send_escape: bool,
    /// 自动校验方式（旧版发送设置的自动校验），默认不校验。
    send_checksum: SendChecksum,
    /// 自动回车：发送末尾补 `\r\n`（收发页的回车；终端页的 Enter 是 `\r`）。
    send_newline: bool,
    /// 发送框内容。人打字由界面（M4）经选项命令同步，send 命令也写它。
    send_edit: String,

    // ---- 显示日志与它的定时器 ----
    log: DisplayLog,
    /// 分片合并缓冲：一次性写入日志的原始字节。
    burst: BytesMut,
    /// 首字节的来源对端与到达时刻，日志行用它。
    burst_peer: String,
    burst_ts: Option<jiff::ZonedDateTime>,
    burst_deadline: Option<Instant>,
    /// 自动换行的单发定时器：新帧追加时重新上弦，静默到期补一个换行。
    wrap_deadline: Option<Instant>,

    // ---- 计数 ----
    rx_count: u64,
    tx_count: u64,

    /// 待推送的日志增量：核心处理完手头这条消息后统一取走，推给订阅的外壳。
    pending: Vec<LogAppend>,
}

impl SrState {
    pub fn new() -> Self {
        Self {
            hex: false,
            log_mode: true,
            wrap: false,
            wrap_interval_ms: WRAP_INTERVAL_DEFAULT_MS,
            paused: false,
            rx_charset: DEFAULT_CHARSET.to_owned(),
            tx_charset: DEFAULT_CHARSET.to_owned(),
            rx_decoder: CharsetDecoder::new(DEFAULT_CHARSET).expect("默认字符集一定认识"),
            tx_hex: false,
            send_escape: false,
            send_checksum: SendChecksum::Off,
            send_newline: false,
            send_edit: String::new(),
            log: DisplayLog::default(),
            burst: BytesMut::new(),
            burst_peer: String::new(),
            burst_ts: None,
            burst_deadline: None,
            wrap_deadline: None,
            rx_count: 0,
            tx_count: 0,
            pending: Vec::new(),
        }
    }

    /// 取走攒下的日志增量（推给订阅的外壳用）。
    pub fn drain_appends(&mut self) -> Vec<LogAppend> {
        std::mem::take(&mut self.pending)
    }

    // ---- 接收路径 ----

    /// 一片新到的数据。旧 `_handle_rx` 的顺序：暂停时直接返回（显示、计数全停），
    /// 对端变了先落旧帧，字节攒进合并缓冲并把窗口顺延。
    pub fn receive(&mut self, data: &[u8], peer: Option<&str>) {
        if self.paused {
            return; // 暂停：不再接收数据（游标和字节流在会话那层已经喂过了）
        }
        self.rx_count += data.len() as u64;
        let peer = peer.unwrap_or("");
        if !self.burst.is_empty() && peer != self.burst_peer {
            self.flush_burst(); // 来源对端变了：旧包先落日志，不和别的对端混成一行
        }
        if self.burst.is_empty() {
            self.burst_ts = Some(jiff::ZonedDateTime::now());
            self.burst_peer = peer.to_owned();
        }
        self.burst.extend_from_slice(data);
        // 字节持续到达则不断顺延，空闲才算一帧结束。
        self.burst_deadline = Some(Instant::now() + RX_BURST);
    }

    /// 合并缓冲里的字节落一条日志（旧 `_flush_rx_burst`）。
    /// 暂停期间到点的帧直接丢弃，保持显示冻结。
    pub fn flush_burst(&mut self) {
        self.burst_deadline = None;
        let data = std::mem::take(&mut self.burst);
        let peer = std::mem::take(&mut self.burst_peer);
        let ts = self.burst_ts.take();
        if data.is_empty() {
            return;
        }
        if self.paused {
            return;
        }
        let raw = if self.hex {
            to_hex_display(&data)
        } else {
            // 增量解码，半字符留到下一帧（解码器每页面一份，跨帧连续）。
            self.rx_decoder.feed(&data)
        };
        let text = if self.log_mode {
            format!(
                "{}{raw}",
                log_prefix("RX", &self.rx_charset, &peer, ts.as_ref())
            )
        } else {
            raw
        };
        self.append_frame(text);
    }

    /// 数据静默超过了自动换行间隔：日志模式关时补一个换行（旧 `_wrap_newline`）。
    fn wrap_due(&mut self, now: Instant) {
        let Some(deadline) = self.wrap_deadline else {
            return;
        };
        if deadline > now {
            return;
        }
        self.wrap_deadline = None; // 单发：到期就摘，暂停时也不补
        if self.paused || !self.wrap || self.log_mode {
            return;
        }
        // 换行自己不再上弦（旧版 _wrap_newline 直接插文本，不走 _append_receive）。
        let append = self.log.append("\n");
        self.pending.push(append);
    }

    /// 到点的定时器：合并窗口先落帧，换行定时器再补换行。
    pub fn fire_timers(&mut self, now: Instant) {
        if self.burst_deadline.is_some_and(|deadline| deadline <= now) {
            self.flush_burst();
        }
        self.wrap_due(now);
    }

    /// 下一个要醒的定时器，核心的 select 用它睡。
    pub fn next_deadline(&self) -> Option<Instant> {
        match (self.burst_deadline, self.wrap_deadline) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (Some(a), None) | (None, Some(a)) => Some(a),
            (None, None) => None,
        }
    }

    /// 追加进显示日志（旧 `_append_receive` 的换行规则）：
    /// 日志模式每帧补一个换行整行落；日志模式关且开着自动换行时不补
    /// （静默超间隔由换行定时器补），并给定时器重新上弦；其余补一个换行。
    fn append_frame(&mut self, text: String) {
        let line = if self.wrap && !self.log_mode {
            // 给换行定时器重新上弦（间隔此刻还合法，set_options 校验过）。
            self.wrap_deadline =
                Some(Instant::now() + Duration::from_millis(self.wrap_interval_ms as u64));
            text
        } else {
            format!("{text}\n")
        };
        let append = self.log.append(&line);
        self.pending.push(append);
    }

    /// `screen` 的收发页半边：接收日志的尾部 40 行。
    pub fn screen_tail(&self) -> String {
        self.log.tail_lines(40)
    }

    // ---- 发送路径（旧版 do_send：等同人点一次发送按钮） ----

    /// 发送框填入文本：ASCII 模式、转义解析勾上（旧 `_send`：AI 文本走界面
    /// 同一套转义解析，人在发送框里看得见 AI 写了什么）。
    pub fn fill_text(&mut self, text: &str) {
        self.send_edit = text.to_owned();
        self.tx_hex = false;
        self.send_escape = true;
    }

    /// 发送框填入 HEX 的显示格式（旧 `_send`：`to_hex_display(parse_hex_text(hex))`），
    /// 转义解析关掉——转义只在 ASCII 模式参与。
    pub fn fill_hex_display(&mut self, display: String) {
        self.send_edit = display;
        self.tx_hex = true;
        self.send_escape = false;
    }

    /// 自动回车选项置成 `on`（旧 `_send` 的 `newline_check.setChecked`）。
    pub fn set_send_newline(&mut self, on: bool) {
        self.send_newline = on;
    }

    /// 发送的准备阶段（旧 do_send 的取内容、转义、编码、补回车、加校验）：回来
    /// 要写的字节和 TX 行用的显示文本。Err 是旧版状态栏提示的原话。
    pub(crate) fn prepare_payload(&mut self) -> Result<(Vec<u8>, String), String> {
        let (mut data, display) = if self.tx_hex {
            let data = parse_hex_text(&self.send_edit)?;
            let display = to_hex_display(&data);
            (data, display)
        } else {
            let text = self.send_edit.clone();
            if text.is_empty() {
                return Err("发送内容为空".to_owned());
            }
            let text = if self.send_escape {
                parse_escapes(&text) // 转义符解析成对应字符再编码（旧 do_send）
            } else {
                text
            };
            let data = encode(&self.tx_charset, &text)?;
            (data, text)
        };
        if self.send_newline {
            // 收发页的自动回车补 \r\n（终端页的 Enter 才是 \r）。
            data.extend_from_slice(b"\r\n");
        }
        if let Some(method) = self.send_checksum.method_name() {
            // 自动校验在补完回车之后追加（旧 do_send 的顺序：校验盖住回车字节）。
            data = checksum_bytes(&data, method);
        }
        Ok((data, display))
    }

    /// 发送成功后的记账（旧 do_send 的 `n > 0` 分支）：TX 计数加实发字节；
    /// 日志模式开时发送也回显一行，格式与界面一致。
    pub(crate) fn note_sent(&mut self, sent: usize, display: &str, peer: &str) {
        self.tx_count += sent as u64;
        if self.log_mode {
            let prefix = log_prefix("TX", &self.tx_charset, peer, None);
            self.append_frame(format!("{prefix}{display}"));
        }
    }

    /// send 命令的收尾（旧 `_send` 的补行规则）：日志模式关时发送路径不回显 TX，
    /// AI 发的内容必须留在界面日志里供人核对，补一行与界面格式一致的 TX 行
    /// （正文用发送框原文，对端一栏照旧留空）。没发出去就不补。
    pub fn supplement_tx_line(&mut self, sent: u64) {
        if sent == 0 || self.log_mode {
            return; // 没发出去不补；日志模式开时 do_send 已回显，不重复
        }
        let prefix = log_prefix("TX", &self.tx_charset, "", None);
        self.append_frame(format!("{prefix}{}", self.send_edit));
    }

    // ---- 选项与字符集 ----

    /// 收发页的选项更新。字符集切换前先把旧编码攒着的字节按旧编码落盘
    /// （旧 `_set_encoding` 的做法），再换解码器。
    pub fn set_options(&mut self, options: &UpdateOptionsParams) -> Result<(), String> {
        if let Some(hex) = options.hex {
            self.hex = hex;
        }
        if let Some(log_mode) = options.log_mode {
            self.log_mode = log_mode;
        }
        if let Some(wrap) = options.wrap {
            self.wrap = wrap;
        }
        if let Some(ms) = options.wrap_interval_ms {
            // 间隔非法回默认 200（合法范围 10..=3,600,000，附录 A.3）。
            self.wrap_interval_ms = if (WRAP_INTERVAL_MIN_MS..=WRAP_INTERVAL_MAX_MS).contains(&ms) {
                ms
            } else {
                WRAP_INTERVAL_DEFAULT_MS
            };
        }
        if let Some(paused) = options.paused {
            self.paused = paused;
        }
        if let Some(label) = &options.rx_charset {
            self.set_rx_charset(label)?;
        }
        if let Some(label) = &options.tx_charset {
            // 发送字符集只存着，票 14 的发送路径用它编码。
            self.tx_charset = valid_charset(label)?;
        }
        if let Some(on) = options.send_escape {
            self.send_escape = on;
        }
        if let Some(method) = options.send_checksum {
            self.send_checksum = method;
        }
        Ok(())
    }

    fn set_rx_charset(&mut self, label: &str) -> Result<(), String> {
        let label = valid_charset(label)?;
        if label == self.rx_charset {
            return Ok(());
        }
        self.flush_burst(); // 旧编码攒下的字节按旧编码落盘，再换解码器
        self.rx_charset = label;
        self.rx_decoder = CharsetDecoder::new(&self.rx_charset).expect("字符集已校验过");
        Ok(())
    }

    pub fn rx_charset(&self) -> &str {
        &self.rx_charset
    }

    // ---- 计数 ----

    pub fn counters(&self) -> (u64, u64) {
        (self.rx_count, self.tx_count)
    }

    pub fn clear_counters(&mut self) {
        self.rx_count = 0;
        self.tx_count = 0;
    }
}

/// 字符集标签沿用旧版菜单里的两个值。不认识的标签报错（旧版解码器的报错原话）。
fn valid_charset(label: &str) -> Result<String, String> {
    match label {
        "gbk" | "utf-8" => Ok(label.to_owned()),
        other => Err(format!("不认识的字符集:{other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 不带定时器的裸实体：定时器用的 `Instant` 只有 next_deadline 的观察需要。
    fn sr() -> SrState {
        SrState::new()
    }

    #[test]
    fn display_log_trims_the_front_half_over_the_cap_and_keeps_pushing() {
        let mut log = DisplayLog::default();
        // 300 万字符，分 30 次、每次 10 万字符追加。
        let chunk = "x".repeat(100_000);
        let mut seqs = Vec::new();
        for _ in 0..30 {
            seqs.push(log.append(&chunk).seq);
        }
        assert_eq!(seqs, (1..=30).collect::<Vec<_>>(), "序号连续，一个不跳");
        // 裁剪后留下的不超过上限，且裁的是前一半：300 万进去，剩 195 万。
        assert!(log.chars <= MAX_TEXT_LEN, "超限要裁：{}", log.chars);
        assert_eq!(log.chars, 1_950_000, "300 万字符裁完剩后半段");
    }

    #[test]
    fn display_log_tail_lines_returns_the_last_lines_without_trailing_newline() {
        let mut log = DisplayLog::default();
        for i in 0..5 {
            log.append(&format!("line{i}\n"));
        }
        assert_eq!(log.tail_lines(2), "line3\nline4");
        assert_eq!(log.tail_lines(10), "line0\nline1\nline2\nline3\nline4");
        let empty = DisplayLog::default();
        assert_eq!(empty.tail_lines(40), "");
    }

    #[test]
    fn trim_cut_lands_on_a_char_boundary() {
        let mut log = DisplayLog::default();
        // 210 万字符超限：裁剪点落在字符边界上，不能撕开 UTF-8。
        let chunk = "汉".repeat(2_100_000);
        log.append(&chunk);
        assert!(log.chars <= MAX_TEXT_LEN);
        assert_eq!(log.chars, 1_050_000);
        assert_eq!(log.text.chars().count(), log.chars, "字符计数和文本一致");
    }

    /// 日志模式关、自动换行开的实体，好让追加给换行定时器上弦。
    fn wrapping_sr(interval_ms: Option<u32>) -> SrState {
        let mut state = sr();
        state
            .set_options(&dbg_core::wire::UpdateOptionsParams {
                page: "gui:0".into(),
                log_mode: Some(false),
                wrap: Some(true),
                wrap_interval_ms: interval_ms,
                ..Default::default()
            })
            .unwrap();
        state
    }

    #[test]
    fn illegal_wrap_interval_falls_back_to_the_default() {
        let mut state = wrapping_sr(Some(0));
        // 存下的是默认 200，不是出界的 0：观察点是下一次换行上弦的时长。
        let now = Instant::now();
        state.append_frame("a".into());
        let deadline = state.next_deadline().unwrap();
        let armed = deadline - now;
        assert!(
            armed >= Duration::from_millis(150) && armed <= Duration::from_millis(250),
            "非法间隔该回 200 毫秒，实际 {armed:?}"
        );
    }

    #[test]
    fn wrap_interval_out_of_range_clamps_to_the_default_not_the_boundary() {
        let mut state = wrapping_sr(Some(9));
        let now = Instant::now();
        state.append_frame("a".into());
        let armed = state.next_deadline().unwrap() - now;
        assert!(
            armed >= Duration::from_millis(150) && armed <= Duration::from_millis(250),
            "出界间隔（<10）按非法回 200 毫秒，实际 {armed:?}"
        );
    }

    #[test]
    fn an_unknown_charset_label_is_rejected_without_changing_anything() {
        let mut state = sr();
        let options = dbg_core::wire::UpdateOptionsParams {
            page: "gui:0".into(),
            rx_charset: Some("ebcdic".into()),
            ..Default::default()
        };
        let error = state.set_options(&options).unwrap_err();
        assert_eq!(error, "不认识的字符集:ebcdic");
        assert_eq!(state.rx_charset(), "gbk");
    }
}
