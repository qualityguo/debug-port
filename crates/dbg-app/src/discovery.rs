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
        unsafe { libc::kill(self.pid as i32, 0) == 0 }
    }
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
