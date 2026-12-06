//! 设置模型：旧版 QSettings 用到的键全部建模成有类型的字段。
//!
//! 新版设置存 JSON 文件（第 10 节第 2 条），QSettings 不迁移、从默认值起步。
//! 键名按旧版命名空间分组（`net/port` → `net.port`）；缺字段补默认值，
//! 多出来的未知字段忽略（向前兼容）。文件读写不在这里，M3 的「读写设置」接口落盘。
//!
//! `window/size` 不建模：窗口大小归浏览器管（M4 约定），分隔条位置照旧记忆。

use serde::{Deserialize, Serialize};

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

/// 全部设置。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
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
}

/// 标签壳（旧键 `tabs/*`）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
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
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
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
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
pub struct Input {
    /// 自动换行间隔，毫秒（第 10 节第 7 条：非法回退 3000 由页面判）。
    #[serde(default)]
    pub wrap_interval: String,
    /// 循环发送周期，毫秒。
    #[serde(default)]
    pub loop_interval: String,
}

/// 窗口布局（旧键 `window/*`）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
pub struct Window {
    /// 收发页分隔条的位置。
    #[serde(default)]
    pub splitter: Vec<u32>,
}

/// 指令页（旧键 `protocol/*`）。
#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq)]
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
