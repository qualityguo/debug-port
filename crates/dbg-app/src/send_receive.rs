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
use dbg_core::wire::{RecordKind, SendChecksum, UpdateOptionsParams};
use tokio::time::Instant;

use crate::record::RecordFile;

/// 接收分片合并窗口：字节流空闲该时长才认定一帧结束（附录 A.3 的 `RX_BURST_MS`）。
pub const RX_BURST: Duration = Duration::from_millis(50);
/// 显示日志的字符上限，超限裁掉前一半（附录 A.3 的 `MAX_TEXT_LEN`）。
pub const MAX_TEXT_LEN: usize = 2_000_000;
/// 自动换行间隔：默认 200 毫秒，合法范围 10 到 3,600,000 毫秒。
pub const WRAP_INTERVAL_DEFAULT_MS: u32 = 200;
pub const WRAP_INTERVAL_MIN_MS: u32 = 10;
pub const WRAP_INTERVAL_MAX_MS: u32 = 3_600_000;
/// 循环发送周期：默认 3000 毫秒，合法范围同自动换行。非法回默认 3000
/// （附录 C 第 4 条的行为修正：旧版回 200 是笔误）。
pub const AUTOSEND_INTERVAL_DEFAULT_MS: u32 = 3000;
pub const AUTOSEND_INTERVAL_MIN_MS: u32 = 10;
pub const AUTOSEND_INTERVAL_MAX_MS: u32 = 3_600_000;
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

    /// 完整显示日志（旧版 `_log` 的 `page.receive_edit.toPlainText()`）。
    fn full_text(&self) -> String {
        self.text.clone()
    }
}

/// 开着的记录：文件句柄和所选类型。停止记录或关页时整个丢掉，句柄随之关闭。
struct SendReceiveRecord {
    file: RecordFile,
    kind: RecordKind,
}

/// 收发页的实体状态。归 [`crate::page::PageSession`] 所有，核心消息循环之外谁都不碰。
pub struct SendReceiveState {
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
    /// 收发分区显示（票 config-popup/04）：数据日志并排拆「收」「发」两栏。
    /// 核心只存取——方向标记在日志行前缀里，过滤显示归外壳；默认关。
    rx_tx_split: bool,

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
    /// 循环发送开着没有。周期在开启那一刻定死（旧 QTimer::start 的语义），
    /// 之后改周期输入框（选项）不影响跑着的循环，重开才换。
    autosend: bool,
    autosend_interval_ms: u32,
    /// 循环发送的下一发时刻；停止即摘。
    autosend_deadline: Option<Instant>,
    /// 文件数据源：勾上时发送内容取文件原始字节（旧 file_check）。
    send_file: bool,
    /// 数据源文件路径，界面选好后交给核心读（ADR 0005：文件由核心读写）。
    send_file_path: Option<String>,
    /// UDP 的发送目标（远程主机栏的值，`ip:port`）。本机 bind 归连接方式的
    /// NetTarget，这一项只管发往哪儿；send 路径读它当对端，None = 还没填。
    udp_remote: Option<String>,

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

    /// 开着的记录文件。路径由页面存着，记录与数据源共用。
    record: Option<SendReceiveRecord>,

    /// 待推送的日志增量：核心处理完手头这条消息后统一取走，推给订阅的外壳。
    pending: Vec<LogAppend>,
}

impl SendReceiveState {
    pub fn new() -> Self {
        Self {
            hex: false,
            log_mode: true,
            wrap: false,
            wrap_interval_ms: WRAP_INTERVAL_DEFAULT_MS,
            paused: false,
            rx_tx_split: false,
            rx_charset: DEFAULT_CHARSET.to_owned(),
            tx_charset: DEFAULT_CHARSET.to_owned(),
            rx_decoder: CharsetDecoder::new(DEFAULT_CHARSET).expect("默认字符集一定认识"),
            tx_hex: false,
            send_escape: false,
            send_checksum: SendChecksum::Off,
            send_newline: false,
            send_edit: String::new(),
            autosend: false,
            autosend_interval_ms: AUTOSEND_INTERVAL_DEFAULT_MS,
            autosend_deadline: None,
            send_file: false,
            send_file_path: None,
            udp_remote: None,
            log: DisplayLog::default(),
            burst: BytesMut::new(),
            burst_peer: String::new(),
            burst_ts: None,
            burst_deadline: None,
            wrap_deadline: None,
            rx_count: 0,
            tx_count: 0,
            record: None,
            pending: Vec::new(),
        }
    }

    /// UDP 的发送目标（远程主机栏）。send 路径读它当对端；None = 还没填。
    pub fn udp_remote(&self) -> Option<&str> {
        self.udp_remote.as_deref()
    }

    /// 开始记录：追加打开选中的路径。打不开就报错，状态不变。`limit` 是按
    /// 大小拆分的单文件限额（None = 不拆分，一路写到底；机制在 RecordFile）。
    pub fn start_record(
        &mut self,
        path: &str,
        kind: RecordKind,
        limit: Option<u64>,
    ) -> Result<(), String> {
        if self.record.is_some() {
            return Err("已在记录中，先停止记录".to_owned());
        }
        self.record = Some(SendReceiveRecord {
            file: RecordFile::open_split(path, limit)?,
            kind,
        });
        Ok(())
    }

    /// 停止记录：句柄关掉。选中的路径留在页面上（刷新后还在）。
    pub fn stop_record(&mut self) {
        self.record = None;
    }

    /// 记录开着没有（[`PageInfo::recording`] 的来源，票 26）。
    pub fn recording(&self) -> bool {
        self.record.is_some()
    }

    /// 文件数据源开着没有（[`PageInfo::send_file`] 的来源，票 26）。
    pub fn send_file(&self) -> bool {
        self.send_file
    }

    /// 一帧落记录文件（旧 `_write_log`）：数据文件只写原始数据，
    /// 日志文件写带时间戳、方向、字符集的整行。写不进去就停下，别反复报。
    ///
    /// 与旧版的一处偏差：旧版写日志类型时前缀跟显示日志模式走（模式关着落盘
    /// 裸数据），这里无条件带前缀。已按方案第 10 节第 17 条追认维持新版
    /// （2026-12-07，记录与显示解耦）。
    fn write_record(
        &mut self,
        direction: &str,
        charset: &str,
        raw: &str,
        peer: &str,
        ts: Option<&jiff::ZonedDateTime>,
    ) {
        let Some(record) = self.record.take() else {
            return;
        };
        let SendReceiveRecord { file, kind } = record;
        let prefix = log_prefix(direction, charset, peer, ts);
        let line = match kind {
            RecordKind::Data => raw.to_owned(),
            RecordKind::Log => format!("{prefix}{raw}"),
        };
        // 写不进去就停记录（record.rs 的一处收口）：只警告一次，句柄随记录丢掉。
        self.record = file
            .write_line_or_stop(&line)
            .map(|file| SendReceiveRecord { file, kind });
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
        // 记录与显示解耦：暂停已经在上面挡掉，这里一律按所选类型落盘；
        // 日志文件不跟显示模式走，每行都带前缀（本票的验收合同）。
        let charset = self.rx_charset.clone();
        self.write_record("RX", &charset, &raw, &peer, ts.as_ref());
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
        self.burst_deadline
            .into_iter()
            .chain(self.wrap_deadline)
            .chain(self.autosend_deadline)
            .min()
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

    /// `log` 的收发页半边：完整显示日志（含 TX 回显行）。
    pub fn log_text(&self) -> String {
        self.log.full_text()
    }

    /// 选中数据源/记录共用路径的另一个入口（`select_path`）：空 = 取消选择，
    /// 数据源跟着取消勾选（旧版取消选文件则不勾选）。
    pub fn set_send_file_path(&mut self, path: Option<String>) {
        if path.is_none() {
            self.send_file = false;
        }
        self.send_file_path = path;
    }

    // ---- 发送路径（旧版 do_send：等同人点一次发送按钮） ----

    /// 发送框内容（页面状态）：`pages`/回答里读回去（人机共享屏幕的读回半边）。
    pub fn send_edit(&self) -> &str {
        &self.send_edit
    }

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
        let (mut data, display) = if self.send_file {
            // 文件数据源：直接发文件内容（旧 do_send 的文件分支，不走发送框）。
            // 文件由核心读写（ADR 0005）；旧版在主线程上同步读，这里也一样。
            let path = self
                .send_file_path
                .clone()
                .ok_or_else(|| "请先选择数据源文件".to_owned())?;
            let bytes = std::fs::read(&path).map_err(|error| format!("读取文件失败:{error}"))?;
            if bytes.is_empty() {
                return Err("文件内容为空".to_owned());
            }
            let display = to_hex_display(&bytes);
            (bytes, display)
        } else if self.tx_hex {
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
    /// 日志模式开时发送也回显一行，格式与界面一致。暂停期间全停（spec story 34
    /// 「显示、计数和记录都停住」对两个方向都算数；票 20 Comments 只是观察，
    /// 不是裁决）——字节照常写出去，这半边归会话那层。
    pub(crate) fn note_sent(&mut self, sent: usize, display: &str, peer: &str) {
        if self.paused {
            return;
        }
        self.tx_count += sent as u64;
        // 发送也落记录文件（旧 do_send 的 `_write_log(sent, line)`）：数据文件存发送
        // 文本原文，日志文件加 TX 前缀；与显示模式无关，和接收同一条规则。
        let charset = self.tx_charset.clone();
        self.write_record("TX", &charset, display, peer, None);
        if self.log_mode {
            let prefix = log_prefix("TX", &self.tx_charset, peer, None);
            self.append_frame(format!("{prefix}{display}"));
        }
    }

    /// send 命令的收尾（旧 `_send` 的补行规则）：日志模式关时发送路径不回显 TX，
    /// AI 发的内容必须留在界面日志里供人核对，补一行与界面格式一致的 TX 行
    /// （正文用发送框原文，对端一栏照旧留空）。没发出去就不补；暂停期间也不补
    /// （显示停住对 TX 同样算数，见 note_sent 的注释）。
    pub fn supplement_tx_line(&mut self, sent: u64) {
        if sent == 0 || self.log_mode || self.paused {
            return; // 没发出去不补；日志模式开时 do_send 已回显，不重复
        }
        let prefix = log_prefix("TX", &self.tx_charset, "", None);
        self.append_frame(format!("{prefix}{}", self.send_edit));
    }

    /// 循环发送到点了：把下一次的上弦做掉，让调用方去发（旧 QTimer：间隔在
    /// 开启那一刻定死，触发后按它重新上弦）。
    pub fn take_autosend_due(&mut self, now: Instant) -> bool {
        let Some(deadline) = self.autosend_deadline else {
            return false;
        };
        if deadline > now {
            return false;
        }
        self.autosend_deadline =
            Some(now + Duration::from_millis(self.autosend_interval_ms as u64));
        true
    }

    /// 循环发送停了（界面取消、连接断开随 close_port 弹回）：勾也去掉，定时器摘掉。
    pub fn stop_autosend(&mut self) {
        self.autosend = false;
        self.autosend_deadline = None;
    }

    // ---- 选项与字符集 ----

    /// 收发页的选项更新。字符集切换前先把旧编码攒着的字节按旧编码落盘
    /// （旧 `_set_encoding` 的做法），再换解码器。`connected` 是页面此刻连着没有：
    /// 循环发送没连接时开启被拒绝（旧版弹回勾选框），这个判定归会话那层带进来。
    pub fn set_options(
        &mut self,
        options: &UpdateOptionsParams,
        connected: bool,
    ) -> Result<(), String> {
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
        if let Some(on) = options.rx_tx_split {
            self.rx_tx_split = on;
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
        if let Some(on) = options.send_hex {
            self.tx_hex = on;
        }
        if let Some(on) = options.send_newline {
            self.send_newline = on;
        }
        if let Some(text) = &options.send_text {
            self.send_edit = text.clone();
        }
        if let Some(path) = &options.send_file_path {
            if path.is_empty() {
                // 取消选择：路径清掉，数据源回到未勾选（旧版取消选文件则不勾选）。
                self.send_file = false;
                self.send_file_path = None;
            } else {
                self.send_file_path = Some(path.clone());
            }
        }
        if let Some(on) = options.send_file_source {
            if on {
                if self.send_file_path.is_none() {
                    return Err("请先选择数据源文件".to_owned());
                }
                self.send_file = true;
            } else {
                // 关掉连路径一起清（旧 on_send_file_toggled(False)：self._send_file_path = None）。
                self.send_file = false;
                self.send_file_path = None;
            }
        }
        if let Some(ms) = options.autosend_interval_ms {
            // 周期非法回默认 3000（附录 C 第 4 条的行为修正，旧版回 200）。
            self.autosend_interval_ms =
                if (AUTOSEND_INTERVAL_MIN_MS..=AUTOSEND_INTERVAL_MAX_MS).contains(&ms) {
                    ms
                } else {
                    AUTOSEND_INTERVAL_DEFAULT_MS
                };
        }
        if let Some(on) = options.autosend {
            if on {
                if !connected {
                    return Err("请先打开连接再启用循环发送".to_owned());
                }
                if !self.autosend {
                    // 已开着的不重启（旧版重复 setChecked(True) 不发信号）；
                    // 周期用此刻校验过的值，开启那一刻定死。
                    self.autosend = true;
                    self.autosend_deadline = Some(
                        Instant::now() + Duration::from_millis(self.autosend_interval_ms as u64),
                    );
                }
            } else {
                self.stop_autosend();
            }
        }
        if let Some(remote) = &options.udp_remote {
            // UDP 的发送目标（远程主机栏）。空串 = 清掉；格式在 send 路径权威
            // 预检（报错能回到调用方），这里只存。
            self.udp_remote = if remote.is_empty() {
                None
            } else {
                Some(remote.clone())
            };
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
    fn sr() -> SendReceiveState {
        SendReceiveState::new()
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
    fn wrapping_sr(interval_ms: Option<u32>) -> SendReceiveState {
        let mut state = sr();
        state
            .set_options(
                &dbg_core::wire::UpdateOptionsParams {
                    page: "gui:0".into(),
                    log_mode: Some(false),
                    wrap: Some(true),
                    wrap_interval_ms: interval_ms,
                    ..Default::default()
                },
                true,
            )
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

    // ---- 暂停对 TX 也是全停（spec story 34「显示、计数和记录都停住」；评审 B） ----
    // 旧实现只挡接收路径（票 20 Comments 记的是观察，不是裁决）；没有接口侧的
    // 既有决定，spec 的字面义胜出：note_sent 与补行在暂停期间不再动显示/计数/记录。

    /// 一条测试一个自己的记录文件路径：互不踩，测完自己扫。
    fn record_path(tag: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!(
            "debug-port-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ))
    }

    #[test]
    fn pause_stops_tx_display_count_and_record_too() {
        let mut state = sr();
        let path = record_path("pause-tx");
        state
            .start_record(path.to_str().unwrap(), RecordKind::Log, None)
            .unwrap();
        state
            .set_options(
                &dbg_core::wire::UpdateOptionsParams {
                    page: "gui:0".into(),
                    paused: Some(true),
                    ..Default::default()
                },
                true,
            )
            .unwrap();

        state.note_sent(3, "abc", "");
        state.supplement_tx_line(3);

        assert_eq!(state.counters().1, 0, "TX 计数也停");
        assert_eq!(state.log_text(), "", "TX 显示行也停");
        assert!(state.drain_appends().is_empty(), "推给外壳的 TX 行也停");
        assert_eq!(
            std::fs::read_to_string(&path).unwrap_or_default(),
            "",
            "TX 记录也停"
        );
        std::fs::remove_file(&path).ok();

        // 恢复后 TX 照常记账、照常上屏。
        state
            .set_options(
                &dbg_core::wire::UpdateOptionsParams {
                    page: "gui:0".into(),
                    paused: Some(false),
                    ..Default::default()
                },
                true,
            )
            .unwrap();
        state.note_sent(3, "abc", "");
        assert_eq!(state.counters().1, 3, "恢复后计数照常");
        let text = state.log_text();
        assert!(
            text.ends_with("[TX][GBK]abc\n"),
            "恢复后 TX 行照常上屏：{text:?}"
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
        let error = state.set_options(&options, true).unwrap_err();
        assert_eq!(error, "不认识的字符集:ebcdic");
        assert_eq!(state.rx_charset(), "gbk");
    }

    // ---- 循环发送的周期校验（附录 C 第 4 条的行为修正：非法回 3000，不是 200） ----

    use crate::send_receive::{
        AUTOSEND_INTERVAL_DEFAULT_MS, AUTOSEND_INTERVAL_MAX_MS, AUTOSEND_INTERVAL_MIN_MS,
    };

    /// 周期存的是校验过的值：非法回默认 3000，边界值原样收下。
    #[test]
    fn illegal_loop_intervals_fall_back_to_3000_and_boundaries_are_kept() {
        let mut state = sr();
        for (given, expected) in [
            (0, AUTOSEND_INTERVAL_DEFAULT_MS),
            (9, AUTOSEND_INTERVAL_DEFAULT_MS),
            (AUTOSEND_INTERVAL_MAX_MS + 1, AUTOSEND_INTERVAL_DEFAULT_MS),
            (AUTOSEND_INTERVAL_MIN_MS, AUTOSEND_INTERVAL_MIN_MS),
            (3000, 3000),
            (AUTOSEND_INTERVAL_MAX_MS, AUTOSEND_INTERVAL_MAX_MS),
        ] {
            let options = dbg_core::wire::UpdateOptionsParams {
                page: "gui:0".into(),
                autosend_interval_ms: Some(given),
                ..Default::default()
            };
            state.set_options(&options, true).unwrap();
            assert_eq!(state.autosend_interval_ms, expected, "给的 {given}");
        }
    }

    /// 没连接时开启被拒绝（旧版弹回勾选框，接口这层返回错误），开着也不上弦。
    #[test]
    fn enabling_loop_send_without_a_connection_is_rejected_and_leaves_no_timer() {
        let mut state = sr();
        let options = dbg_core::wire::UpdateOptionsParams {
            page: "gui:0".into(),
            autosend: Some(true),
            ..Default::default()
        };
        let error = state.set_options(&options, false).unwrap_err();
        assert_eq!(error, "请先打开连接再启用循环发送");
        assert!(!state.autosend);
        assert_eq!(state.next_deadline(), None, "没有定时器上弦");
    }

    /// 开启后定时器上弦，停了就摘掉；到点重新上弦。
    #[test]
    fn loop_send_timer_arms_on_enable_disarms_on_stop_and_rearms_when_due() {
        let mut state = sr();
        let options = dbg_core::wire::UpdateOptionsParams {
            page: "gui:0".into(),
            autosend: Some(true),
            autosend_interval_ms: Some(10),
            ..Default::default()
        };
        state.set_options(&options, true).unwrap();
        assert!(state.autosend);
        let now = Instant::now();
        let armed = state.next_deadline().unwrap() - now;
        assert!(
            armed >= Duration::from_millis(5) && armed <= Duration::from_millis(15),
            "周期 10 毫秒：{armed:?}"
        );

        // 没到点不触发；到点触发一次并按周期重新上弦（上弦用传入的时刻，纯函数）。
        assert!(!state.take_autosend_due(now + Duration::from_millis(5)));
        let due = now + Duration::from_millis(15);
        assert!(state.take_autosend_due(due));
        assert_eq!(
            state.next_deadline(),
            Some(due + Duration::from_millis(10)),
            "触发后按周期重新上弦"
        );

        // 停止：勾也去掉，定时器摘掉（旧 close_port 的弹回）。
        state.stop_autosend();
        assert!(!state.autosend);
        assert_eq!(state.next_deadline(), None);
    }

    // ---- 收发分区显示（票 config-popup/04）：唯一新增选项。核心侧按最小改法
    //  只做存取（显示日志条目本来带 RX/TX 方向标记，外壳按选项过滤显示），
    //  默认关 = 现状单栏混合。 ----

    #[test]
    fn rx_tx_split_option_stores_and_defaults_to_off() {
        let mut state = sr();
        assert!(!state.rx_tx_split, "默认关（单栏混合）");
        state
            .set_options(
                &dbg_core::wire::UpdateOptionsParams {
                    page: "gui:0".into(),
                    rx_tx_split: Some(true),
                    ..Default::default()
                },
                true,
            )
            .unwrap();
        assert!(state.rx_tx_split, "给开就存开");
        // 字段全可选，只改给了的那几样；没给的保持原样。
        state
            .set_options(
                &dbg_core::wire::UpdateOptionsParams {
                    page: "gui:0".into(),
                    ..Default::default()
                },
                true,
            )
            .unwrap();
        assert!(state.rx_tx_split, "没给的键不动原值");
        state
            .set_options(
                &dbg_core::wire::UpdateOptionsParams {
                    page: "gui:0".into(),
                    rx_tx_split: Some(false),
                    ..Default::default()
                },
                true,
            )
            .unwrap();
        assert!(!state.rx_tx_split, "给关就存关");
    }
}
