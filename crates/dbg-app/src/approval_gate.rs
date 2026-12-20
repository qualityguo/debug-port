//! 审批门（GLOSSARY：**总闸** > **免问白名单** > 黑名单警示 > 默认审批）的
//! 编排状态机（票 `.scratch/approval-gate-state-machine/`，ADR 0007）。
//!
//! 三条纪律：
//!
//! 1. **门不摸回答通道**：扣着的问（[`Ask`])只是数据（调用 `id`、窗口到点、
//!    回答的 oneshot 载荷）。裁决返回效果（[`Submit`]/[`Resume`]/[`Resolution`]/
//!    [`Due`]/[`Switched`]），核心拿效果去落板、广播事件、答两头；「先广播后
//!    回答」的收银台次序归核心。
//! 2. **门不摸钟**：需要时刻的方法带 `now: Instant`，门自己不调 `now()`。
//! 3. **判定链整条进门**：总闸旗标、豁免记账、黑名单警示、挂单/续问/超时都
//!    在这里；判定零件（归类/展示/警示）在 [`crate::approval`]，被门调用。
//!
//! 扣着的问要么在门里扣着，要么随效果原样交回核心——门从不发回答。

use std::time::Duration;

use dbg_core::wire::{ApprovalChoice, PageId, PendingApprovalInfo, Response, SendParams};
use tokio::sync::oneshot;
use tokio::time::Instant;

use crate::approval::{danger_reason, write_class, write_display};
use crate::page::PageKey;

/// 拒绝（人点的或超时视同的）给 AI 的指路文案（票 ai-operation-modes/01）：
/// 不拒之门外，指条路。
const DENY_GUIDANCE: &str =
    "人拒绝了这次写：不要原样重发。先向人说明这条操作的用意与后果，人同意后再试。";
/// 审批超时（没人批）视同拒绝的文案：同一句指路，前面交代原因。
const TIMEOUT_GUIDANCE: &str =
    "审批超时没人批，视同拒绝。不要原样重发。先向人说明这条操作的用意与后果，人同意后再试。";
/// 总闸拨挡压过在途待批的落拒文案。
const SWITCHED_OFF_GUIDANCE: &str =
    "人拨下了总闸，AI 写全部暂停，这条待批的写作废。等总闸放开、人同意后再试。";
/// 页面被关掉压过在途待批的落拒文案：与另外三路同一指路口径（评审裁决）。
const PAGE_CLOSED_GUIDANCE: &str = "这个页面已经关了，这条待批的写作废。先向人说明这条操作的用意与后果，人同意后再对还开着的页面试。";
/// 总闸挡在写入口的拒绝文案（票 ai-input-visibility/04）。
const MASTER_OFF_REASON: &str = "人已在界面屏蔽 AI 输入";
/// 空写的拒绝文案：text / hex 至少给一个有内容的。
pub(crate) const EMPTY_REASON: &str = "send 的内容是空的：text 和 hex 至少给一个";

/// 一条扣着的窗口问：send 参数里的 `timeout` 到点先答「还在等审批」。
/// `reply` 是不透明的回答载荷：门只存着、随效果交回，从不发。
pub(crate) struct Ask {
    /// 这问的调用 `id`，回答原样带回。
    pub id: Option<u64>,
    pub reply: oneshot::Sender<Response>,
    /// 窗口到点时刻；`None` 是不带窗口的问，一直等到裁决。
    pub deadline: Option<Instant>,
}

/// 扣着没答的 AI send：写被审批门挂起了，人点框（或超时/总闸/页面关）才答。
pub(crate) struct PendingApproval {
    /// 审批单号。
    pub request: u64,
    /// 写落在哪个页面（按会话的稳定键记账，页面关时按它作废）。
    pub key: PageKey,
    /// 广播给外壳的单据内容（`list_pending_approvals` 也用它回话）。
    pub info: PendingApprovalInfo,
    /// 原始的 send 参数：批准后原样落板。
    pub params: SendParams,
    /// 扣着的窗口问（票 ai-write-waiting）：首问加历次续问。客户端一次只问
    /// 一条，正常至多一条在扣；裁决时答最后一问，其余按「还在等」作废。
    pub asks: Vec<Ask>,
    /// 裁决时刻：审批超时的到点（视同拒绝）。
    pub deadline: Instant,
}

/// `submit` 的效果（AI 的写过门）：核心照单执行。
pub(crate) enum Submit {
    /// 总闸挡了 / 空写：入口就拒。问原样退回（核心拿它发拒绝回答），
    /// 不进页面、不挂单。
    Reject { ask: Ask, reason: &'static str },
    /// 免问白名单命中：静默放行，不广播待批。问原样退回，回答由核心落板。
    Allow { ask: Ask, params: SendParams },
    /// 进审批挂单：单在门里扣着（问也扣着），`info` 供核心广播 `ApprovalPending`。
    Pending { info: PendingApprovalInfo },
}

/// `resume`（续问，票 ai-write-waiting）的结果。
pub(crate) enum Resume {
    /// 挂上了：新问扣在单上，先前扣着的问按「还在等」作废（交回核心）。
    Attached { stale: Vec<Ask> },
    /// 单不存在或已处理：问原样退回。
    NotFound { ask: Ask, reason: String },
}

/// 落拒的一张单（人拒/审批超时/总闸/页面关）。`asks` 里最后一问拿裁决文案，
/// 其余按「还在等」作废——次序归核心（`settle_verdict` 的口径）。
pub(crate) struct Denied {
    pub request: u64,
    pub guidance: &'static str,
    pub asks: Vec<Ask>,
}

/// 批准的一张单：参数原样落板，最后一问押着落板的回答，其余按「还在等」作废。
pub(crate) struct Allowed {
    pub request: u64,
    pub params: SendParams,
    pub asks: Vec<Ask>,
}

/// `resolve`（人点框三选）的结果。
pub(crate) enum Resolution {
    NotFound { reason: String },
    Denied(Denied),
    Allowed(Allowed),
}

/// 窗口问到点人还没批的「还在等」一批。
pub(crate) struct Waiting {
    pub request: u64,
    pub asks: Vec<Ask>,
}

/// `fire_due` 的效果：审批超时落拒的、窗口到点答「还在等」的。
pub(crate) struct Due {
    pub denied: Vec<Denied>,
    pub waiting: Vec<Waiting>,
}

/// `set_allowed`（总闸拨挡）的效果：值变了才广播 `ai_write_changed`；拨「关」
/// 压过在途待批（票 ai-operation-modes/01），拨「开」不复活任何东西。
pub(crate) struct Switched {
    pub changed: bool,
    pub denied: Vec<Denied>,
}

/// 审批门状态机：整条判定链的状态都在这里。
pub(crate) struct ApprovalGate {
    /// **总闸**（票 ai-input-visibility/04）：false 时 AI 外壳的写在入口就拒。
    /// 初值允许；存门、不落盘，重启复位。
    allowed: bool,
    /// **免问白名单**（票 ai-operation-modes/01 的归类标签）：allow-class 登记
    /// 进来，命中的静默放行。内存态，重启清空。
    exemptions: Vec<String>,
    /// 挂着的**审批单**。
    pendings: Vec<PendingApproval>,
    /// 下一个审批单号。
    next_request: u64,
    /// 审批超时：扣满没人批视同拒绝。
    approval_timeout: Duration,
}

impl ApprovalGate {
    pub(crate) fn new(approval_timeout: Duration) -> Self {
        ApprovalGate {
            allowed: true,
            exemptions: Vec::new(),
            pendings: Vec::new(),
            next_request: 0,
            approval_timeout,
        }
    }

    /// 总闸现状。
    pub(crate) fn allowed(&self) -> bool {
        self.allowed
    }

    /// 拨总闸。值真变了才算 changed；拨「关」时在途单全部作废落拒。
    pub(crate) fn set_allowed(&mut self, allowed: bool) -> Switched {
        if self.allowed == allowed {
            return Switched {
                changed: false,
                denied: Vec::new(),
            };
        }
        self.allowed = allowed;
        let denied = if allowed {
            Vec::new()
        } else {
            self.flush_all(SWITCHED_OFF_GUIDANCE)
        };
        Switched {
            changed: true,
            denied,
        }
    }

    /// 免问白名单现状（`list_exemptions` 回话用）。
    pub(crate) fn exemptions(&self) -> &[String] {
        &self.exemptions
    }

    /// 清豁免条目：`class` 给了只清那一条，没给全清。返回清掉的条数
    /// （`clear_exemptions` 回话用）。白名单是人的授权面，MCP 工具面不给。
    pub(crate) fn clear_exemptions(&mut self, class: Option<&str>) -> usize {
        let before_len = self.exemptions.len();
        match class {
            Some(class) => self.exemptions.retain(|known| *known != class),
            None => self.exemptions.clear(),
        }
        before_len - self.exemptions.len()
    }

    /// 挂着的审批单（`list_pending_approvals` 回话用）。
    pub(crate) fn pending_infos(&self) -> Vec<PendingApprovalInfo> {
        self.pendings.iter().map(|p| p.info.clone()).collect()
    }

    /// 最早要醒的定时器：审批超时的到点、窗口问的到点。
    pub(crate) fn next_deadline(&self) -> Option<Instant> {
        let mut deadline: Option<Instant> = None;
        for pending in &self.pendings {
            deadline = Some(match deadline {
                Some(current) => current.min(pending.deadline),
                None => pending.deadline,
            });
            for ask in &pending.asks {
                if let Some(ask_deadline) = ask.deadline {
                    deadline = Some(match deadline {
                        Some(current) => current.min(ask_deadline),
                        None => ask_deadline,
                    });
                }
            }
        }
        deadline
    }

    /// AI 的写过门（票 ai-operation-modes/01 的判定链）：
    ///
    /// ```text
    /// ① 总闸挡了？→ Reject
    /// ② 免问白名单命中？→ Allow（核心静默落板）
    /// ③ 黑名单命中？→ 挂单，警示行带上框
    /// ④ 其余 → 挂单，人点一下 → 核心落板
    /// ```
    ///
    /// `page` 是调用点现查的流帧页号（给单据挂页号给外壳看），`key` 是会话键
    /// （供页面关时作废）。空写检查在写入口（核心）——空写连门都不用进。
    pub(crate) fn submit(
        &mut self,
        ask: Ask,
        params: SendParams,
        page: PageId,
        key: PageKey,
        is_terminal: bool,
        now: Instant,
    ) -> Submit {
        // ① 总闸优先级最高：白名单与在途待批都压不过它。
        if !self.allowed {
            return Submit::Reject {
                ask,
                reason: MASTER_OFF_REASON,
            };
        }
        // ② 免问白名单命中：静默放行，不广播待批。
        let class = write_class(&params, is_terminal);
        if self.exemptions.contains(&class) {
            return Submit::Allow { ask, params };
        }
        // ③④ 进审批：黑名单命中只是把警示行带上框，拦不拦都是这一道。
        let (text, hex) = write_display(&params);
        let danger = params.text.as_deref().and_then(danger_reason);
        self.next_request += 1;
        let request = self.next_request;
        let info = PendingApprovalInfo {
            request,
            page,
            text,
            is_hex: hex,
            class: class.clone(),
            danger: danger.map(str::to_owned),
            intent: params.intent.clone(),
        };
        self.pendings.push(PendingApproval {
            request,
            key,
            info: info.clone(),
            params,
            asks: vec![ask],
            deadline: now + self.approval_timeout,
        });
        Submit::Pending { info }
    }

    /// 续问（票 ai-write-waiting）：带单号的 send 不重新过判定链，挂到那张单
    /// 上继续等；先前还扣着的问按「还在等」退回（客户端一次一问）。
    pub(crate) fn resume(&mut self, ask: Ask, request: u64) -> Resume {
        match self.pendings.iter_mut().find(|p| p.request == request) {
            Some(pending) => {
                let stale = std::mem::take(&mut pending.asks);
                pending.asks.push(ask);
                Resume::Attached { stale }
            }
            None => Resume::NotFound {
                ask,
                reason: format!("审批单不存在或已处理: {request}"),
            },
        }
    }

    /// 人点框的三选（`resolve_approval`）。放行一次只放当前条；本会话此类免问
    /// 把归类标签记进白名单再放行。广播与回答的效果由核心照单执行。
    pub(crate) fn resolve(&mut self, request: u64, choice: ApprovalChoice) -> Resolution {
        let Some(at) = self
            .pendings
            .iter()
            .position(|pending| pending.request == request)
        else {
            return Resolution::NotFound {
                reason: format!("审批单不存在或已处理: {request}"),
            };
        };
        let pending = self.pendings.remove(at);
        match choice {
            ApprovalChoice::Deny => Resolution::Denied(Denied {
                request,
                guidance: DENY_GUIDANCE,
                asks: pending.asks,
            }),
            ApprovalChoice::AllowOnce | ApprovalChoice::AllowClass => {
                if choice == ApprovalChoice::AllowClass
                    && !self.exemptions.contains(&pending.info.class)
                {
                    self.exemptions.push(pending.info.class.clone());
                }
                Resolution::Allowed(Allowed {
                    request,
                    params: pending.params,
                    asks: pending.asks,
                })
            }
        }
    }

    /// 到点的定时器（核心的 `fire_due` 调）：审批超时到点没人批视同拒绝落拒；
    /// 幸存单据的窗口问到点先答「还在等」，裁决另算（票 ai-write-waiting）。
    pub(crate) fn fire_due(&mut self, now: Instant) -> Due {
        let denied = drain_where(&mut self.pendings, |pending| pending.deadline <= now)
            .into_iter()
            .map(|pending| Denied {
                request: pending.request,
                guidance: TIMEOUT_GUIDANCE,
                asks: pending.asks,
            })
            .collect();
        let mut waiting = Vec::new();
        for pending in &mut self.pendings {
            let due = drain_where(&mut pending.asks, |ask| {
                ask.deadline.is_some_and(|deadline| deadline <= now)
            });
            if !due.is_empty() {
                waiting.push(Waiting {
                    request: pending.request,
                    asks: due,
                });
            }
        }
        Due { denied, waiting }
    }

    /// 页面关了压过在途待批（`close_page` 调）：作废落拒，别让 AI 白等。
    pub(crate) fn drop_for_page(&mut self, key: &PageKey) -> Vec<Denied> {
        drain_where(&mut self.pendings, |pending| pending.key == *key)
            .into_iter()
            .map(|pending| Denied {
                request: pending.request,
                guidance: PAGE_CLOSED_GUIDANCE,
                asks: pending.asks,
            })
            .collect()
    }

    /// 全部在途单作废落拒（总闸拨「关」用）。
    fn flush_all(&mut self, guidance: &'static str) -> Vec<Denied> {
        std::mem::take(&mut self.pendings)
            .into_iter()
            .map(|pending| Denied {
                request: pending.request,
                guidance,
                asks: pending.asks,
            })
            .collect()
    }
}

/// 挂起队列「swap-过滤-收走」的公共前半（`fire_due`、`drop_for_page` 用），
/// 与 `connect_settler.rs` 的同名助手同形。
fn drain_where<T>(queue: &mut Vec<T>, mut wanted: impl FnMut(&T) -> bool) -> Vec<T> {
    let mut rest = std::mem::take(queue);
    let mut taken = Vec::new();
    for item in rest.drain(..) {
        if wanted(&item) {
            taken.push(item);
        } else {
            queue.push(item);
        }
    }
    taken
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 一条不带窗口的问，回答口子留着好断言。
    fn ask() -> (Ask, oneshot::Receiver<Response>) {
        let (tx, rx) = oneshot::channel();
        (
            Ask {
                id: Some(7),
                reply: tx,
                deadline: None,
            },
            rx,
        )
    }

    /// 终端页文本 send 的参数（归类按首词，`ls` 一类）。
    fn params(text: &str) -> SendParams {
        SendParams {
            page: "gui:0".to_owned(),
            text: Some(text.to_owned()),
            hex: None,
            append_newline: false,
            intent: Some("测试".to_owned()),
            timeout: None,
            resume: None,
        }
    }

    fn gate() -> ApprovalGate {
        ApprovalGate::new(Duration::from_secs(120))
    }

    /// submit 的便捷包装：`gui:0`、稳定键 1、终端页、此刻。
    fn submit_at(
        gate: &mut ApprovalGate,
        params: SendParams,
        now: Instant,
    ) -> (Submit, oneshot::Receiver<Response>) {
        let (ask, rx) = ask();
        let outcome = gate.submit(ask, params, PageId(1), PageKey(1), true, now);
        (outcome, rx)
    }

    #[test]
    fn 提交挂单_问扣在门里() {
        let mut gate = gate();
        let now = Instant::now();
        let (outcome, mut rx) = submit_at(&mut gate, params("ls"), now);
        let Submit::Pending { info } = outcome else {
            panic!("应当挂单");
        };
        assert_eq!(info.request, 1);
        assert_eq!(info.class, "ls");
        assert_eq!(info.intent.as_deref(), Some("测试"));
        // 问扣着：没到裁决不该有回答。
        assert!(rx.try_recv().is_err());
        assert_eq!(gate.pending_infos().len(), 1);
    }

    #[test]
    fn 总闸关_入口就拒_压过在途单() {
        let mut gate = gate();
        let now = Instant::now();
        let (_, _first_rx) = submit_at(&mut gate, params("ls"), now);
        // 先挂一张单，再拨闸。
        let switched = gate.set_allowed(false);
        assert!(switched.changed);
        assert_eq!(switched.denied.len(), 1);
        // 在途单：最后一问拿总闸文案；问随效果交回核心（门里不再扣）。
        let denied = &switched.denied[0];
        assert_eq!(denied.guidance, SWITCHED_OFF_GUIDANCE);
        assert_eq!(denied.asks.len(), 1, "ask 随效果交回核心");
        // 之后的写入口就拒。
        let (outcome, mut rx) = submit_at(&mut gate, params("ls"), now);
        let Submit::Reject { reason, .. } = outcome else {
            panic!("总闸关应当入口拒");
        };
        assert_eq!(reason, MASTER_OFF_REASON);
        assert!(rx.try_recv().is_err());
        assert!(gate.pending_infos().is_empty());
    }

    #[test]
    fn 总闸拨回开_不复活任何东西() {
        let mut gate = gate();
        gate.set_allowed(false);
        let switched = gate.set_allowed(true);
        assert!(switched.changed);
        assert!(switched.denied.is_empty());
        let (outcome, _) = submit_at(&mut gate, params("ls"), Instant::now());
        assert!(matches!(outcome, Submit::Pending { .. }));
    }

    #[test]
    fn 同类豁免_allow_class_记账后静默放行() {
        let mut gate = gate();
        let now = Instant::now();
        let (_, rx1) = submit_at(&mut gate, params("ls"), now);
        drop(rx1);
        let Resolution::Allowed(allowed) = gate.resolve(1, ApprovalChoice::AllowClass) else {
            panic!("应当放行");
        };
        assert_eq!(allowed.request, 1);
        // 记了账：同类（首词同即一类）第二次不挂单。
        assert_eq!(gate.exemptions(), &["ls".to_owned()]);
        let (outcome, _) = submit_at(&mut gate, params("ls -la"), now);
        let Submit::Allow { params, .. } = outcome else {
            panic!("同类豁免应当静默放行");
        };
        assert_eq!(params.text.as_deref(), Some("ls -la"));
        assert!(gate.pending_infos().is_empty());
    }

    #[test]
    fn resolve_allow_once_不记账() {
        let mut gate = gate();
        let (_, rx) = submit_at(&mut gate, params("ls"), Instant::now());
        drop(rx);
        let Resolution::Allowed(_) = gate.resolve(1, ApprovalChoice::AllowOnce) else {
            panic!("应当放行");
        };
        assert!(gate.exemptions().is_empty());
    }

    #[test]
    fn deny_交回裁决文案与问() {
        let mut gate = gate();
        let (_, mut rx) = submit_at(&mut gate, params("ls"), Instant::now());
        let Resolution::Denied(denied) = gate.resolve(1, ApprovalChoice::Deny) else {
            panic!("应当落拒");
        };
        assert_eq!(denied.guidance, DENY_GUIDANCE);
        assert_eq!(denied.asks.len(), 1, "问随效果交回核心");
        assert!(rx.try_recv().is_err(), "门不发回答");
        assert!(gate.pending_infos().is_empty());
    }

    #[test]
    fn resolve_单不存在() {
        let mut gate = gate();
        let Resolution::NotFound { reason } = gate.resolve(99, ApprovalChoice::AllowOnce) else {
            panic!("应当报单不存在");
        };
        assert!(reason.contains("99"));
    }

    #[test]
    fn fire_due_超时落拒_窗口到点答还在等() {
        let mut gate = ApprovalGate::new(Duration::from_secs(120));
        let now = Instant::now();
        // 带窗口的问（窗口 25 秒）。
        let (tx, mut window_rx) = oneshot::channel();
        let mut p = params("ls");
        p.timeout = Some(25.0);
        let outcome = gate.submit(
            Ask {
                id: Some(1),
                reply: tx,
                deadline: Some(now + Duration::from_secs(25)),
            },
            p,
            PageId(1),
            PageKey(1),
            true,
            now,
        );
        assert!(matches!(outcome, Submit::Pending { .. }));
        // 没到点：什么都不落。
        let due = gate.fire_due(now + Duration::from_secs(10));
        assert!(due.denied.is_empty() && due.waiting.is_empty());
        // 窗口到点（审批超时还没到）：答「还在等」，单还挂着。
        let due = gate.fire_due(now + Duration::from_secs(26));
        assert!(due.denied.is_empty());
        assert_eq!(due.waiting.len(), 1);
        assert_eq!(due.waiting[0].request, 1);
        drop(due);
        let _ = window_rx.try_recv();
        // 审批超时到点：视同拒绝落拒。
        let due = gate.fire_due(now + Duration::from_secs(121));
        assert_eq!(due.denied.len(), 1);
        assert_eq!(due.denied[0].guidance, TIMEOUT_GUIDANCE);
        assert!(gate.pending_infos().is_empty());
    }

    #[test]
    fn resume_一次一问_旧问还在等新问扣着() {
        let mut gate = gate();
        let now = Instant::now();
        let (outcome, mut first_rx) = submit_at(&mut gate, params("ls"), now);
        assert!(matches!(outcome, Submit::Pending { .. }));
        assert!(first_rx.try_recv().is_err(), "首问扣着");
        let (tx2, mut second_rx) = oneshot::channel();
        let Resume::Attached { stale } = gate.resume(
            Ask {
                id: Some(8),
                reply: tx2,
                deadline: None,
            },
            1,
        ) else {
            panic!("应当挂上");
        };
        // 旧问交回核心（按「还在等」作废），新问扣在单上。
        assert_eq!(stale.len(), 1);
        assert_eq!(stale[0].id, Some(7));
        assert!(second_rx.try_recv().is_err(), "新问扣着等裁决");
        assert_eq!(gate.pending_infos().len(), 1);
    }

    #[test]
    fn resume_单不存在() {
        let mut gate = gate();
        let (ask, _) = ask();
        let Resume::NotFound { reason, .. } = gate.resume(ask, 42) else {
            panic!("应当报单不存在");
        };
        assert!(reason.contains("42"));
    }

    #[test]
    fn drop_for_page_按稳定键作废() {
        let mut gate = gate();
        let now = Instant::now();
        let (ask, _) = ask();
        let outcome = gate.submit(ask, params("ls"), PageId(1), PageKey(5), true, now);
        assert!(matches!(outcome, Submit::Pending { .. }));
        // 别的页面关：这张单不动。
        assert!(gate.drop_for_page(&PageKey(9)).is_empty());
        assert_eq!(gate.pending_infos().len(), 1);
        // 本页关：作废落拒。
        let denied = gate.drop_for_page(&PageKey(5));
        assert_eq!(denied.len(), 1);
        assert_eq!(denied[0].guidance, PAGE_CLOSED_GUIDANCE);
        assert!(gate.pending_infos().is_empty());
    }

    #[test]
    fn next_deadline_取最早到点() {
        let mut gate = ApprovalGate::new(Duration::from_secs(120));
        assert_eq!(gate.next_deadline(), None);
        let now = Instant::now();
        let (ask, _) = ask();
        let outcome = gate.submit(ask, params("ls"), PageId(1), PageKey(1), true, now);
        assert!(matches!(outcome, Submit::Pending { .. }));
        let deadline = gate.next_deadline().expect("挂单后应有到点");
        assert!(deadline <= now + Duration::from_secs(120));
    }

    #[test]
    fn clear_exemptions_计数() {
        let mut gate = gate();
        let now = Instant::now();
        let (_, rx) = submit_at(&mut gate, params("ls"), now);
        drop(rx);
        let Resolution::Allowed(_) = gate.resolve(1, ApprovalChoice::AllowClass) else {
            panic!("应当放行");
        };
        assert_eq!(gate.clear_exemptions(Some("pwd")), 0);
        assert_eq!(gate.clear_exemptions(Some("ls")), 1);
        let (_, rx) = submit_at(&mut gate, params("pwd"), now);
        drop(rx);
        let Resolution::Allowed(_) = gate.resolve(2, ApprovalChoice::AllowClass) else {
            panic!("应当放行");
        };
        assert_eq!(gate.clear_exemptions(None), 1);
    }

    /// 静默保底：send 回答形状只在核心构造，门里不该出现。
    #[test]
    fn 门里不构造回答_扣着就是扣着() {
        let mut gate = gate();
        let now = Instant::now();
        let (outcome, mut rx) = submit_at(&mut gate, params("ls"), now);
        assert!(matches!(outcome, Submit::Pending { .. }));
        // 直到 resolve，问的接收端没有半个字节。
        assert!(rx.try_recv().is_err());
        let Resolution::Allowed(allowed) = gate.resolve(1, ApprovalChoice::AllowOnce) else {
            panic!("应当放行");
        };
        assert_eq!(allowed.asks.len(), 1);
        assert!(rx.try_recv().is_err(), "回答由核心落板后发，门只交回问");
    }
}
