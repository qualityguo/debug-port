//! 连接清算（票 arch-deepening-2/06，ADR 0007 的第三道 seam）：connect 的
//! 扣回答与 recv 的欠条，两本扣着的账收进这一台状态机。
//!
//! 三条纪律（照抄审批门）：
//!
//! 1. **不摸回答通道**：扣着的单子只存数据（稳定键、调用 `id`、页面写法、
//!    到点时刻），回答的 oneshot 是不透明的载荷，随单扣着、随效果原样交回
//!    ——settler 从不发回答。核心拿效果去现查页面信息、答调用方；「先广播
//!    后回答」的次序仍归核心。
//! 2. **不摸钟**：需要到点判断的方法带 `now: Instant`，settler 自己不调
//!    `now()`。
//! 3. **清算链整条进门**：挂单、清算补答、gone 清场、外壳走了扔条子都在
//!    这里；`connect`/`handle_message`/`settle_page_events` 只递事实。
//!
//! settler 按会话的稳定键（[`PageKey`]）记账，交回的是扣单时的页面写法
//! （`gui:N`）——换位窗口里那份写法指着的会话可能已经换了，拿它**此刻**
//! 现查是核心的事（settler 只存事实，不解释事实）。

use dbg_core::wire::{RecvParams, Response};
use tokio::sync::oneshot;
use tokio::time::Instant;

use crate::core::ShellId;
use crate::page::PageKey;

/// 扣着没答的 connect 的**数据**：同步建立的连接（串口、SSH）开关动作已翻，
/// 回答要等连接事件来了、拿着此刻的页面信息才答（旧版开关的动作完成才回话）。
pub(crate) struct PendingConnect {
    /// 会话的稳定键：连接事件按它认领，换位不动它。
    pub key: PageKey,
    /// 调用的 `id`，回答原样带回。
    pub id: Option<u64>,
    /// 扣单时的页面写法（`gui:N`）：交回后核心拿它**此刻**现查页面信息。
    pub page_ref: String,
}

/// 一条扣着的 connect 连同它的**回答载荷**：载荷不透明，settler 只存着、
/// 随效果原样交回，从不发（纪律 1）。
pub(crate) struct HeldConnect {
    pub connect: PendingConnect,
    pub reply: oneshot::Sender<Response>,
}

/// 一个读者的 `recv` 欠条的**数据**：核心手头没数据时扣着，新数据到了或
/// 到点了再答。旧版是外壳每 30 毫秒轮询一次；新版等在核心这边，数据一到
/// 马上给。
pub(crate) struct ParkedRecv {
    /// 欠条是谁的：回答只给这个外壳，外壳走了条子一起扔。
    pub shell: ShellId,
    pub key: PageKey,
    /// 扣条时解析好的页面写法，回答里的 `conn_id` 照它带回；页面没了的
    /// 「不存在」回答也照它报。
    pub page_ref: String,
    /// 调用的 `id`，回答原样带回。
    pub id: Option<u64>,
    /// 原样的 recv 参数：清算时核心拿它现读现状。
    pub params: RecvParams,
    /// 超时的到点时刻（纪律 2：到点判断只认核心递进来的 `now`）。
    pub deadline: Instant,
}

/// 一条扣着的 recv 连同它的回答载荷（同 [`HeldConnect`] 的口径）。
pub(crate) struct HeldRecv {
    pub recv: ParkedRecv,
    pub reply: oneshot::Sender<Response>,
}

/// 连接清算状态机：connect 的扣回答与 recv 的欠条两本账。
pub(crate) struct ConnectSettler {
    /// 扣着没答的 connect。
    held_connects: Vec<HeldConnect>,
    /// 扣着没答的 recv。
    held_recvs: Vec<HeldRecv>,
}

impl ConnectSettler {
    pub(crate) fn new() -> Self {
        ConnectSettler {
            held_connects: Vec::new(),
            held_recvs: Vec::new(),
        }
    }

    /// 扣下 connect 的回答（`connect` 的同步建立特例）。
    pub(crate) fn hold_connect(&mut self, held: HeldConnect) {
        self.held_connects.push(held);
    }

    /// 连接事实到了（开好了/断了/同页换目标/页面没了）：这个页面扣着的
    /// connect 全部交回。核心拿写法**此刻**现查页面信息去答——查到就答
    /// 现状，查不到如实报「页面不存在」。
    pub(crate) fn settle_connects(&mut self, key: PageKey) -> Vec<HeldConnect> {
        drain_where(&mut self.held_connects, |held| held.connect.key == key)
    }

    /// 扣下 recv 欠条（手头没数据时）。
    pub(crate) fn hold_recv(&mut self, held: HeldRecv) {
        self.held_recvs.push(held);
    }

    /// 新数据到了：欠在这个页面上的 recv 全部交回，核心拿 `read_recv` 的
    /// 现状答——游标和解码状态都在核心那边，现读归核心。
    pub(crate) fn settle_recvs(&mut self, key: PageKey) -> Vec<HeldRecv> {
        drain_where(&mut self.held_recvs, |held| held.recv.key == key)
    }

    /// 页面没了：欠在它上面的 recv 交回，核心按「页面不存在」答掉，别让
    /// 调用方白等。
    pub(crate) fn settle_recvs_as_gone(&mut self, key: PageKey) -> Vec<HeldRecv> {
        drain_where(&mut self.held_recvs, |held| held.recv.key == key)
    }

    /// 到点的 recv（核心的定时器叫的）：交回给核心按现状回答——多半是
    /// 空的，旧版超时也这么答。
    pub(crate) fn due_recvs(&mut self, now: Instant) -> Vec<HeldRecv> {
        drain_where(&mut self.held_recvs, |held| held.recv.deadline <= now)
    }

    /// 最早要醒的定时器：扣着的 recv 超时。
    pub(crate) fn next_deadline(&self) -> Option<Instant> {
        self.held_recvs.iter().map(|held| held.recv.deadline).min()
    }

    /// 外壳走了：它扣着的 recv 没人等了，连人带条子一起扔（不答）。
    pub(crate) fn drop_for_shell(&mut self, shell: ShellId) {
        self.held_recvs.retain(|held| held.recv.shell != shell);
    }
}

/// 挂起队列「swap-过滤-收走」的公共前半（清算三处同型）：按 `wanted` 把要
/// 处理的条目整个拿走，其余原样放回、先后顺序不变。应答的那一半不在
/// settler——回答要用到核心的整份状态，settler 只交回欠条（纪律 1）。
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
    use std::time::Duration;

    /// 一条扣着的 connect（调用 id 7）连回答口子。
    fn held_connect(key: u32, page_ref: &str) -> (HeldConnect, oneshot::Receiver<Response>) {
        let (reply, rx) = oneshot::channel();
        (
            HeldConnect {
                connect: PendingConnect {
                    key: PageKey(key),
                    id: Some(7),
                    page_ref: page_ref.to_owned(),
                },
                reply,
            },
            rx,
        )
    }

    /// 一条扣着的 recv（页面写法照键推：键 n 写作 gui:n-1），到点时刻调用方给。
    fn held_recv(
        shell: u64,
        key: u32,
        deadline: Instant,
    ) -> (HeldRecv, oneshot::Receiver<Response>) {
        let (reply, rx) = oneshot::channel();
        let page_ref = format!("gui:{}", key - 1);
        (
            HeldRecv {
                recv: ParkedRecv {
                    shell: ShellId(shell),
                    key: PageKey(key),
                    page_ref: page_ref.clone(),
                    id: Some(9),
                    params: RecvParams {
                        page: page_ref,
                        max_bytes: 1024,
                        timeout: 1.0,
                        peek: false,
                        clean: false,
                    },
                    deadline,
                },
                reply,
            },
            rx,
        )
    }

    #[test]
    fn 挂单_扣着不清算() {
        let mut settler = ConnectSettler::new();
        let now = Instant::now();
        let (held, mut rx) = held_connect(1, "gui:0");
        settler.hold_connect(held);
        // 扣着：没到清算不该有回答。
        assert!(rx.try_recv().is_err());
        // 别的键来认领，认不走。
        assert!(settler.settle_connects(PageKey(2)).is_empty());
        // connect 没有超时：挂单不进定时器账。
        assert_eq!(settler.next_deadline(), None);
        // recv 的欠条同账同规矩。
        let (recv, mut recv_rx) = held_recv(1, 1, now + Duration::from_secs(30));
        settler.hold_recv(recv);
        assert!(recv_rx.try_recv().is_err());
        assert!(settler.settle_recvs(PageKey(2)).is_empty());
    }

    #[test]
    fn 清算_按键认领_数据与载荷原样交回() {
        let mut settler = ConnectSettler::new();
        let (first, mut first_rx) = held_connect(1, "gui:0");
        let (second, mut second_rx) = held_connect(2, "gui:1");
        settler.hold_connect(first);
        settler.hold_connect(second);
        let settled = settler.settle_connects(PageKey(1));
        assert_eq!(settled.len(), 1, "只交回这个页面的单");
        let held = settled.into_iter().next().expect("刚断言过有一条");
        // 数据原样：id、页面写法照扣单时的带回，现查归核心。
        assert_eq!(held.connect.id, Some(7));
        assert_eq!(held.connect.page_ref, "gui:0");
        // 载荷原样：settler 没发半个字节，回答归核心。
        assert!(first_rx.try_recv().is_err());
        // 另一张单还扣着。
        assert_eq!(settler.settle_connects(PageKey(2)).len(), 1);
        assert!(second_rx.try_recv().is_err());
    }

    #[test]
    fn 清算_新数据到_欠条按页交回() {
        let mut settler = ConnectSettler::new();
        let now = Instant::now();
        let (a, mut a_rx) = held_recv(1, 1, now + Duration::from_secs(30));
        let (b, _) = held_recv(2, 1, now);
        settler.hold_recv(a);
        settler.hold_recv(b);
        // 新数据到了：这一页的欠条全部醒来，超时没到的一起（数据优先于超时）。
        let settled = settler.settle_recvs(PageKey(1));
        assert_eq!(settled.len(), 2);
        // 账清了：重复清算不再交回。
        assert!(settler.settle_recvs(PageKey(1)).is_empty());
        assert_eq!(settler.next_deadline(), None);
        // 载荷原样：settler 不发，读现状归核心。
        assert!(a_rx.try_recv().is_err());
    }

    #[test]
    fn gone清场_页面没了_欠条交回按页清账() {
        let mut settler = ConnectSettler::new();
        let now = Instant::now();
        let (a, _) = held_recv(1, 1, now + Duration::from_secs(30));
        let (b, mut b_rx) = held_recv(1, 2, now + Duration::from_secs(30));
        settler.hold_recv(a);
        settler.hold_recv(b);
        // 页面 1 没了：欠在它上面的欠条交回，核心拿「总共几个页面」去报数。
        let gone = settler.settle_recvs_as_gone(PageKey(1));
        assert_eq!(gone.len(), 1);
        assert_eq!(gone[0].recv.page_ref, "gui:0");
        // 别的页还扣着，定时器照旧。
        assert_eq!(settler.next_deadline(), Some(now + Duration::from_secs(30)));
        assert!(b_rx.try_recv().is_err());
        // connect 那本账同页也清（close_page 对两本账各清一次）。
        let (held, _) = held_connect(1, "gui:0");
        settler.hold_connect(held);
        assert_eq!(settler.settle_connects(PageKey(1)).len(), 1);
    }

    #[test]
    fn 外壳走了_条子扔掉不答() {
        let mut settler = ConnectSettler::new();
        let now = Instant::now();
        let (a, mut a_rx) = held_recv(1, 1, now + Duration::from_secs(30));
        let (b, mut b_rx) = held_recv(2, 1, now + Duration::from_secs(30));
        settler.hold_recv(a);
        settler.hold_recv(b);
        settler.drop_for_shell(ShellId(1));
        // 别的外壳的欠条还在，定时器认它。
        assert_eq!(settler.next_deadline(), Some(now + Duration::from_secs(30)));
        let settled = settler.settle_recvs(PageKey(1));
        assert_eq!(settled.len(), 1);
        assert_eq!(settled[0].recv.shell, ShellId(2));
        assert!(b_rx.try_recv().is_err());
        // 扔掉的条子不发回答：发送端随条子一起没了，接收端等不到字。
        assert!(a_rx.try_recv().is_err());
    }

    #[test]
    fn 换位窗口_按稳定键认领_写法原样交回现查() {
        let mut settler = ConnectSettler::new();
        // 键 1 的 connect 扣单时页面写在 gui:0；换位之后 gui:0 上坐的换成了
        // 键 2 的会话，它也朝 gui:0 挂单——settler 若按写法认领，键 2 的清算
        // 会把键 1 的单错拿走；按稳定键认领就分得开。
        let (first, _) = held_connect(1, "gui:0");
        let (second, _) = held_connect(2, "gui:0");
        settler.hold_connect(first);
        settler.hold_connect(second);
        let settled = settler.settle_connects(PageKey(2));
        assert_eq!(settled.len(), 1, "按键认领，不把键 1 的单错拿走");
        assert_eq!(settled[0].connect.key, PageKey(2));
        // 写法原样交回：此刻 gui:0 位置上是谁，settler 不解释，核心现查。
        assert_eq!(settled[0].connect.page_ref, "gui:0");
        // 键 1 的单原封不动。
        assert_eq!(settler.settle_connects(PageKey(1)).len(), 1);
    }

    #[test]
    fn 超时到点_只认递进来的now() {
        let mut settler = ConnectSettler::new();
        let now = Instant::now();
        let (a, _) = held_recv(1, 1, now + Duration::from_secs(30));
        settler.hold_recv(a);
        // 没到点：不交回。
        assert!(settler.due_recvs(now + Duration::from_secs(29)).is_empty());
        assert_eq!(settler.next_deadline(), Some(now + Duration::from_secs(30)));
        // 到点（含同刻）：交回，账清。
        assert_eq!(settler.due_recvs(now + Duration::from_secs(30)).len(), 1);
        assert!(settler.due_recvs(now + Duration::from_secs(31)).is_empty());
        assert_eq!(settler.next_deadline(), None);
    }

    #[test]
    fn next_deadline_取最早到点() {
        let mut settler = ConnectSettler::new();
        assert_eq!(settler.next_deadline(), None);
        let now = Instant::now();
        let (a, _) = held_recv(1, 1, now + Duration::from_secs(30));
        let (b, _) = held_recv(1, 2, now + Duration::from_secs(10));
        settler.hold_recv(a);
        settler.hold_recv(b);
        assert_eq!(settler.next_deadline(), Some(now + Duration::from_secs(10)));
    }

    /// 静默保底：settler 从不构造回答——扣着就是扣着，交回了也不发，发送权
    /// 在核心（先广播后回答的次序跟着在核心）。
    #[test]
    fn settler不发回答_交回后接收端还是空的() {
        let mut settler = ConnectSettler::new();
        let (held, mut rx) = held_connect(1, "gui:0");
        settler.hold_connect(held);
        assert!(rx.try_recv().is_err(), "扣着时不发");
        let settled = settler.settle_connects(PageKey(1));
        assert_eq!(settled.len(), 1);
        assert!(rx.try_recv().is_err(), "交回也不发：核心落板后才答");
        drop(settled);
        // 连 settler 连同账本一起没了，接收端也从没收到过半个字节。
        assert!(rx.try_recv().is_err());
    }
}
