//! 实例发现文件：MCP 服务靠它找到在运行的实例和令牌（取代旧版的套接字路径）。
//!
//! 文件在仅本人可进的目录里（0700），仅本人可读写（0600），因为里面有令牌。槽位沿用
//! 旧版的做法：主路径 `instance.json` 加 `instance-2.json` 到 `instance-8.json`，按序
//! 探测，先找活着的那个；槽位的主人进程不在了就由新实例接管。
//!
//! 约定在 M3 定稿（见方案第 5 节 M3）：目录 `$XDG_RUNTIME_DIR/debug-port`，没有运行时
//! 目录就落到临时目录下按用户分的那份，`DEBUG_PORT_INSTANCE_DIR` 可改。旧版的
//! `DEBUG_ASSISTANT_GUI_SOCK` 由这套发现文件取代，不再读取。

use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// 最多同时记这么多实例。
const MAX_INSTANCES: usize = 8;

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

fn slot_path(dir: &Path, slot: usize) -> PathBuf {
    if slot == 1 {
        dir.join("instance.json")
    } else {
        dir.join(format!("instance-{slot}.json"))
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

/// 写一份发现文件，占第一个空着的或者原主已经不在的槽位。返回文件路径，实例退出时删掉它。
pub fn claim(dir: &Path, info: &InstanceInfo) -> std::io::Result<PathBuf> {
    prepare_dir(dir)?;
    for slot in 1..=MAX_INSTANCES {
        let path = slot_path(dir, slot);
        match read_slot(&path) {
            // 活着的实例占着这个槽位，看下一个。
            Some(occupied) if occupied.is_alive() && !occupied.describes(info) => continue,
            Some(_) => {
                // 过期的文件，拿掉再占。
                let _ = std::fs::remove_file(&path);
            }
            None => {}
        }
        // 读着是空的，写的时候可能别人已经抢先占了：这格让给它，看下一格。
        if let Err(error) = write_file(&path, info) {
            if error.kind() != std::io::ErrorKind::AlreadyExists {
                return Err(error);
            }
            continue;
        }
        return Ok(path);
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        format!(
            "已经有 {MAX_INSTANCES} 个实例在运行，{} 里没有空槽位",
            dir.display()
        ),
    ))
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

/// 写到固定的槽位，给测试用。
pub fn write(dir: &Path, info: &InstanceInfo) -> std::io::Result<PathBuf> {
    prepare_dir(dir)?;
    let path = slot_path(dir, 1);
    let _ = std::fs::remove_file(&path);
    write_file(&path, info)?;
    Ok(path)
}

/// 按槽位顺序列出还活着的实例。
pub fn find_alive(dir: &Path) -> Vec<InstanceInfo> {
    (1..=MAX_INSTANCES)
        .filter_map(|slot| read_slot(&slot_path(dir, slot)))
        .filter(InstanceInfo::is_alive)
        .collect()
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
}
