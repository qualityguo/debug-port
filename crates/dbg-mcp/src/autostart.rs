//! 自动拉起（票 30）：MCP 服务启动时发现没有活着的实例，按旧版守卫顺序在后台
//! 拉起一个 `serve` 模式的核心，不开浏览器。
//!
//! 守卫顺序照旧版 `gui_autostart.py`：开关关着返回 → 已有活着实例返回 →
//! 没有显示器跳过 → 拿不到拉起锁返回 → 才拉起。拉起动作可注入（接缝 5），
//! 测试全部用假实现，不起真子进程。
//!
//! 环境变量沿用旧名：`DBGMCP_AUTOSTART_GUI` 默认开（`0`/`false`/`no`/`off` 关）、
//! `DBGMCP_GUI_CMD` 自定义启动命令、`DBGMCP_LOG_DIR` 下落 `gui-autostart.log`。
//! 旧版的 `DEBUG_ASSISTANT_GUI_SOCK` 由 M3 的实例发现文件取代，不再读取。
//! 等就绪查绑定的那个发现文件（15 秒上限、0.5 秒一轮），时钟可注入，测试不真
//! 等。名字绑定（票 single-instance）的守卫与拉起命令都按绑定名字来。
//!
//! 看门狗（票 31）也在这份文件里：实例掉线自动重拉，连败
//! `WATCHDOG_MAX_FAILURES`（3）次才放弃置标志（附录 C 第 1 条修正），成功一次
//! 清零；重拉前对上一具子进程 wait 收尸（[`Reaper`]），不留活死进程。

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

/// 拉起锁超过这么久没释放视为陈旧（拉起方崩溃残留），由后来者接管。
pub const LOCK_STALE_SECONDS: f64 = 20.0;
/// 自动拉起的开关名：唯一出处，别处的文案（如 NO_INSTANCE）从这里取，改名不用同步。
pub const SWITCH_ENV: &str = "DBGMCP_AUTOSTART_GUI";
/// 自动拉起日志的文件名：唯一出处，同上（票 03 消跨模块泄漏）。
pub const LOG_FILE_NAME: &str = "gui-autostart.log";
/// 等待实例就绪（发现文件出现）的上限。
pub const READY_TIMEOUT: f64 = 15.0;
/// 等就绪的轮询周期。
pub const READY_POLL_INTERVAL: f64 = 0.5;

// ---------- 纯逻辑：附录 B.7 的向量都对得上 ----------

/// 开关解析：`DBGMCP_AUTOSTART_GUI`，默认开，`0`/`false`/`no`/`off`（不分大小写）关。
pub fn enabled_from(value: Option<&str>) -> bool {
    match value {
        None => true,
        Some(value) => !matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "0" | "false" | "no" | "off"
        ),
    }
}

/// 显示器判定：`DISPLAY` 或 `WAYLAND_DISPLAY` 有一个非空就算有。
pub fn display_ok(display: Option<&str>, wayland: Option<&str>) -> bool {
    display.is_some_and(|value| !value.is_empty()) || wayland.is_some_and(|value| !value.is_empty())
}

/// 命令拆段，对齐旧版 `shlex.split`：按空白拆，引号里整段算一个词。
pub fn split_command(text: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();
    let mut in_word = false;
    let mut quote: Option<char> = None;
    for character in text.chars() {
        match quote {
            Some(q) if character == q => quote = None,
            _ if character == '\'' || character == '"' => {
                quote = Some(character);
                in_word = true;
            }
            _ if character.is_whitespace() && quote.is_none() => {
                if in_word {
                    words.push(std::mem::take(&mut current));
                    in_word = false;
                }
            }
            _ => {
                current.push(character);
                in_word = true;
            }
        }
    }
    if in_word {
        words.push(current);
    }
    words
}

/// 默认命令：本可执行文件加 `serve` 子命令（拉起的是新版核心，不是浏览器）。
/// 绑定了实例名字（票 single-instance）就带 `--instance <名字>`：命名实例的
/// MCP 拉起的是同名实例，不会被默认实例顶替。
pub fn default_command(name: Option<&str>) -> Vec<String> {
    let exe = std::env::current_exe()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|_| "debug-port".to_owned());
    let mut command = vec![exe, "serve".to_owned()];
    if let Some(name) = name {
        command.push("--instance".to_owned());
        command.push(name.to_owned());
    }
    command
}

// ---------- 拉起锁：附录 C 第 10 条修正 ----------

/// 拉起锁的路径：新版实例目录约定下（`$XDG_RUNTIME_DIR/debug-port` 一类），
/// 旧版语义是「每用户一份独占锁」。名字绑定的实例（票 single-instance）各有
/// 各的锁（`gui-autostart-<名字>.lock`），默认实例沿用旧文件名。
pub fn lock_path(instance_dir: &Path, name: Option<&str>) -> PathBuf {
    match name {
        None => instance_dir.join("gui-autostart.lock"),
        Some(name) => instance_dir.join(format!("gui-autostart-{name}.lock")),
    }
}

/// 拿锁：独占创建（`O_EXCL`），权限 `0600`，内容写本进程号；已有的锁超龄视为
/// 陈旧，删掉重抢。拿不到返回 false（另一个 MCP 客户端正在拉起）。
pub fn acquire_lock(instance_dir: &Path, name: Option<&str>, now: f64) -> bool {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let path = lock_path(instance_dir, name);
    let _ = std::fs::create_dir_all(instance_dir);
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(&path);
    match file {
        Ok(mut file) => {
            let _ = writeln!(file, "{}", std::process::id());
            true
        }
        Err(_) => {
            // 已有锁：超龄就是陈旧的，删掉重抢一次。
            if let Ok(metadata) = std::fs::metadata(&path) {
                let age = now
                    - metadata
                        .modified()
                        .ok()
                        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
                        .map(|duration| duration.as_secs_f64())
                        .unwrap_or(now);
                if age > LOCK_STALE_SECONDS && std::fs::remove_file(&path).is_ok() {
                    return acquire_lock(instance_dir, name, now);
                }
            }
            false
        }
    }
}

/// 释放锁：只删自己的（内容里的进程号是本进程才删），不是自己的不动。
/// 返回是否真的释放了一把属于自己的锁。
pub fn release_lock(instance_dir: &Path, name: Option<&str>) -> bool {
    let path = lock_path(instance_dir, name);
    let ours = std::fs::read_to_string(&path)
        .ok()
        .is_some_and(|content| content.trim() == std::process::id().to_string());
    if ours {
        std::fs::remove_file(&path).is_ok()
    } else {
        false
    }
}

// ---------- 等就绪：注入时钟，不真等 ----------

/// 每 0.5 秒查一次实例发现文件，15 秒内出现就绪返回 true，否则放弃返回 false。
/// 时钟和等待都可注入：`clock` 报当前时刻（秒），`sleeper` 推进到下一轮。
///
/// 期限照旧版：起点 = 进入本函数那一刻的 `clock()`，上限再加
/// [`READY_TIMEOUT`]（双轴评审第 3 条修正——原写法拿时刻直接比常量，生产传
/// 墙钟秒（约 1.8e9）时循环根本不进，一遍都不查）。测试的假钟从小值起拨，
/// 语义不变、零真等。
pub fn wait_for_ready(
    mut is_ready: impl FnMut() -> bool,
    mut clock: impl FnMut() -> f64,
    mut sleeper: impl FnMut(f64),
) -> bool {
    let deadline = clock() + READY_TIMEOUT;
    while clock() < deadline {
        if is_ready() {
            return true;
        }
        sleeper(READY_POLL_INTERVAL);
    }
    is_ready()
}

// ---------- 看门狗（票 31）：循环、连败计数、僵尸回收 ----------

/// 巡检间隔（秒），照旧版 `WATCHDOG_INTERVAL`。
pub const WATCHDOG_INTERVAL: f64 = 5.0;
/// 连续重拉失败上限：第 3 次失败才放弃置标志（附录 C 第 1 条修正——
/// 旧版失败一次就放弃、常量从未被读）。
pub const WATCHDOG_MAX_FAILURES: u32 = 3;

/// 看门狗的放弃标志。连续重拉失败置位后不再自动重拉，`gui_restart` 复位。
#[derive(Debug, Default, Clone)]
pub struct WatchdogState {
    /// 连续失败放弃标志：置位后看门狗不再自动重拉。
    pub gave_up: bool,
    /// 是否见过实例活着：见过才值得掉线重拉；没见过时交给启动时的一次性拉起
    /// （旧版 `_seen_live`）。
    pub seen_live: bool,
    /// 连续重拉失败计数：第 `WATCHDOG_MAX_FAILURES` 次置放弃标志，成功清零。
    pub consecutive_failures: u32,
}

impl WatchdogState {
    /// 复位放弃标志（供 `gui_restart` 手动拉起后恢复自动自愈，票 29 接线）。
    /// 只清标志，连败计数不动——照旧版 `reset_watchdog()`；计数在重拉成功时
    /// 清零（双轴评审第 6 条：原 `reset` 连计数一起清，与新表意不符）。
    pub fn reset(&mut self) {
        self.gave_up = false;
    }
}

/// 巡检一步（旧版 `_watchdog_loop` 的一轮，时间由 [`run_watchdog`] 驱动）：
/// 实例活着就什么都不做（并清零连败、清除放弃标志，照旧版）；死着时——
/// 从未见过实例活着、或已放弃，都不动；否则先对上一具子进程收尸（不留僵尸），
/// 再重走票 30 的拉起路径。重拉成功清零连败计数；失败计数加一，第
/// `WATCHDOG_MAX_FAILURES` 次置放弃标志。
pub fn watchdog_tick(
    state: &mut WatchdogState,
    is_alive: impl FnOnce() -> bool,
    mut reap: impl FnMut(),
    mut respawn: impl FnMut() -> bool,
) {
    if is_alive() {
        state.seen_live = true;
        state.consecutive_failures = 0;
        state.gave_up = false;
        return;
    }
    if !state.seen_live || state.gave_up {
        return;
    }
    // 掉线了：先把上一具子进程 wait 收尸，再重拉。
    reap();
    if respawn() {
        state.consecutive_failures = 0;
    } else {
        state.consecutive_failures += 1;
        if state.consecutive_failures >= WATCHDOG_MAX_FAILURES {
            state.gave_up = true;
        }
    }
}

/// 看门狗循环：每 [`WATCHDOG_INTERVAL`] 巡检一步，最多 `max_ticks` 轮
/// （生产传 `u64::MAX`，一直转）。注入：`sleep` 接一个间隔的等待——生产真睡，
/// 测试拨假表或直接空过，循环跑再多轮也没有一处真实 5 秒等待。状态在锁里，
/// 每步巡检各拿一次——巡检间隙 `gui_restart` 能进来复位（票 29）。照旧版，
/// 看门狗自身绝不能把 MCP 拖死：巡检一步出了岔子只记日志、循环继续（照旧版）。
pub fn run_watchdog(
    state: &Mutex<WatchdogState>,
    is_alive: impl Fn() -> bool,
    reap: &mut dyn FnMut(),
    respawn: &mut dyn FnMut() -> bool,
    mut sleep: impl FnMut(f64),
    max_ticks: u64,
    log_dir: &Path,
) {
    for _ in 0..max_ticks {
        sleep(WATCHDOG_INTERVAL);
        let step = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut state = state.lock().expect("看门狗状态锁");
            watchdog_tick(&mut state, &is_alive, &mut *reap, &mut *respawn);
        }));
        if step.is_err() {
            // 照旧版：巡检一步出了岔子只记日志，循环继续转，不把自愈停掉
            // （双轴评审第 5 条：原来 here 直接 return，一步异常就停整个看门狗）。
            log_line(log_dir, "watchdog 巡检一步异常，继续下一轮");
            continue;
        }
    }
}

/// 生产接线：后台线程里一直转的看门狗。重拉走票 30 的完整拉起路径
/// [`maybe_autostart`]（守卫顺序、锁全复用），拉起后照旧版 `_respawn_once`
/// 自己等就绪：[`wait_for_ready`] 查发现文件 [`READY_TIMEOUT`] 秒——慢启动的
/// 核心不烧连败预算（双轴评审第 4 条：原来只查一遍就下结论）。收尸用
/// [`Reaper`] 持着的子进程。
pub fn spawn_watchdog(config: Config, state: Arc<Mutex<WatchdogState>>, reaper: Arc<Reaper>) {
    let log_dir = config.log_dir.clone();
    let spawned = std::thread::Builder::new()
        .name("gui-watchdog".to_owned())
        .spawn(move || {
            let instance_dir = config.instance_dir.clone();
            let probe_dir = instance_dir.clone();
            let instance_name = config.instance_name.clone();
            let run_config = config;
            let mut reap = move || reaper.reap();
            let mut respawn = move || {
                maybe_autostart(&run_config);
                // 等就绪再下结论（照旧版 `_respawn_once`）：maybe_autostart 可能
                // 因守卫早退没等，这里自己补一轮 READY_TIMEOUT 的轮询。
                let now = run_config.now.clone();
                let sleep = run_config.sleep.clone();
                wait_for_ready(
                    || {
                        dbg_app::discovery::is_instance_alive(
                            &probe_dir,
                            run_config.instance_name.as_deref(),
                        )
                    },
                    move || now(),
                    move |step| sleep(step),
                )
            };
            run_watchdog(
                &state,
                move || {
                    dbg_app::discovery::is_instance_alive(&instance_dir, instance_name.as_deref())
                },
                &mut reap,
                &mut respawn,
                |seconds| std::thread::sleep(std::time::Duration::from_secs_f64(seconds)),
                u64::MAX,
                &log_dir,
            );
        });
    if let Err(error) = spawned {
        tracing::warn!(%error, "看门狗线程起不来，跳过");
    }
}

/// 僵尸回收器：攥着最近一次拉起的子进程，重拉前对它 `wait` 收尸，
/// 不留活死进程。生产由 [`watchdog_launcher`] 喂子进程。
#[derive(Default)]
pub struct Reaper {
    child: Mutex<Option<std::process::Child>>,
}

impl Reaper {
    /// 收尸：上一具子进程还在就 `wait` 掉；没有（首拉前、已收过）就什么都不做。
    pub fn reap(&self) {
        if let Some(mut child) = self.child.lock().expect("回收器锁").take() {
            let _ = child.wait();
        }
    }

    /// 记下新拉起的子进程，供下次收尸。
    fn track(&self, child: std::process::Child) {
        *self.child.lock().expect("回收器锁") = Some(child);
    }
}

/// 生产看门狗用的拉起动作：和 [`real_launcher`] 同一套子进程姿态，但把
/// 子进程记进 [`Reaper`]，掉线重拉前好收尸。
pub fn watchdog_launcher(reaper: Arc<Reaper>) -> LaunchFn {
    Arc::new(move |command: &[String], log_path: &Path| {
        let child = real_spawn(command, log_path)?;
        let pid = child.id();
        reaper.track(child);
        Ok(pid)
    })
}

// ---------- 编排：守卫顺序五步，拉起动作可注入 ----------

/// 拉起动作：给命令和日志路径，起一个脱离会话组的子进程，返回它的进程号。
/// 生产用 [`real_launcher`]；测试全部注入假实现，零真子进程。
pub type LaunchFn = Arc<dyn Fn(&[String], &Path) -> std::io::Result<u32> + Send + Sync>;

/// 环境变量的读法：生产读真实环境，测试注入一份固定的。
pub type EnvFn = Arc<dyn Fn(&str) -> Option<String> + Send + Sync>;
/// 当前时刻（秒）。生产用系统时间，测试用假时钟。
pub type NowFn = Arc<dyn Fn() -> f64 + Send + Sync>;
/// 等待。生产真睡，测试推进假时钟。
pub type SleepFn = Arc<dyn Fn(f64) + Send + Sync>;

/// 编排的一切输入。字段全可注入，测试不碰真实环境、真实进程和真实时间。
#[derive(Clone)]
pub struct Config {
    /// 实例发现文件的目录（也是拉起锁的目录）。
    pub instance_dir: PathBuf,
    /// 绑定的实例名字（票 single-instance）：`None` 拉起默认实例（守卫看
    /// `instance.json`），`Some` 拉起同名命名实例（守卫看 `instance-<名字>.json`、
    /// 拉起命令带 `--instance <名字>`、锁也按名字分开）。
    pub instance_name: Option<String>,
    /// 自动拉起日志的目录（`DBGMCP_LOG_DIR`）。
    pub log_dir: PathBuf,
    pub env: EnvFn,
    pub now: NowFn,
    pub sleep: SleepFn,
    pub launch: LaunchFn,
}

/// 守卫顺序五步走完的结果。
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// 第一步：开关关着，不拉起。
    Disabled,
    /// 第二步：已有活着实例，不重复拉起。
    InstanceAlive,
    /// 第三步：没有显示器，跳过。
    NoDisplay,
    /// 第四步：拉起锁被别人占着（正在拉起），不拉起。
    LockBusy,
    /// 第五步：拉起了，返回子进程号。
    Launched { pid: u32 },
    /// 第五步：拉起动作本身失败（只记日志，不影响 MCP 服务）。
    LaunchFailed,
}

/// 守卫顺序照旧版：开关关着返回 → 已有活着实例返回 → 没有显示器跳过 →
/// 拿不到锁返回 → 才拉起。拉起后等就绪（发现文件出现）并释放锁；等待期间
/// 实例没起来也照样释放锁并记日志，不阻塞调用方太久（时钟可注入时是零等待）。
pub fn maybe_autostart(config: &Config) -> Outcome {
    // 第一步：开关。
    if !enabled_from((config.env)(SWITCH_ENV).as_deref()) {
        return Outcome::Disabled;
    }
    // 第二步：绑定的那个发现文件里已有活着实例（票 single-instance：守卫按
    // 绑定目标文件判，不是「目录里随便哪个实例活着就算」）。
    if dbg_app::discovery::is_instance_alive(&config.instance_dir, config.instance_name.as_deref())
    {
        return Outcome::InstanceAlive;
    }
    // 第三步：没有显示环境就跳过。
    if !display_ok(
        (config.env)("DISPLAY").as_deref(),
        (config.env)("WAYLAND_DISPLAY").as_deref(),
    ) {
        log_line(
            &config.log_dir,
            "无 DISPLAY/WAYLAND_DISPLAY,跳过 GUI 自动拉起",
        );
        return Outcome::NoDisplay;
    }
    // 第四步：拉起锁。
    let now = (config.now)();
    if !acquire_lock(&config.instance_dir, config.instance_name.as_deref(), now) {
        return Outcome::LockBusy;
    }
    // 第五步：拉起。命令按 `DBGMCP_GUI_CMD` 拆段，没设就用本程序 serve
    // （绑定名字的带上 `--instance <名字>`，票 single-instance）。
    let command = match (config.env)("DBGMCP_GUI_CMD").as_deref() {
        Some(custom) if !custom.trim().is_empty() => split_command(custom),
        _ => default_command(config.instance_name.as_deref()),
    };
    let log_path = config.log_dir.join(LOG_FILE_NAME);
    match (config.launch)(&command, &log_path) {
        Ok(pid) => {
            log_line(
                &config.log_dir,
                &format!("拉起核心(serve): {} (pid {pid})", command.join(" ")),
            );
            // 等就绪、放锁。任何一步出错只记日志，绝不影响 MCP 服务。
            // 等的是绑定的那个实例回到发现文件（票 single-instance）。
            let instance_dir = config.instance_dir.clone();
            let instance_name = config.instance_name.clone();
            let log_dir = config.log_dir.clone();
            let now = config.now.clone();
            let sleep = config.sleep.clone();
            let came_up = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                wait_for_ready(
                    || {
                        dbg_app::discovery::is_instance_alive(
                            &instance_dir,
                            instance_name.as_deref(),
                        )
                    },
                    move || now(),
                    move |step| sleep(step),
                )
            }))
            .unwrap_or(false);
            if came_up {
                log_line(&log_dir, &format!("核心已就绪 (pid {pid})"));
            } else {
                log_line(
                    &log_dir,
                    &format!("{READY_TIMEOUT:.0}s 内未见发现文件,停止等待(进程可能仍在启动)"),
                );
            }
            release_lock(&config.instance_dir, config.instance_name.as_deref());
            Outcome::Launched { pid }
        }
        Err(error) => {
            log_line(&config.log_dir, &format!("自动拉起失败: {error}"));
            release_lock(&config.instance_dir, config.instance_name.as_deref());
            Outcome::LaunchFailed
        }
    }
}

/// 往 `gui-autostart.log` 追加一行带时间戳的记录；写不进去就吞掉，绝不影响服务。
pub fn log_line(log_dir: &Path, message: &str) {
    use std::io::Write;
    let path = log_dir.join(LOG_FILE_NAME);
    let _ = std::fs::create_dir_all(log_dir);
    let now = jiff::ZonedDateTime::now();
    let timestamp = format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}",
        now.year(),
        now.month(),
        now.day(),
        now.hour(),
        now.minute(),
        now.second(),
    );
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
    {
        let _ = writeln!(file, "[{timestamp}] {message}");
    }
}

/// 生产用的拉起动作：子进程照旧版姿态——脱离会话组、stdin 接空设备、
/// stdout/err 进日志文件（不占 MCP 的 stdio 通道）。
pub fn real_launcher() -> LaunchFn {
    Arc::new(|command: &[String], log_path: &Path| Ok(real_spawn(command, log_path)?.id()))
}

/// [`real_launcher`] 的本体：按旧版姿态起一个子进程，把 [`std::process::Child`]
/// 给回来（看门狗的 [`Reaper`] 靠它收尸）。
pub fn real_spawn(command: &[String], log_path: &Path) -> std::io::Result<std::process::Child> {
    use std::os::unix::process::CommandExt;
    let Some(program) = command.first() else {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidInput,
            "拉起命令是空的",
        ));
    };
    let Some(directory) = log_path.parent() else {
        return Err(std::io::Error::other("日志路径没有父目录"));
    };
    let _ = std::fs::create_dir_all(directory);
    let log_file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path)?;
    let mut cmd = std::process::Command::new(program);
    // SAFETY: pre_exec 的闭包在 fork 后 exec 前运行；setsid 只改会话，
    // 对子进程没有别的影响，失败也不该拦住拉起。
    let detach = || {
        #[allow(unsafe_code)]
        // SAFETY: setsid 在 fork 后 exec 前调用，这里只改会话。
        unsafe {
            libc::setsid()
        };
        Ok(())
    };
    cmd.args(command.iter().skip(1))
        .stdin(std::process::Stdio::null())
        .stdout(log_file.try_clone()?)
        .stderr(log_file)
        // 脱离会话组：MCP 进程退出，拉起的核心不跟着死。
        .process_group(0);
    // SAFETY: pre_exec 的闭包在 fork 后 exec 前运行；setsid 只改会话。
    unsafe {
        cmd.pre_exec(detach);
    }
    let child = cmd.spawn()?;
    Ok(child)
}

/// `DBGMCP_LOG_DIR` 解析的唯一去处：设了且非空用之，否则回退 `/tmp/dbg-mcp`
/// （评审第 9 条去重：原来 run_stdio 和 gui_restart 各写一份）。
pub fn log_dir_from_env() -> PathBuf {
    std::env::var("DBGMCP_LOG_DIR")
        .ok()
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp/dbg-mcp"))
}

/// 生产环境的一整套注入：读真实环境、真系统时钟、真睡、真拉起。名字默认没绑
/// （默认实例，票 single-instance）；绑了名字的调用方自己补 `instance_name`。
pub fn production_config(instance_dir: PathBuf, log_dir: PathBuf) -> Config {
    Config {
        instance_dir,
        instance_name: None,
        log_dir,
        env: Arc::new(|key| std::env::var(key).ok()),
        now: Arc::new(|| {
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|duration| duration.as_secs_f64())
                .unwrap_or(0.0)
        }),
        sleep: Arc::new(|seconds| std::thread::sleep(std::time::Duration::from_secs_f64(seconds))),
        launch: real_launcher(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // ---------- 附录 B.7 纯逻辑向量，逐条对应 ----------

    #[test]
    fn 开关环境变量未设置_默认开启() {
        assert!(enabled_from(None));
    }

    #[test]
    fn 开关设为0_关闭() {
        assert!(!enabled_from(Some("0")));
        for off in ["false", "no", "off", " OFF "] {
            assert!(!enabled_from(Some(off)), "{off:?} 该关");
        }
        assert!(enabled_from(Some("1")));
    }

    #[test]
    fn 自定义命令解析成两段() {
        let cmd = split_command("sleep 30");
        assert_eq!(cmd, vec!["sleep".to_owned(), "30".to_owned()]);
    }

    #[test]
    fn display是0_可以拉起() {
        assert!(display_ok(Some(":0"), None));
        assert!(display_ok(None, Some("wayland-0")));
    }

    #[test]
    fn 两个显示变量都没有_跳过() {
        assert!(!display_ok(None, None));
        // 空串等于没有。
        assert!(!display_ok(Some(""), Some("")));
    }

    #[test]
    fn 放弃标志置位后调用复位_清除() {
        let mut state = WatchdogState {
            gave_up: true,
            seen_live: true,
            consecutive_failures: 3,
        };
        assert!(state.gave_up);
        state.reset();
        assert!(!state.gave_up);
        // 照旧版 reset_watchdog()：复位只清放弃标志，连败计数留给重拉成功清零
        // （双轴评审第 6 条对齐）。
        assert_eq!(state.consecutive_failures, 3);
    }

    #[test]
    fn 回收器空手收尸_什么都不做() {
        let reaper = Reaper::default();
        reaper.reap(); // 没有子进程也不该出岔子
    }

    #[test]
    fn 引号里的空白算一个词_对齐shlex() {
        assert_eq!(
            split_command("sh -c \"echo hi\""),
            vec!["sh".to_owned(), "-c".to_owned(), "echo hi".to_owned()]
        );
    }
}
