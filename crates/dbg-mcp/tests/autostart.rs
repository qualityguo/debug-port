//! 自动拉起（票 30）：守卫顺序五步、拉起锁、等就绪。
//!
//! 接缝 5：拉起动作可注入，本文件全程用假实现，零真子进程。实例发现走 M3 的
//! 发现文件槽位，不再用旧版的套接字路径。拉起锁按附录 C 第 10 条修正：权限
//! 0600、内容写进程号、释放时校验归属、20 秒过期接管。

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use dbg_mcp::autostart::{self, Config, EnvFn, LaunchFn, NowFn, Outcome, SleepFn};

/// 每条测试自己的临时目录：实例发现文件和拉起锁都落在这里。
fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "debug-port-mcp-autostart-{name}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// 拉起调用的记录：每条是（命令、日志路径）。
type LaunchCalls = Arc<Mutex<Vec<(Vec<String>, PathBuf)>>>;

/// 记下每次拉起的（命令、日志路径），返回注入用的拉起函数和调用记录。
fn fake_launcher() -> (LaunchFn, LaunchCalls) {
    let calls: LaunchCalls = Arc::default();
    let record = calls.clone();
    let launch: LaunchFn = Arc::new(move |command: &[String], log_path: &Path| {
        record
            .lock()
            .unwrap()
            .push((command.to_vec(), log_path.to_path_buf()));
        Ok(4321)
    });
    (launch, calls)
}

/// 环境变量注入：测试里不碰真实环境。
fn env_from(pairs: &[(&str, &str)]) -> EnvFn {
    let pairs: Vec<(String, String)> = pairs
        .iter()
        .map(|(key, value)| ((*key).to_owned(), (*value).to_owned()))
        .collect();
    Arc::new(move |key: &str| {
        pairs
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.clone())
    })
}

/// 不设任何变量的环境。
fn empty_env() -> EnvFn {
    Arc::new(|_| None)
}

/// 手动步进的假时钟：now 返回虚拟时间，sleep 前进 step。
/// 每步调用一次 `on_tick`（给测试机会在某个时刻放实例进槽位）。
fn fake_clock(on_tick: impl Fn(f64) + Send + Sync + 'static) -> (NowFn, SleepFn) {
    let time = Arc::new(std::sync::RwLock::new(0.0f64));
    let clock_time = time.clone();
    let now: NowFn = Arc::new(move || *clock_time.read().unwrap());
    let tick_time = time.clone();
    let tick = Arc::new(on_tick);
    let sleep: SleepFn = Arc::new(move |step: f64| {
        *tick_time.write().unwrap() += step;
        tick(*tick_time.read().unwrap());
    });
    (now, sleep)
}

fn config(dir: &Path, launch: LaunchFn, env: EnvFn) -> Config {
    // 时钟种子取真实墙钟（拉起锁的陈旧判定要和文件 mtime 同一刻度），sleep
    // 推进同一份虚拟时间：就绪等待零真等，修好期限语义（评审第 3 条）后也不
    // 会空转真 15 秒。
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs_f64();
    let time = Arc::new(std::sync::RwLock::new(seed));
    let clock_time = time.clone();
    let now: NowFn = Arc::new(move || *clock_time.read().unwrap());
    let sleep_time = time;
    Config {
        instance_dir: dir.to_path_buf(),
        instance_name: None,
        log_dir: dir.to_path_buf(),
        env,
        now,
        sleep: Arc::new(move |step: f64| *sleep_time.write().unwrap() += step),
        launch,
    }
}

/// 往槽位放一个活着的实例（pid 是本进程，is_alive 算真）。
fn put_live_instance(dir: &Path, id: &str) {
    let info = dbg_app::discovery::InstanceInfo {
        pid: std::process::id(),
        id: id.to_owned(),
        addr: "127.0.0.1:1".parse().unwrap(),
        token: "t".to_owned(),
        name: None,
    };
    dbg_app::discovery::write(dir, None, &info).unwrap();
}

/// 把文件的修改时间改成指定的时刻。
fn set_mtime(path: &Path, time: std::time::SystemTime) {
    std::fs::OpenOptions::new()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(time)
        .unwrap();
}

// ---------- 守卫顺序，五步各一条 ----------

#[test]
fn 第一步_开关关着_直接返回不拉起() {
    let dir = temp_dir("guard-switch");
    let (launch, calls) = fake_launcher();
    let outcome = autostart::maybe_autostart(&config(
        &dir,
        launch,
        env_from(&[("DBGMCP_AUTOSTART_GUI", "0")]),
    ));
    assert_eq!(outcome, Outcome::Disabled);
    assert!(calls.lock().unwrap().is_empty());
}

#[test]
fn 第二步_已有活着实例_不重复拉起() {
    let dir = temp_dir("guard-alive");
    let (launch, calls) = fake_launcher();
    put_live_instance(&dir, "alive");
    let outcome = autostart::maybe_autostart(&config(&dir, launch, empty_env()));
    assert_eq!(outcome, Outcome::InstanceAlive);
    assert!(calls.lock().unwrap().is_empty());
}

#[test]
fn 第三步_没有显示器_跳过不拉起() {
    let dir = temp_dir("guard-display");
    let (launch, calls) = fake_launcher();
    let outcome = autostart::maybe_autostart(&config(&dir, launch, empty_env()));
    assert_eq!(outcome, Outcome::NoDisplay);
    assert!(calls.lock().unwrap().is_empty());
}

#[test]
fn 第四步_拉起锁被占_返回不拉起() {
    let dir = temp_dir("guard-lock");
    let (launch, calls) = fake_launcher();
    let config = config(&dir, launch, env_from(&[("DISPLAY", ":0")]));
    // 别的进程刚拿走锁。
    assert!(autostart::acquire_lock(&dir, None, (config.now)()));
    let outcome = autostart::maybe_autostart(&config);
    assert_eq!(outcome, Outcome::LockBusy);
    assert!(calls.lock().unwrap().is_empty());
}

#[test]
fn 第五步_才拉起_默认命令是本程序serve_日志在log_dir下() {
    let dir = temp_dir("guard-launch");
    let (launch, calls) = fake_launcher();
    let config = config(
        &dir,
        launch,
        env_from(&[("DISPLAY", ":0"), ("WAYLAND_DISPLAY", "")]),
    );
    let Outcome::Launched { pid } = autostart::maybe_autostart(&config) else {
        panic!("该拉起，实际没到第五步");
    };
    assert_eq!(pid, 4321);
    let calls = calls.lock().unwrap();
    assert_eq!(calls.len(), 1);
    let (command, log_path) = &calls[0];
    // 没设 DBGMCP_GUI_CMD：默认命令是本可执行文件加 serve 子命令（拉起的是
    // serve 模式的核心，不开浏览器）。
    let expected_exe = std::env::current_exe().unwrap();
    assert_eq!(
        command,
        &vec![
            expected_exe.to_string_lossy().into_owned(),
            "serve".to_owned()
        ]
    );
    assert_eq!(log_path, &dir.join("gui-autostart.log"));
}

#[test]
fn 自定义命令设了_按它拉起() {
    let dir = temp_dir("guard-cmd");
    let (launch, calls) = fake_launcher();
    let config = config(
        &dir,
        launch,
        env_from(&[("DISPLAY", ":0"), ("DBGMCP_GUI_CMD", "sleep 30")]),
    );
    assert!(matches!(
        autostart::maybe_autostart(&config),
        Outcome::Launched { .. }
    ));
    assert_eq!(
        calls.lock().unwrap()[0].0,
        vec!["sleep".to_owned(), "30".to_owned()]
    );
}

// ---------- 拉起锁：附录 C 第 10 条修正，各一条 ----------

#[test]
fn 锁权限是0600() {
    let dir = temp_dir("lock-perms");
    let config = config(&dir, fake_launcher().0, empty_env());
    assert!(autostart::acquire_lock(&dir, None, (config.now)()));
    use std::os::unix::fs::PermissionsExt;
    let mode = std::fs::metadata(autostart::lock_path(&dir, None))
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600, "锁文件权限该是 0600");
}

#[test]
fn 锁内容写进程号() {
    let dir = temp_dir("lock-pid");
    let config = config(&dir, fake_launcher().0, empty_env());
    assert!(autostart::acquire_lock(&dir, None, (config.now)()));
    let content = std::fs::read_to_string(autostart::lock_path(&dir, None)).unwrap();
    assert_eq!(content.trim(), std::process::id().to_string());
}

#[test]
fn 释放锁校验归属_别人的锁不删() {
    let dir = temp_dir("lock-own");
    let config = config(&dir, fake_launcher().0, empty_env());
    // 写一个不是本进程的锁。
    std::fs::write(autostart::lock_path(&dir, None), "1\n").unwrap();
    assert!(
        !autostart::release_lock(&dir, None),
        "不是自己的锁，不该删也不该报成功"
    );
    assert!(autostart::lock_path(&dir, None).exists(), "别人的锁还该在");
    // 别人的锁拿不开（被占），拿掉它再拿：这次是自己的。
    std::fs::remove_file(autostart::lock_path(&dir, None)).unwrap();
    assert!(autostart::acquire_lock(&dir, None, (config.now)()));
    assert!(autostart::release_lock(&dir, None));
    assert!(!autostart::lock_path(&dir, None).exists());
}

#[test]
fn 陈旧锁二十秒后接管_新鲜锁不动() {
    let dir = temp_dir("lock-stale");
    let start = 1_000_000.0f64;
    // 冻结的钟配不动时间的 sleep 会把（修好期限语义后的）就绪等待卡死成空转：
    // 用同一份可推进的虚拟时钟（起点 start，sleep 前进它），就绪等待零真等。
    let time = Arc::new(std::sync::RwLock::new(start));
    let clock_time = time.clone();
    let now: NowFn = Arc::new(move || *clock_time.read().unwrap());
    // 时间此刻拿的锁就是「现在」的参照。
    std::fs::write(autostart::lock_path(&dir, None), "1\n").unwrap();
    let stale_time = std::time::UNIX_EPOCH
        + std::time::Duration::from_secs_f64(start - autostart::LOCK_STALE_SECONDS - 1.0);
    set_mtime(&autostart::lock_path(&dir, None), stale_time);
    let (launch, calls) = fake_launcher();
    let sleep_time = time;
    let stale_config = Config {
        instance_dir: dir.clone(),
        instance_name: None,
        log_dir: dir.clone(),
        env: env_from(&[("DISPLAY", ":0")]),
        now,
        sleep: Arc::new(move |step: f64| *sleep_time.write().unwrap() += step),
        launch,
    };
    assert!(
        matches!(
            autostart::maybe_autostart(&stale_config),
            Outcome::Launched { .. }
        ),
        "超龄的锁是陈旧锁，该接管"
    );
    assert_eq!(calls.lock().unwrap().len(), 1);
    // 等完就绪（这里实例一直没出现，虚拟时钟下零等待）锁已释放：
    // 锁的归属、内容在 acquire/release 的测试里单独验。
    assert!(!autostart::lock_path(&dir, None).exists());

    // 新鲜的锁（刚拿走）：别人不该动它。
    let dir2 = temp_dir("lock-fresh");
    let fresh = config(&dir2, fake_launcher().0, env_from(&[("DISPLAY", ":0")]));
    assert!(autostart::acquire_lock(&dir2, None, (fresh.now)()));
    assert_eq!(autostart::maybe_autostart(&fresh), Outcome::LockBusy);
}

// ---------- 等就绪：注入时钟，不真等 ----------

#[test]
fn 等就绪_发现文件出现即返回_不真等15秒() {
    let dir = temp_dir("ready-appear");
    // 虚拟时间走到 1.5 秒时放一个活实例进槽位。
    let appear_dir = dir.clone();
    let (now, sleep) = fake_clock(move |t| {
        if t >= 1.5 && dbg_app::discovery::find_alive(&appear_dir).is_empty() {
            put_live_instance(&appear_dir, "late");
        }
    });
    let dir_for_probe = dir.clone();
    let ready = autostart::wait_for_ready(
        move || !dbg_app::discovery::find_alive(&dir_for_probe).is_empty(),
        &mut move || now(),
        &mut move |step| sleep(step),
    );
    assert!(ready, "实例出现后该等到就绪");
    // 虚拟时钟全程没真睡：整条测试没有一处真实 0.5 秒等待，跑完就是证明。
}

#[test]
fn 等就绪_超时报未就绪() {
    let time = std::rc::Rc::new(std::cell::Cell::new(0.0f64));
    let sleeps = std::rc::Rc::new(std::cell::Cell::new(0u32));
    let clock_time = time.clone();
    let sleep_time = time.clone();
    let sleep_count = sleeps.clone();
    let ready =
        autostart::wait_for_ready(|| false, &mut move || clock_time.get(), &mut move |step| {
            sleep_time.set(sleep_time.get() + step);
            sleep_count.set(sleep_count.get() + 1);
        });
    assert!(!ready, "一直不就绪该返回 false");
    // 15 秒 / 0.5 秒一轮，正好 30 次等待后放弃。
    assert_eq!(sleeps.get(), 30);
    assert!(time.get() >= autostart::READY_TIMEOUT);
}

#[test]
fn 重拉慢启动_就绪上限内出现_算成功_零真等() {
    // 慢启动的核心：12 假秒（< READY_TIMEOUT=15）才在发现文件里露面。
    // 看门狗的 respawn 路径等就绪用的是同一个 wait_for_ready：期限自起点起算，
    // 慢启动不烧连败预算（双轴评审第 3/4 条）。
    let dir = temp_dir("respawn-slow-start");
    let appear_dir = dir.clone();
    let (now, sleep) = fake_clock(move |t| {
        if t >= 12.0 && dbg_app::discovery::find_alive(&appear_dir).is_empty() {
            put_live_instance(&appear_dir, "slow");
        }
    });
    let dir_for_probe = dir.clone();
    let ready = autostart::wait_for_ready(
        move || !dbg_app::discovery::find_alive(&dir_for_probe).is_empty(),
        &mut move || now(),
        &mut move |step| sleep(step),
    );
    assert!(ready, "15 秒内起来的慢核心该算重拉成功");
}

#[test]
fn 拉起成功后等就绪_锁被释放() {
    let dir = temp_dir("ready-lock");
    let appear_dir = dir.clone();
    let (now, sleep) = fake_clock(move |t| {
        if t >= 0.5 && dbg_app::discovery::find_alive(&appear_dir).is_empty() {
            put_live_instance(&appear_dir, "up");
        }
    });
    let (launch, _calls) = fake_launcher();
    let config = Config {
        instance_dir: dir.clone(),
        instance_name: None,
        log_dir: dir.clone(),
        env: env_from(&[("DISPLAY", ":0")]),
        now,
        sleep,
        launch,
    };
    assert!(matches!(
        autostart::maybe_autostart(&config),
        Outcome::Launched { .. }
    ));
    assert!(
        !autostart::lock_path(&dir, None).exists(),
        "等完就绪该释放锁（自己的锁）"
    );
}
