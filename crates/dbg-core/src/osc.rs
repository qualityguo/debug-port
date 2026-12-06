//! OSC 3008 命令帧解析与等待判定。
//!
//! 带此集成的 shell（配置过 OSC 3008 钩子的 bash/zsh）每条命令会输出：
//!
//! ```text
//! ESC]3008;start=<uuid>;...;type=command;cwd=... ESC\   ← 命令开始
//! <命令回显与输出>
//! ESC]3008;end=<uuid>;exit=success|<code> ESC\          ← 命令结束（带退出码）
//! ```
//!
//! `send_and_wait`/`wait_for` 以帧边界为准：不再依赖 pattern 猜测命令是否结束，
//! 天然免疫「pattern 误匹配命令回显」「残留数据污染下一轮」两类竞态；无此集成的
//! 设备（串口板子等）自动回退到 pattern/idle 老路径。
//!
//! 这里是判定本体：纯状态机，喂文本、时间、帧记忆就能测。轮询循环、send 的排空
//! 与记忆预填、MCP 工具壳是 M5 的事。判定次序照旧版 `_gui_wait`：
//! 发送后 1.5 秒宽限期内认领起始帧（`type=command`）；帧开着时不做 idle 停稳；
//! 正则/字面量命中提前返回；帧结束是权威边界，给 exit 退出码。
//!
//! 行为修正（附录 C 第 3 条）：字面量在帧结束时按帧文本子串判断，旧版返回未命中。

use std::collections::HashMap;
use std::ops::Range;

use crate::scrub::Scrubber;

/// 发送后这么多秒内没见到命令帧起始，判定设备无 shell 集成，回退老逻辑。
pub const OSC_GRACE_SECONDS: f64 = 1.5;
/// 帧记忆上限，超过就清空（旧版「大而化之定期清空」）。
const MEMORY_CAP: usize = 1024;
/// 超时时返回的尾部文本长度（字符数）。
const RECENT_TAIL_CHARS: usize = 1500;

// ---------- 帧标记扫描（手写，等价旧版 `_OSC3008_RE`） ----------

/// 一个完整的帧标记：参数表 + 在文本里的区间。
pub struct Marker<'a> {
    pub params: HashMap<&'a str, &'a str>,
    /// 标记整体在文本里的字节区间。
    pub range: Range<usize>,
}

impl Marker<'_> {
    /// 防重复认领用的 uuid：start 优先，空串不算（旧版 `start or end` 的语义）。
    pub fn uid(&self) -> Option<&str> {
        truthy(self.params.get("start")).or(truthy(self.params.get("end")))
    }
}

/// 找出文本里全部 OSC 3008 标记。标记从 `ESC ] 3008;` 开始，
/// 到 BEL（`0x07`）或 ST（`ESC \`）结束；结尾是悬着的 ESC 时不算完整标记。
pub fn scan_markers(text: &str) -> Vec<Marker<'_>> {
    let bytes = text.as_bytes();
    let head = b"\x1b]3008;";
    let mut markers = Vec::new();
    let mut i = 0;
    while i + head.len() <= bytes.len() {
        if !bytes[i..].starts_with(head) {
            i += 1;
            continue;
        }
        // 参数体里不许出现 BEL、ESC、反斜杠（同旧版正则的排除类）。
        let body_start = i + head.len();
        let mut end = body_start;
        while end < bytes.len() {
            let b = bytes[end];
            if b == 0x07 || b == 0x1b || b == b'\\' {
                break;
            }
            end += 1;
        }
        // 终止符：BEL 一个字节，或 ST 两个字节。缺终止符就不是标记。
        let (terminated, total_end) = if end < bytes.len() && bytes[end] == 0x07 {
            (true, end + 1)
        } else if end + 1 < bytes.len() && bytes[end] == 0x1b && bytes[end + 1] == b'\\' {
            (true, end + 2)
        } else {
            (false, end)
        };
        if terminated {
            markers.push(Marker {
                params: parse_params(&text[body_start..end]),
                range: i..total_end,
            });
            i = total_end;
        } else {
            // 从这个位置起没有完整标记，接着往后找下一个。
            i += head.len();
        }
    }
    markers
}

/// 参数串 `start=abc;type=command` → 键值表；没有 `=` 的段忽略。
fn parse_params(body: &str) -> HashMap<&str, &str> {
    body.split(';')
        .filter_map(|part| part.split_once('='))
        .collect()
}

// ---------- 帧记忆（跨调用共享，旧版 `_FRAME_SEEN` 每连接一份） ----------

/// 帧 uuid 记忆：防旧帧/残留帧被重复认领。每条连接一份，跨等待调用共享。
#[derive(Debug, Default)]
pub struct FrameMemory {
    seen: std::collections::HashSet<String>,
}

impl FrameMemory {
    pub fn new() -> Self {
        Self::default()
    }

    /// 记下一个 uuid；超过上限先清空再记。
    pub fn memorize(&mut self, uid: &str) {
        if self.seen.len() > MEMORY_CAP {
            self.seen.clear();
        }
        self.seen.insert(uid.to_owned());
    }

    pub fn contains(&self, uid: &str) -> bool {
        self.seen.contains(uid)
    }

    /// 记忆里的 uuid 个数。
    pub fn len(&self) -> usize {
        self.seen.len()
    }

    /// 记忆是不是空的。
    pub fn is_empty(&self) -> bool {
        self.seen.is_empty()
    }

    /// 把文本里出现的帧 uuid 全记下（send 前排空残留时用，等价旧版 `_memorize_osc`）。
    pub fn memorize_in_text(&mut self, text: &str) {
        for marker in scan_markers(text) {
            if let Some(uid) = marker.uid() {
                self.memorize(uid);
            }
        }
    }
}

fn truthy<'a>(value: Option<&'a &'a str>) -> Option<&'a str> {
    value.copied().filter(|s| !s.is_empty())
}

// ---------- 等待判定状态机 ----------

/// 等待的结束判据。
#[derive(Debug)]
pub enum Pattern {
    /// 正则，旧版 `re.M` 语义（编译时加 `(?m)`）；`source` 留原始写法供提示用。
    Regex { rx: regex::Regex, source: String },
    /// 字面量子串。
    Literal(String),
    /// 永不匹配（send_and_wait 的 pattern=None 路径）：等帧边界或 idle 停稳。
    /// 超时提示里的显示名照旧版内部占位符。
    Never,
}

impl Pattern {
    /// 按旧版 `_gui_wait` 的入参形态构造：is_regex=true 编译成正则（多行模式），
    /// 否则当字面量。
    pub fn compile(pattern: &str, is_regex: bool) -> Result<Self, regex::Error> {
        if is_regex {
            Ok(Self::Regex {
                rx: regex::Regex::new(&format!("(?m){pattern}"))?,
                source: pattern.to_owned(),
            })
        } else {
            Ok(Self::Literal(pattern.to_owned()))
        }
    }

    fn display(&self) -> &str {
        match self {
            Self::Regex { source, .. } => source,
            Self::Literal(lit) => lit,
            Self::Never => "(?!)x", // 旧版传给 _gui_wait 的内部占位 pattern
        }
    }

    /// 在一段文本里找命中，带「是否正则」标记（提前返回的 note 只给正则，照旧版）。
    fn hit(&self, text: &str) -> Option<(String, bool)> {
        match self {
            Self::Regex { rx, .. } => rx.find(text).map(|m| (m.as_str().to_owned(), true)),
            Self::Literal(lit) => text.contains(lit.as_str()).then(|| (lit.clone(), false)),
            Self::Never => None,
        }
    }

    /// 在帧文本里找命中（帧结束的权威判定用）。字面量也认（第 10 节第 6 条）。
    fn hit_frame(&self, frame_text: &str) -> Option<String> {
        self.hit(frame_text).map(|(matched, _)| matched)
    }
}

/// 一轮等待的结局。`text` 一律是累计的原始文本（旧版如此，未清洗）；
/// 帧结局里的帧文本是清洗过的。
#[derive(Debug, PartialEq)]
pub enum WaitOutcome {
    /// 命令帧结束（权威边界）。
    FrameDone(FrameResult),
    /// pattern 命中提前返回；帧还开着时输出可能不完整。
    PatternHit {
        matched: String,
        text: String,
        /// 帧开着时的提示，等价旧版的 note 字段。
        note: Option<String>,
    },
    /// 输出停稳 `idle` 秒，视为结束。
    IdleSettled { text: String, reason: String },
    /// 超时。
    Timeout {
        reason: String,
        recent_tail: String,
        /// 帧还开着：命令可能仍在运行，下次调用会跳过本帧。
        note: Option<String>,
    },
}

/// 帧结束的结构化结果。`matched` 语义随判据而变：
/// - wait_for：pattern 出现在帧文本里才算命中，否则 false + reason（带退出码）；
/// - send_and_wait（pattern=None）：帧结束即命令完成，视为命中。
#[derive(Debug, PartialEq)]
pub struct FrameResult {
    pub matched: bool,
    pub exit: String,
    /// 帧文本清洗后的可读内容（清洗器合并后的实现，见 `crate::scrub`）。
    pub text: String,
    /// 帧文本的 UTF-8 字节数。
    pub bytes: usize,
    /// pattern 在帧文本里的命中片段。
    pub matched_text: Option<String>,
    /// 未命中时的原因，带退出码。
    pub reason: Option<String>,
}

/// 等待判定状态机。发送后立刻建（`now` 是发送时刻），之后每轮轮询喂一次。
#[derive(Debug)]
pub struct WaitMachine {
    pattern: Pattern,
    idle: Option<f64>,
    frame_success_on_end: bool,
    timeout: f64,
    /// 超时时刻（发送 + timeout）。
    deadline: f64,
    /// 宽限期截止（发送 + 1.5 秒），过点不再认领新帧起始。
    grace_deadline: f64,
    accumulated: String,
    /// 本轮认领的命令帧 uuid。
    adopted: Option<String>,
    /// 帧起始（起始标记结束处）在累计文本中的字节偏移。
    frame_start: usize,
    frame_open: bool,
    /// idle 停稳跟踪：上一次文本长度变化和变化时刻。
    last_len: usize,
    last_change: f64,
}

impl WaitMachine {
    /// `idle` 是停稳判据秒数；`frame_success_on_end` 给 send_and_wait 的
    /// pattern=None 路径用（帧结束即命中）。pattern 为 Never 且没有 idle 时报错：
    /// 两个判据都没有就永远不会结束（旧版 send_and_wait 的校验）。
    pub fn new(
        pattern: Pattern,
        idle: Option<f64>,
        frame_success_on_end: bool,
        now: f64,
        timeout: f64,
    ) -> Result<Self, String> {
        if matches!(pattern, Pattern::Never) && idle.is_none() {
            return Err("pattern 与 idle 至少给一个".to_owned());
        }
        Ok(Self {
            pattern,
            idle,
            frame_success_on_end,
            timeout,
            deadline: now + timeout,
            grace_deadline: now + OSC_GRACE_SECONDS,
            accumulated: String::new(),
            adopted: None,
            frame_start: 0,
            frame_open: false,
            last_len: 0,
            last_change: now,
        })
    }

    /// 喂进一轮新到的文本和当前时刻，判定要不要结束。
    /// `Some(结局)` = 等待结束；`None` = 继续等。`memory` 是这条连接的帧记忆。
    ///
    /// 幂等性照旧版：整段重扫，认领过/见过的 uuid 不会再认领。
    pub fn feed(&mut self, text: &str, now: f64, memory: &mut FrameMemory) -> Option<WaitOutcome> {
        // 旧版在循环顶上先查超时：过点后连数据都不再收，直接给超时结局。
        if now >= self.deadline {
            return Some(self.timed_out());
        }
        if !text.is_empty() {
            self.accumulated.push_str(text);
        }

        // ---- OSC 帧扫描 ----
        if self.adopted.is_none() {
            if now <= self.grace_deadline {
                for marker in scan_markers(&self.accumulated) {
                    let start_id = truthy(marker.params.get("start"));
                    let end_id = truthy(marker.params.get("end"));
                    if marker.params.get("type") == Some(&"command")
                        && start_id.is_some()
                        && self.adopted.is_none()
                        && !start_id.is_some_and(|uid| memory.contains(uid))
                    {
                        self.adopted = start_id.map(str::to_owned);
                        self.frame_start = marker.range.end;
                        self.frame_open = true;
                    }
                    let uid = marker.uid();
                    if let Some(uid) = uid.filter(|uid| !memory.contains(uid)) {
                        if self.adopted.is_some() && end_id == self.adopted.as_deref() {
                            return Some(self.frame_done(&marker.params, marker.range.start));
                        }
                        memory.memorize(uid);
                    }
                }
            }
        } else {
            // 帧运行中：重扫只找本轮的 end 标记。
            for marker in scan_markers(&self.accumulated) {
                if marker.params.get("end").copied() == self.adopted.as_deref() {
                    return Some(self.frame_done(&marker.params, marker.range.start));
                }
            }
        }

        // ---- pattern 匹配（pattern 存在时仍是首要结束条件） ----
        // 旧版细节：正则命中且帧开着才带 note；字面量分支从不带（照搬，ADR 0004）。
        if let Some((matched, from_regex)) = self.pattern.hit(&self.accumulated) {
            let note = (self.frame_open && from_regex)
                .then(|| "pattern 命中提前返回;命令帧尚未结束,输出可能不完整".to_owned());
            return Some(WaitOutcome::PatternHit {
                matched,
                text: self.accumulated.clone(),
                note,
            });
        }

        // ---- idle 停稳（帧运行中不判定，帧边界优先） ----
        if let Some(idle) = self.idle
            && !self.frame_open
        {
            if self.accumulated.len() != self.last_len {
                self.last_len = self.accumulated.len();
                self.last_change = now;
            } else if !self.accumulated.is_empty() && now - self.last_change >= idle {
                return Some(WaitOutcome::IdleSettled {
                    text: self.accumulated.clone(),
                    reason: format!("输出停稳 {idle}s,视为结束"),
                });
            }
        }
        None
    }

    /// 超时结局：带末尾 1500 字符；帧还开着时带提示（下次调用靠记忆跳过本帧）。
    pub fn timed_out(&self) -> WaitOutcome {
        WaitOutcome::Timeout {
            reason: format!("{}s 内未出现 '{}'", self.timeout, self.pattern.display()),
            recent_tail: self.recent_tail(),
            note: self
                .frame_open
                .then(|| "命令帧未结束,命令可能仍在运行(下次调用会跳过本帧)".to_owned()),
        }
    }

    /// 累计文本的末尾（字符数截断，等价旧版 `[-1500:]`）。
    fn recent_tail(&self) -> String {
        let chars = self.accumulated.chars().count();
        let skip = chars.saturating_sub(RECENT_TAIL_CHARS);
        self.accumulated.chars().skip(skip).collect()
    }

    /// 帧结束的结构化结果（等价旧版 `_frame_result`）。
    fn frame_done(&self, params: &HashMap<&str, &str>, frame_end: usize) -> WaitOutcome {
        let frame_text = &self.accumulated[self.frame_start..frame_end];
        let exit = params.get("exit").copied().unwrap_or("?").to_owned();
        let matched_text = self.pattern.hit_frame(frame_text);
        let matched = self.frame_success_on_end || matched_text.is_some();
        // 帧文本用全新的清洗器洗（旧版 _clean_text 无状态，等价）。
        let clean = Scrubber::new().scrub(frame_text);
        WaitOutcome::FrameDone(FrameResult {
            matched,
            bytes: frame_text.len(),
            exit: exit.clone(),
            text: clean,
            matched_text,
            reason: (!matched).then(|| format!("命令已结束(exit={exit})但 pattern 未出现")),
        })
    }
}
