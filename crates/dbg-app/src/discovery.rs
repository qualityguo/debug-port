//! 实例发现文件：MCP 服务靠它找到在运行的实例和令牌（取代旧版的套接字路径）。
//!
//! 文件在仅本人可进的目录里（0700），仅本人可读写（0600），因为里面有令牌。
//! 每个实例占一个固定的文件（票 single-instance）：默认实例钉死 `instance.json`，
//! 命名实例（`serve --instance <名字>`）落 `instance-<名字>.json`；同目录同一
//! 目标文件已有活实例时申请失败（单实例守卫），主人进程不在了就由新实例接管。
//! 列表不再有「最多 8 个槽位」的硬编码，按目录动态扫描。
//!
//! 约定在 M3 定稿（见方案第 5 节 M3）：目录 `$XDG_RUNTIME_DIR/debug-port`，没有运行时
//! 目录就落到临时目录下按用户分的那份，`DEBUG_PORT_INSTANCE_DIR` 可改。旧版的
//! `DEBUG_ASSISTANT_GUI_SOCK` 由这套发现文件取代，不再读取。

use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// 发现文件里记的一个实例。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InstanceInfo {
    /// 实例的进程号。进程不在了，这份文件就是过期的。
    pub pid: u32,
    /// 这个实例自己的编号，随机生成。同一个进程里起多个实例时靠它区分谁是谁。
    pub id: String,
    /// 本地接口监听的地址。
    pub addr: SocketAddr,
    /// 连本地接口要带的令牌。
    pub token: String,
    /// 实例的名字：`serve --instance <名字>` 给的。默认实例没有名字（`None`）。
    /// 名字进文件内容是为了「连不上报错时能自述身份」（票 single-instance）。
    /// 旧文件的发现内容没有这个字段：缺省按默认实例算，不破坏既有文件。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
}

impl InstanceInfo {
    /// 给人打开的地址，令牌在 `#` 片段里。
    pub fn url(&self) -> String {
        format!("http://{}/#{}", self.addr, self.token)
    }

    /// 这个实例自己的发现文件。pid 和编号都一样才算。
    pub fn describes(&self, other: &InstanceInfo) -> bool {
        self.pid == other.pid && self.id == other.id
    }

    /// 这个进程还在不在。
    pub fn is_alive(&self) -> bool {
        // 信号 0 只查进程在不在，不发任何东西。
        // SAFETY: kill 对任意 pid 都安全，这里只是查询。
        if unsafe { libc::kill(self.pid as i32, 0) } != 0 {
            return false;
        }
        // pid 在，再查 `/proc` 的进程状态：僵尸（父进程还没收尸）不算活着，
        // 否则死实例的发现文件永远占坑。
        match std::fs::read_to_string(format!("/proc/{}/stat", self.pid)) {
            Ok(stat) => stat_state(&stat) != Some('Z'),
            // 读不到 `/proc`（极端环境）时退回 kill 的结论：在就是活着。
            Err(_) => true,
        }
    }
}

/// `/proc/<pid>/stat` 里的进程状态字段。字段 2 的 comm 可能带括号甚至 `)`，
/// 所以状态取最后一个 `)` 之后的第一个字符；解析不了返回 `None`。
fn stat_state(stat: &str) -> Option<char> {
    let after_comm = stat.rsplit_once(')')?.1.trim_start();
    after_comm.chars().next()
}

/// 默认的目录：`$XDG_RUNTIME_DIR/debug-port`，没有运行时目录就用临时目录下按用户分的那一份。
/// 设了 `DEBUG_PORT_INSTANCE_DIR` 就只用它（实例往那儿写，MCP 服务从那儿找）。
pub fn default_dir() -> std::io::Result<PathBuf> {
    if let Some(dir) = std::env::var_os("DEBUG_PORT_INSTANCE_DIR").filter(|value| !value.is_empty())
    {
        return Ok(PathBuf::from(dir));
    }
    if let Some(runtime) = std::env::var_os("XDG_RUNTIME_DIR").filter(|value| !value.is_empty()) {
        return Ok(PathBuf::from(runtime).join("debug-port"));
    }
    let uid = unsafe { libc::getuid() };
    Ok(std::env::temp_dir().join(format!("debug-port-{}", uid)))
}

/// 实例名字的合法形状：非空、纯 ASCII 字母数字加 `-` 和 `_`、最长 64。
/// 名字要进文件名（`instance-<名字>.json`），不能放行路径分隔符一类的字符
/// （票 single-instance）。合法时把名字原样带回去（clap 的 value_parser 形状）。
pub fn validate_name(name: &str) -> Result<String, String> {
    let ok = !name.is_empty()
        && name.len() <= 64
        && name.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        });
    if ok {
        Ok(name.to_owned())
    } else {
        Err(format!(
            "实例名字 {name:?} 不合法：只认字母、数字、- 和 _，最长 64 个字符"
        ))
    }
}

/// 一个实例的发现文件路径：默认实例钉死 `instance.json`（票 single-instance
/// 用户故事 7：现有「槽位 1 优先」的代码路径不改语义），命名实例落
/// `instance-<名字>.json`。
pub fn instance_path(dir: &Path, name: Option<&str>) -> PathBuf {
    match name {
        None => dir.join("instance.json"),
        Some(name) => dir.join(format!("instance-{name}.json")),
    }
}

fn prepare_dir(dir: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

fn read_slot(path: &Path) -> Option<InstanceInfo> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

/// 写一份发现文件，占住这个实例的目标文件。同目录同一目标文件已有活着的
/// 实例（复用 [`InstanceInfo::is_alive`]，含僵尸判断）就报错——单实例守卫
/// 在 serve 侧的落点（票 single-instance），报错文案带着现有实例的 `gui_url`
/// 与「并行隔离用 `--instance <名字>`」的逃生口提示。原主进程不在了（过期
/// 文件）就由本实例接管。返回文件路径，实例退出时删掉它。
pub fn claim(dir: &Path, name: Option<&str>, info: &InstanceInfo) -> std::io::Result<PathBuf> {
    prepare_dir(dir)?;
    // 双份事实对齐（评审）：路径名里的名字与文件内容里的 `info.name` 必须是
    // 同一个，否则会出现「文件叫 instance-lab.json、内容无名」的错位。
    debug_assert_eq!(
        name.is_none(),
        info.name.is_none(),
        "claim 的名字参数与 info.name 不一致"
    );
    debug_assert_eq!(
        name.map(str::to_owned),
        info.name.clone(),
        "claim 的名字参数与 info.name 不一致"
    );
    let path = instance_path(dir, name);
    match read_slot(&path) {
        // 活着的实例占着这个目标文件：申请失败，如实在报错里说清是谁占的。
        Some(occupied) if occupied.is_alive() && !occupied.describes(info) => {
            return Err(std::io::Error::new(
                std::io::ErrorKind::AlreadyExists,
                format!(
                    "这个目录已有这个实例在运行：{}（发现文件 {}）。要并行隔离，\
                     用 --instance <名字> 起命名实例",
                    occupied.url(),
                    path.display()
                ),
            ));
        }
        // 过期的文件，拿掉再占。
        Some(_) => {
            let _ = std::fs::remove_file(&path);
        }
        None => {}
    }
    write_file(&path, info)?;
    Ok(path)
}

fn write_file(path: &Path, info: &InstanceInfo) -> std::io::Result<()> {
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path)?;
    use std::io::Write;
    file.write_all(serde_json::to_string(info).unwrap().as_bytes())
}

/// 随机生成一个实例编号。
pub fn new_id() -> String {
    let mut bytes = [0u8; 16];
    rand::fill(&mut bytes);
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// 写一个实例的发现文件到它的目标路径，给测试用。
pub fn write(dir: &Path, name: Option<&str>, info: &InstanceInfo) -> std::io::Result<PathBuf> {
    prepare_dir(dir)?;
    let path = instance_path(dir, name);
    let _ = std::fs::remove_file(&path);
    write_file(&path, info)?;
    Ok(path)
}

/// 读出某个实例（按名字，`None` 是默认实例）的发现文件，主人在才算数。
pub fn read_instance(dir: &Path, name: Option<&str>) -> Option<InstanceInfo> {
    read_slot(&instance_path(dir, name)).filter(InstanceInfo::is_alive)
}

/// 读出**死了主人**的发现文件（文件在，pid 已不在）：残留死文件是「摘掉它」
/// 的依据——[`read_instance`] 对死文件返回 None，懒重连看不见它，看门狗放弃
/// 后没人摘就永远占着坑（票 sigterm-leftover-instance/01）。
pub fn read_stale(dir: &Path, name: Option<&str>) -> Option<InstanceInfo> {
    read_slot(&instance_path(dir, name)).filter(|info| !info.is_alive())
}

/// 某个实例（按名字）的发现文件在且主人活着。
pub fn is_instance_alive(dir: &Path, name: Option<&str>) -> bool {
    read_instance(dir, name).is_some()
}

/// 列出目录里还活着的实例：动态扫描 `instance*.json`（票 single-instance
/// 用户故事 8：没有「最多 8 个」的硬编码）。默认实例排最前——「槽位 1 优先」
/// 的现状语义只剩这一处含义。
pub fn find_alive(dir: &Path) -> Vec<InstanceInfo> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut found: Vec<(PathBuf, InstanceInfo)> = entries
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| {
                    name == "instance.json"
                        || (name.starts_with("instance-") && name.ends_with(".json"))
                })
        })
        .filter_map(|path| read_slot(&path).map(|info| (path, info)))
        .filter(|(_, info)| info.is_alive())
        .collect();
    found.sort_by_key(|(path, _)| path.file_name().map(|name| name.to_owned()));
    // 默认实例固定排最前。
    found.sort_by_key(|(path, _)| path.file_name() != Some(std::ffi::OsStr::new("instance.json")));
    found.into_iter().map(|(_, info)| info).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 起一个子进程并给它 SIGKILL、父进程不收尸，得到一个僵尸 pid：
    /// 子进程死了，但还占着 pid 等父进程 `wait`。
    fn zombie_pid() -> u32 {
        let child = std::process::Command::new("sleep")
            .arg("300")
            .spawn()
            .expect("sleep 一定能起");
        let pid = child.id();
        unsafe { libc::kill(pid as i32, libc::SIGKILL) };
        // 故意不 `child.wait()` 就把它丢掉：没人收尸，子进程成僵尸。
        drop(child);
        // 等它真的变成僵尸（SIGKILL 送达要一小会儿），超时就算失败。
        for _ in 0..100 {
            if let Ok(stat) = std::fs::read_to_string(format!("/proc/{pid}/stat"))
                && stat_state(&stat) == Some('Z')
            {
                return pid;
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
        panic!("子进程 1 秒内没变成僵尸");
    }

    /// 起一个子进程并收尸，得到一个确定不再存在的 pid。
    fn reaped_pid() -> u32 {
        let mut child = std::process::Command::new("sleep")
            .arg("300")
            .spawn()
            .expect("sleep 一定能起");
        let pid = child.id();
        child.kill().expect("kill 刚起的子进程一定成功");
        child.wait().expect("wait 刚起的子进程一定成功");
        pid
    }

    #[test]
    fn zombie_process_is_not_alive() {
        let info = InstanceInfo {
            pid: zombie_pid(),
            id: new_id(),
            addr: "127.0.0.1:1".parse().unwrap(),
            token: String::new(),
            name: None,
        };
        assert!(!info.is_alive(), "僵尸进程不该算活着");
    }

    #[test]
    fn own_process_is_alive() {
        let info = InstanceInfo {
            pid: std::process::id(),
            id: new_id(),
            addr: "127.0.0.1:1".parse().unwrap(),
            token: String::new(),
            name: None,
        };
        assert!(info.is_alive());
    }

    #[test]
    fn missing_process_is_not_alive() {
        let info = InstanceInfo {
            pid: reaped_pid(),
            id: new_id(),
            addr: "127.0.0.1:1".parse().unwrap(),
            token: String::new(),
            name: None,
        };
        assert!(!info.is_alive(), "收过尸的 pid 不该算活着");
    }

    #[test]
    fn stat_state_reads_the_field_after_comm() {
        // 字段 3 是进程状态；comm 可能带括号甚至 `)`，状态取最后一个 `)` 后面那个。
        assert_eq!(stat_state("1 (systemd) S 0 0 0 0"), Some('S'));
        assert_eq!(stat_state("7 (a)b) Z 1 2 3 4"), Some('Z'));
        assert_eq!(stat_state("没有括号的乱串"), None);
    }

    // ---- 票 single-instance：单实例守卫、名字字段、动态扫描 ----

    /// 活着（本进程）的假实例信息。
    fn live_info(id: &str, name: Option<&str>) -> InstanceInfo {
        InstanceInfo {
            pid: std::process::id(),
            id: id.to_owned(),
            addr: "127.0.0.1:1".parse().unwrap(),
            token: id.to_owned(),
            name: name.map(str::to_owned),
        }
    }

    #[test]
    fn 同一目标文件第二个申请被拒_文案带现有实例的地址() {
        let dir = std::env::temp_dir().join(format!(
            "debug-port-discovery-guard-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let first = live_info("first", None);
        claim(&dir, None, &first).unwrap();

        // 单实例守卫：同目录同一目标文件，第二个活实例申请被拒，报错文案里
        // 带现有实例的 gui_url 和逃生口提示（票 single-instance 用户故事 1、2）。
        let error = claim(&dir, None, &live_info("second", None)).unwrap_err();
        assert!(error.to_string().contains(&first.url()), "{error}");
        assert!(error.to_string().contains("--instance"), "{error}");

        // 命名实例同一规则：同名目标文件被活实例占着也拒。
        claim(&dir, Some("lab"), &live_info("lab", Some("lab"))).unwrap();
        let error = claim(&dir, Some("lab"), &live_info("other", Some("lab"))).unwrap_err();
        assert!(error.to_string().contains("--instance"), "{error}");

        // 自己（pid 和编号都一样）重新申请不算冲突——收尾重写的场景。
        claim(&dir, None, &first).unwrap();
    }

    #[test]
    fn 命名实例落同名文件_名字进发现内容() {
        let dir = std::env::temp_dir().join(format!(
            "debug-port-discovery-named-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let path = claim(&dir, Some("lab"), &live_info("lab", Some("lab"))).unwrap();
        assert_eq!(path, instance_path(&dir, Some("lab")));
        assert!(path.to_string_lossy().ends_with("instance-lab.json"));

        // 名字进了文件内容：读回来还在（连不上报错时要能自述身份）。
        let info = read_instance(&dir, Some("lab")).unwrap();
        assert_eq!(info.name.as_deref(), Some("lab"));
        // 旧文件没有名字字段也能读：缺省按默认实例算。
        let legacy = serde_json::json!({
            "pid": std::process::id(),
            "id": "legacy",
            "addr": "127.0.0.1:1",
            "token": "t",
        });
        std::fs::write(
            dir.join("instance.json"),
            serde_json::to_string(&legacy).unwrap(),
        )
        .unwrap();
        let info = read_instance(&dir, None).unwrap();
        assert_eq!(info.name, None);
    }

    #[test]
    fn 列表动态扫描_没有八个的上限_默认实例排最前() {
        let dir = std::env::temp_dir().join(format!(
            "debug-port-discovery-scan-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        // 十二个命名实例全部活着：旧的上限是 8 个槽位，现在不受约束。
        for index in 0..12 {
            let name = format!("inst-{index}");
            write(&dir, Some(&name), &live_info(&name, Some(&name))).unwrap();
        }
        write(&dir, None, &live_info("default", None)).unwrap();

        let found = find_alive(&dir);
        assert_eq!(found.len(), 13, "动态扫描不受旧 8 槽位上限约束");
        assert_eq!(found[0].name, None, "默认实例（instance.json）排最前");
        assert!(
            found[1..].iter().all(|info| info.name.is_some()),
            "其余是命名实例"
        );

        // 死实例（收过尸的 pid）不算活着。
        let dead = InstanceInfo {
            pid: reaped_pid(),
            ..live_info("dead", Some("dead"))
        };
        write(&dir, Some("dead"), &dead).unwrap();
        assert_eq!(find_alive(&dir).len(), 13);
    }

    #[test]
    fn 实例名字的形状校验() {
        assert!(validate_name("lab").is_ok());
        assert!(validate_name("a-b_9").is_ok());
        assert!(validate_name("").is_err(), "空名字不合法");
        assert!(validate_name("a/b").is_err(), "路径分隔符不放行");
        assert!(validate_name("有汉字").is_err());
        assert!(validate_name(&"x".repeat(65)).is_err(), "超长不放行");
    }
}
