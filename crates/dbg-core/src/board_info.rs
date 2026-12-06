//! `board_info.json` 板级描述解析：向上查找、多板/单板两种格式、凭据解析。
//!
//! 沿用 scon 的约定：板级文件从工作目录（或其上级）逐级向上找 `board_info.json`；
//! SSH/串口停在密码提示时若配置里没有密码，回退读密码目录下的 `<名字>` 文件
//! （一行密码）。旧版密码目录固定 `~/.config/scon/pass`，新版做成参数注入，
//! 测试用临时目录，不再碰真实 `~/.config`（附录 C 第 7 条）。

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

/// 板级文件名， scon 约定。
pub const BOARD_FILE_NAME: &str = "board_info.json";

/// 板级配置缺失或格式错误。消息预格式化好，直接给用户看（MCP 工具的错误文案）。
#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct BoardInfoError(pub String);

// ---------- 数据模型 ----------

/// 一块板子的描述。字段全部宽容：缺了在解析时才报错，和旧版 get 的节奏一致。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
pub struct Board {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub desc: Option<String>,
    #[serde(default)]
    pub serial: Vec<SerialEntry>,
    #[serde(default)]
    pub ssh: Vec<SshEntry>,
    #[serde(default)]
    pub build: Option<BuildInfo>,
}

/// 串口条目（旧键 device/baud/name/password）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
pub struct SerialEntry {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub device: Option<String>,
    #[serde(default)]
    pub baud: Option<u32>,
    #[serde(default)]
    pub password: Option<String>,
}

/// SSH 条目（旧键 host/port/user/name/password）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
pub struct SshEntry {
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub host: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub user: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
}

/// 构建信息（transport_list 摘要里的 build_on_board）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
pub struct BuildInfo {
    #[serde(default)]
    pub on_board: Option<bool>,
}

/// 解析出来的一条连接参数。
#[derive(Debug, Clone, PartialEq)]
pub enum Connection {
    Ssh {
        host: String,
        port: u16,
        user: String,
        password: Option<String>,
    },
    Serial {
        device: String,
        baud: u32,
        password: Option<String>,
    },
}

/// 列表摘要（transport_list 给界面选设备用，等价旧版 `transport_list` 里内联的字典）。
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct BoardSummary {
    pub name: String,
    pub desc: String,
    /// 串口设备名数组。
    pub serial: Vec<Option<String>>,
    /// `user@host:port` 数组，user 缺省 root、port 缺省 22。
    pub ssh: Vec<String>,
    pub build_on_board: Option<bool>,
}

// ---------- 查找与装载 ----------

/// 从 start 逐级向上找 board_info.json，找不到返回 None。
pub fn find_board_file(start: &Path) -> Option<PathBuf> {
    let mut dir = Some(start);
    while let Some(d) = dir {
        let candidate = d.join(BOARD_FILE_NAME);
        if candidate.is_file() {
            return Some(candidate);
        }
        dir = d.parent();
    }
    None
}

/// 装载板级文件，统一返回板子列表；兼容 `{'boards': [...]}` 与单板对象两种顶层写法
/// （单板对象 = 顶层带 name/serial/ssh 任一键）。其余顶层形状报「格式错误」。
pub fn load_boards(path: &Path) -> Result<Vec<Board>, BoardInfoError> {
    let text = fs::read_to_string(path)
        .map_err(|e| BoardInfoError(format!("{} 读取失败: {e}", path.display())))?;
    let value: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| BoardInfoError(format!("{} 解析失败: {e}", path.display())))?;
    let malformed = || {
        BoardInfoError(format!(
            "{} 格式错误: 顶层需为 {{'boards': [...]}} 或单板对象",
            path.display()
        ))
    };
    if !value.is_object() {
        return Err(malformed());
    }
    // 旧版语义：有 boards 键就只用它（哪怕解析失败也不回退单板对象）；
    // 单板对象 = 顶层带 name/serial/ssh 任一键，包成单元素列表（旧版 boards = [data]）。
    let boards: Vec<Board> = match value.get("boards") {
        Some(v) => serde_json::from_value(v.clone()).map_err(|_| malformed())?,
        None => {
            let looks_single = ["name", "serial", "ssh"]
                .iter()
                .any(|k| value.get(*k).is_some());
            if !looks_single {
                return Err(malformed());
            }
            vec![serde_json::from_value::<Board>(value).map_err(|_| malformed())?]
        }
    };
    Ok(boards)
}

/// 找到并装载；找不到文件时报错（文案同旧版 load_or_raise）。
pub fn load_or_raise(start: &Path) -> Result<(PathBuf, Vec<Board>), BoardInfoError> {
    match find_board_file(start) {
        Some(path) => {
            let boards = load_boards(&path)?;
            Ok((path, boards))
        }
        None => Err(BoardInfoError(
            "未找到 board_info.json(从当前目录逐级向上查找)。请先在工程根目录创建板级描述文件,或用参数直接指定 device/host 等连接信息"
                .to_owned(),
        )),
    }
}

// ---------- 凭据与解析 ----------

/// 回退密码文件：密码目录下 `<名字>`，第一行即密码；读不到或空行返回 None。
pub fn fallback_password(name: &str, pass_dir: &Path) -> Option<String> {
    let path = pass_dir.join(name);
    let text = fs::read_to_string(path).ok()?;
    let line = text.lines().next()?.trim().to_owned();
    (!line.is_empty()).then_some(line)
}

/// 密码取值顺序：配置里的非空密码优先，然后按名字依次回退密码文件。
fn password_or_fallback(
    configured: Option<&String>,
    fallbacks: [&str; 2],
    pass_dir: &Path,
) -> Option<String> {
    let configured = configured.filter(|p| !p.is_empty());
    if configured.is_some() {
        return configured.cloned();
    }
    fallbacks
        .iter()
        .find_map(|name| fallback_password(name, pass_dir))
}

/// 从 ssh/serial 数组里挑一项：iface 匹配 name 字段，否则取第一项。
fn pick<'a, T>(
    entries: &'a [T],
    iface: Option<&str>,
    name_of: impl Fn(&T) -> Option<&str>,
    what: &str,
) -> Result<Option<&'a T>, BoardInfoError> {
    if let Some(iface) = iface {
        entries
            .iter()
            .find(|e| name_of(e) == Some(iface))
            .map(Some)
            .ok_or_else(|| BoardInfoError(format!("板子没有名为 '{iface}' 的{what}条目")))
    } else {
        Ok(entries.first())
    }
}

/// 连接类别。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum LinkKind {
    #[default]
    Ssh,
    Serial,
}

/// 解析出一条连接参数。`board` 给 None 时只有单板才成；密码优先取配置，
/// 缺省回退密码文件（板名，然后条目名——串口条目没有名字时回退设备名）。
pub fn resolve(
    board: Option<&str>,
    iface: Option<&str>,
    kind: LinkKind,
    start: &Path,
    pass_dir: &Path,
) -> Result<Connection, BoardInfoError> {
    let (_, boards) = load_or_raise(start)?;
    let entry = match board {
        None => {
            if boards.len() == 1 {
                &boards[0]
            } else {
                let names = list_names(&boards);
                return Err(BoardInfoError(format!(
                    "存在多块板子,请用 board 参数指定: {names}"
                )));
            }
        }
        Some(want) => boards
            .iter()
            .find(|b| b.name.as_deref() == Some(want))
            .ok_or_else(|| {
                let names = list_names(&boards);
                BoardInfoError(format!("board_info.json 里没有板子 '{want}';现有: {names}"))
            })?,
    };
    let name = entry.name.as_deref().unwrap_or("");
    match kind {
        LinkKind::Serial => {
            let picked = pick(&entry.serial, iface, |e| e.name.as_deref(), "串口")?
                .ok_or_else(|| BoardInfoError(format!("板子 '{name}' 没有配置 serial 条目")))?;
            let device = picked
                .device
                .clone()
                .ok_or_else(|| BoardInfoError(format!("板子 '{name}' 的串口条目缺少 device")))?;
            let baud = picked.baud.unwrap_or(115200);
            let password =
                password_or_fallback(picked.password.as_ref(), [name, &device], pass_dir);
            Ok(Connection::Serial {
                device,
                baud,
                password,
            })
        }
        LinkKind::Ssh => {
            let picked = pick(&entry.ssh, iface, |e| e.name.as_deref(), "SSH")?
                .ok_or_else(|| BoardInfoError(format!("板子 '{name}' 没有配置 ssh 条目")))?;
            let host = picked
                .host
                .clone()
                .ok_or_else(|| BoardInfoError(format!("板子 '{name}' 的 SSH 条目缺少 host")))?;
            let port = picked.port.unwrap_or(22);
            let user = picked.user.clone().unwrap_or_else(|| "root".to_owned());
            let tag = picked
                .name
                .clone()
                .or_else(|| iface.map(str::to_owned))
                .unwrap_or_else(|| "ssh".to_owned());
            let password = password_or_fallback(picked.password.as_ref(), [name, &tag], pass_dir);
            Ok(Connection::Ssh {
                host,
                port,
                user,
                password,
            })
        }
    }
}

/// 板子名单：没名字的按位置叫 #i（旧版错误提示里的写法）。
fn list_names(boards: &[Board]) -> String {
    boards
        .iter()
        .enumerate()
        .map(|(i, b)| b.name.clone().unwrap_or_else(|| format!("#{i}")))
        .collect::<Vec<_>>()
        .join(", ")
}

/// 列表摘要，等价旧版 `transport_list` 里给每块板子拼的字典。
pub fn summarize(board: &Board) -> BoardSummary {
    BoardSummary {
        name: board.name.clone().unwrap_or_else(|| "?".to_owned()),
        desc: board.desc.clone().unwrap_or_default(),
        serial: board.serial.iter().map(|e| e.device.clone()).collect(),
        ssh: board
            .ssh
            .iter()
            .map(|e| {
                format!(
                    "{}@{}:{}",
                    e.user.as_deref().unwrap_or("root"),
                    e.host.as_deref().unwrap_or(""),
                    e.port.unwrap_or(22)
                )
            })
            .collect(),
        build_on_board: board.build.as_ref().and_then(|b| b.on_board),
    }
}
