//! 看门狗 + 僵尸进程回收（票 31）。
//!
//! 接缝 5：拉起动作可注入，本文件全程用假实现，零真子进程。时钟注入：
//! `sleep` 拨假表推进，循环跑再多轮也没有一处真实 5 秒等待。
//!
//! 语义照旧版 `gui_autostart.py` 的 `_watchdog_loop`，按附录 C 第 1 条修正：
//! 连续重拉失败 `WATCHDOG_MAX_FAILURES`（3）次才放弃置标志，成功一次清零；
//! 旧版失败一次就放弃。放弃后不再自动重拉，等 `gui_restart` 复位（票 29 接线）。

use std::cell::RefCell;
use std::collections::VecDeque;
use std::rc::Rc;
use std::sync::{Arc, Mutex};

use dbg_mcp::autostart::{WATCHDOG_INTERVAL, WATCHDOG_MAX_FAILURES, WatchdogState, run_watchdog};

/// 脚本化的应答序列：每次调用弹一个，弹完重复最后一个。
#[derive(Default)]
struct Script {
    answers: RefCell<VecDeque<bool>>,
}

impl Script {
    fn new(answers: impl IntoIterator<Item = bool>) -> Rc<Self> {
        Rc::new(Self {
            answers: RefCell::new(answers.into_iter().collect()),
        })
    }

    fn pop(&self) -> bool {
        let mut answers = self.answers.borrow_mut();
        match answers.pop_front() {
            Some(answer) => {
                answers.push_back(answer);
                answer
            }
            None => false,
        }
    }
}

/// 注入的等待：`sleep` 记下每个间隔（该是 `WATCHDOG_INTERVAL`），零真实等待。
fn fake_sleep() -> (Rc<RefCell<Vec<f64>>>, impl FnMut(f64)) {
    let steps = Rc::new(RefCell::new(Vec::new()));
    let record = steps.clone();
    let sleep = move |step: f64| record.borrow_mut().push(step);
    (steps, sleep)
}

/// 巡检记录：收尸和重拉的先后顺序也在里面（收尸该在重拉之前）。
#[derive(Default)]
struct Patrol {
    events: RefCell<Vec<String>>,
}

impl Patrol {
    fn reap(&self) {
        self.events.borrow_mut().push("收尸".to_owned());
    }
    fn respawn(&self) {
        self.events.borrow_mut().push("重拉".to_owned());
    }
    fn count(&self, event: &str) -> usize {
        self.events
            .borrow()
            .iter()
            .filter(|seen| seen.as_str() == event)
            .count()
    }
    fn events(&self) -> Vec<String> {
        self.events.borrow().clone()
    }
}

/// 巡检一轮的输入：脚本化的活/死、重拉成败，加记录器。
struct Fixture {
    state: Arc<Mutex<WatchdogState>>,
    alive: Rc<Script>,
    outcome: Rc<Script>,
    patrol: Rc<Patrol>,
}

impl Fixture {
    /// 活/死与重拉成败按脚本走；要第一轮见到实例活着，脚本第一项就给 true
    /// （照旧版：启动时的一次性拉起之后实例在跑）。
    fn new(
        alive: impl IntoIterator<Item = bool>,
        outcomes: impl IntoIterator<Item = bool>,
    ) -> Self {
        let alive: VecDeque<bool> = alive.into_iter().collect();
        Self {
            state: Arc::default(),
            alive: Script::new(alive),
            outcome: Script::new(outcomes),
            patrol: Rc::default(),
        }
    }

    /// 假时钟驱动巡检 `ticks` 轮（每轮间隔 5 假秒），返回（终态、巡检记录）。
    fn run_until(&mut self, ticks: u64) -> (WatchdogState, Rc<Patrol>) {
        self.run(ticks);
        let state = self.state.lock().unwrap().clone();
        (state, self.patrol.clone())
    }

    /// 假时钟驱动巡检 `ticks` 轮。
    fn run(&mut self, ticks: u64) {
        let alive = self.alive.clone();
        let outcome = self.outcome.clone();
        let patrol = self.patrol.clone();
        let reap_patrol = patrol.clone();
        let respawn_patrol = patrol.clone();
        let mut reap = move || reap_patrol.reap();
        let mut respawn = move || {
            respawn_patrol.respawn();
            outcome.pop()
        };
        let (_steps, sleep) = fake_sleep();
        run_watchdog(
            &self.state,
            move || alive.pop(),
            &mut reap,
            &mut respawn,
            sleep,
            ticks,
            &std::env::temp_dir(),
        );
    }
}

// ---------- 常量：附录 A.2 照搬 ----------

#[test]
fn 常量照搬_间隔5秒_连败上限3次() {
    assert_eq!(WATCHDOG_INTERVAL, 5.0);
    assert_eq!(WATCHDOG_MAX_FAILURES, 3);
}

// ---------- 贯通：连败 1、2 次继续重拉，第 3 次放弃置标志 ----------

#[test]
fn 连败贯通_前两次继续重拉_第三次放弃置标志_之后不再重拉() {
    // 实例一直死着，重拉三次全失败；放弃后再巡检四轮也不该再重拉。
    let mut fixture = Fixture::new(
        [true, false, false, false, false, false, false, false],
        [false, false, false],
    );
    let (state, patrol) = fixture.run_until(8);
    // 第 1、2 次失败都没放弃，第 3 次才置标志。
    assert!(state.gave_up, "连败 3 次该放弃");
    assert_eq!(
        patrol.count("重拉"),
        3,
        "重拉恰好三次：失败一次、两次都继续；放弃后四轮巡检不再重拉"
    );
    assert_eq!(patrol.count("收尸"), 3, "每次重拉前先收尸，也恰好三次");
}

// ---------- 成功一次清零连败计数 ----------

#[test]
fn 重拉成功一次_连败计数清零_再连败三次才放弃() {
    // 死、死、重拉失败×2 → 第三次重拉成功（计数清零）→ 再连败三次才放弃。
    // 计数若没清零，成功后的第一次失败就会凑满 3 次而提前放弃。
    let mut fixture = Fixture::new(
        [true, false, false, false, false, false, false, false],
        [false, false, true, false, false, false],
    );
    let (state, patrol) = fixture.run_until(8);
    assert!(state.gave_up, "成功清零后再连败 3 次该放弃");
    assert_eq!(
        patrol.count("重拉"),
        6,
        "重拉恰好六次：失败×2、成功×1（清零）、再失败×3 才放弃"
    );
}

// ---------- 放弃标志与 gui_restart 复位的衔接（票 29 接这个钩子） ----------

#[test]
fn 放弃后复位标志_自动自愈恢复_照票30的状态() {
    // 连败三次走到放弃，之后不再重拉。
    let mut fixture = Fixture::new(
        [true, false, false, false, false, false],
        [false, false, false, true],
    );
    let (state, patrol) = fixture.run_until(6);
    assert!(state.gave_up);
    assert_eq!(patrol.count("重拉"), 3);
    // gui_restart（票 29）手动拉起后调复位：放弃标志清掉，连败计数不动（照旧
    // 版 reset_watchdog，双轴评审第 6 条）。
    fixture.state.lock().unwrap().reset();
    let reset = fixture.state.lock().unwrap().clone();
    assert!(!reset.gave_up);
    assert_eq!(reset.consecutive_failures, 3);
    // 复位之后自动自愈恢复：下一轮掉线巡检会再重拉，这次成功，不再放弃。
    fixture.run(2);
    let state = fixture.state.lock().unwrap().clone();
    assert!(!state.gave_up, "复位后重拉成功，不该再放弃");
    assert_eq!(
        fixture.patrol.count("重拉"),
        4,
        "复位后重拉恢复，又拉了一次"
    );
}

// ---------- 僵尸回收：重拉前收尸，顺序有证 ----------

#[test]
fn 重拉前先收尸_顺序是收尸在前重拉在后() {
    let mut fixture = Fixture::new([true, false, false], [true, true]);
    let (_state, patrol) = fixture.run_until(3);
    assert_eq!(patrol.count("收尸"), 2);
    assert_eq!(patrol.count("重拉"), 2);
    let events = patrol.events();
    // 每一轮都是「收尸→重拉」，不留活死进程也不先杀后拉。
    for pair in events.chunks(2) {
        assert_eq!(pair, ["收尸".to_owned(), "重拉".to_owned()].as_slice());
    }
}

// ---------- 巡检语义照旧版的两条守卫 ----------

#[test]
fn 从未见过实例活着_掉线也不重拉_交给启动时的一次性拉起() {
    // 第一轮就死着（seen_live 还是 false）：照旧版不该重拉。
    let mut fixture = Fixture::new([false, false, false], [true]);
    let (state, patrol) = fixture.run_until(3);
    assert!(!state.gave_up);
    assert_eq!(patrol.count("重拉"), 0, "没见过实例活着，重拉不归看门狗管");
    assert_eq!(patrol.count("收尸"), 0);
}

#[test]
fn 实例活着_什么都不做() {
    let mut fixture = Fixture::new([true, true, true], [true]);
    let (state, patrol) = fixture.run_until(3);
    assert!(!state.gave_up);
    assert_eq!(patrol.count("重拉"), 0, "实例活着不该重拉");
    assert_eq!(patrol.count("收尸"), 0, "实例活着不该收尸");
}
