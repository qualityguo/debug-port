//! 等待用的时钟。真钟给生产，假钟给协议层测试：宽限期、超时这类时间驱动的判定
//! 不靠真实睡等——测试直接拨表推进，等待循环问几点、等多久都走这里。

use tokio::sync::watch;

/// 等待循环的时钟：`now` 问当前时刻（单调秒），`wait_until` 等到时刻 `t`。
#[derive(Debug, Clone)]
pub enum Clock {
    /// 真钟：从构造时刻起的单调秒，`wait_until` 真睡。
    Real(std::time::Instant),
    /// 假钟：测试拨表推进，`wait_until` 等拨表。
    Fake(FakeClock),
}

impl Clock {
    pub fn now(&self) -> f64 {
        match self {
            Self::Real(start) => start.elapsed().as_secs_f64(),
            Self::Fake(fake) => fake.now(),
        }
    }

    /// 等到时钟时刻 >= `t`。
    pub async fn wait_until(&self, t: f64) {
        match self {
            Self::Real(start) => {
                let remain = t - start.elapsed().as_secs_f64();
                if remain > 0.0 {
                    tokio::time::sleep(std::time::Duration::from_secs_f64(remain)).await;
                }
            }
            Self::Fake(fake) => fake.wait_until(t).await,
        }
    }
}

/// 假钟：watch 频道里的单调秒。拨表不会丢拍——`wait_until` 用
/// `borrow_and_update` 对齐，拨表后再等也能看见最新值。
#[derive(Debug, Clone)]
pub struct FakeClock {
    tx: watch::Sender<f64>,
}

impl Default for FakeClock {
    fn default() -> Self {
        Self::new()
    }
}

impl FakeClock {
    pub fn new() -> Self {
        let (tx, _rx) = watch::channel(0.0);
        Self { tx }
    }

    /// 当前假时刻（秒）。
    pub fn now(&self) -> f64 {
        *self.tx.borrow()
    }

    /// 拨表前进 `dt` 秒；`wait_until` 里等着的调用全被唤醒。
    pub fn advance(&self, dt: f64) {
        self.tx.send_modify(|now| *now += dt);
    }

    async fn wait_until(&self, t: f64) {
        let mut rx = self.tx.subscribe();
        while *rx.borrow_and_update() < t {
            if rx.changed().await.is_err() {
                return;
            }
        }
    }
}
