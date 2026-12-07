//! 设置模型：旧版 QSettings 用到的键全部建模成有类型的字段。
//!
//! 新版设置存 JSON 文件（第 10 节第 2 条），QSettings 不迁移、从默认值起步。
//! 键名按旧版命名空间分组（`net/port` → `net.port`）；缺字段补默认值，
//! 多出来的未知字段忽略（向前兼容）。文件读写不在这里，M3 的「读写设置」接口落盘。
//!
//! `window/size` 不建模：窗口大小归浏览器管（M4 约定），分隔条位置照旧记忆。
//! 空闲退出时长是新版新增的键（行为变化第 12 条），没有旧命名空间，放在顶层。

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// 历史列表上限（旧版 `hosts[:8]`）。
pub const HISTORY_LIMIT: usize = 8;

/// 历史列表规则：去掉和本条相同的旧项、新的排最前、最多 8 条。
/// 旧版 send_receive 和 protocol 两处一模一样的三行，收拢成一个纯函数。
pub fn remember_history(history: &[String], entry: &str) -> Vec<String> {
    let mut out: Vec<String> = history
        .iter()
        .filter(|h| h.as_str() != entry)
        .cloned()
        .collect();
    out.insert(0, entry.to_owned());
    out.truncate(HISTORY_LIMIT);
    out
}

/// 空闲退出的默认时长：没有任何外壳连着满 10 分钟实例自己退出（行为变化第 12 条）。
pub const DEFAULT_IDLE_EXIT_SECONDS: u64 = 600;

/// 全部设置。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, TS)]
#[ts(export)]
pub struct Settings {
    #[serde(default)]
    pub tabs: Tabs,
    #[serde(default)]
    pub net: Net,
    #[serde(default)]
    pub input: Input,
    #[serde(default)]
    pub window: Window,
    #[serde(default)]
    pub protocol: Protocol,
    /// 终端页的 SSH 记忆（旧键 `terminal/*`）；密码不建模，不落盘。
    #[serde(default)]
    pub terminal: Terminal,
    /// 没有任何外壳连着满这么多秒，实例自己退出；0 表示不退出。
    /// 测试把时长设到极短实测，不引入假时钟（spec Testing Decisions）。
    #[serde(default = "default_idle_exit_seconds")]
    #[ts(type = "number")]
    pub idle_exit_seconds: u64,
}

impl Default for Settings {
    /// 默认值从 serde 的字段默认值来：空 JSON 反序列化一遍，和缺字段一条路，
    /// `Default` 和文件缺字段永远不会给出两套默认。
    fn default() -> Self {
        serde_json::from_str("{}").expect("空 JSON 一定能反序列化成默认设置")
    }
}

fn default_idle_exit_seconds() -> u64 {
    DEFAULT_IDLE_EXIT_SECONDS
}

/// 标签壳（旧键 `tabs/*`）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, TS)]
#[ts(export)]
pub struct Tabs {
    /// 上次开着页面的 key 列表，恢复时按它重建标签。
    #[serde(default)]
    pub keys: Vec<String>,
    #[serde(default)]
    pub titles: Vec<String>,
    /// 上次停留的页，默认第 0 页。
    #[serde(default)]
    pub current: usize,
}

/// 网络模式（旧键 `net/*`）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, TS)]
#[ts(export)]
pub struct Net {
    /// 端口输入框的内容，空串 = 没填过。
    #[serde(default)]
    pub port: String,
    /// 远程主机历史（最多 8 条）。
    #[serde(default)]
    pub remote_hosts: Vec<String>,
    /// UDP 远程主机历史（最多 8 条）。
    #[serde(default)]
    pub udp_remotes: Vec<String>,
}

/// 周期类输入（旧键 `input/*`）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, TS)]
#[ts(export)]
pub struct Input {
    /// 自动换行间隔，毫秒（第 10 节第 7 条：非法回退 3000 由页面判）。
    #[serde(default)]
    pub wrap_interval: String,
    /// 循环发送周期，毫秒。
    #[serde(default)]
    pub loop_interval: String,
}

/// 窗口布局（旧键 `window/*`）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, TS)]
#[ts(export)]
pub struct Window {
    /// 收发页分隔条的位置。
    #[serde(default)]
    pub splitter: Vec<u32>,
}

/// 指令页（旧键 `protocol/*`）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, TS)]
#[ts(export)]
pub struct Protocol {
    /// 上次打开的模板文件，启动时自动重载。
    #[serde(default)]
    pub last_file: String,
    #[serde(default)]
    pub port: String,
    #[serde(default)]
    pub remote_hosts: Vec<String>,
    #[serde(default)]
    pub udp_remotes: Vec<String>,
    /// 页内纵向分隔条。
    #[serde(default)]
    pub vsplit: Vec<u32>,
    /// 页内横向分隔条。
    #[serde(default)]
    pub hsplit: Vec<u32>,
}

/// 终端页（旧键 `terminal/*`）：SSH 凭据的记忆。
///
/// 密码故意不在模型里（票 21：密码不落盘）；文件里手塞的 password 字段当
/// 未知字段忽略。缺省值照旧版 `_restore_ssh_settings`：127.0.0.1 / 22 / root。
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, TS)]
#[ts(export)]
pub struct Terminal {
    #[serde(default = "default_ssh_host")]
    pub ssh_host: String,
    #[serde(default = "default_ssh_port")]
    pub ssh_port: u16,
    #[serde(default = "default_ssh_user")]
    pub ssh_user: String,
}

impl Default for Terminal {
    /// `Default` 和缺字段一个样：走 serde 的字段默认值。
    fn default() -> Self {
        serde_json::from_str("{}").expect("空 JSON 一定能反序列化成默认终端设置")
    }
}

fn default_ssh_host() -> String {
    "127.0.0.1".to_owned()
}

fn default_ssh_port() -> u16 {
    22
}

fn default_ssh_user() -> String {
    "root".to_owned()
}
