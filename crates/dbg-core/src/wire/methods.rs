//! 本地接口几个方法的参数和结果。字段名和含义沿用旧版 `ipc.py`，界面和 MCP 服务都靠这一份类型。

use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// 一行的 `id`，形如 `gui:0`。
pub type PageRef = String;

/// 一个页面在 `pages` 里的样子。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PageInfo {
    /// 页面的 id，别的方法用它指页面。
    pub id: PageRef,
    pub title: String,
    pub plugin: String,
    pub connected: bool,
    /// `ssh` 或 `serial`。
    pub conn_type: String,
    /// 连的是什么：串口设备路径，或 `主机:端口`。
    pub target: String,
    pub charset: String,
    /// 这个页面支持的方法。
    pub supported: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PagesResult {
    pub pages: Vec<PageInfo>,
}

/// `send` 的参数：`text` 和 `hex` 二选一。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SendParams {
    pub page: PageRef,
    pub text: Option<String>,
    pub hex: Option<String>,
    /// 末尾补一个回车：等同按一次 Enter，只发 `\r`。
    #[serde(default)]
    pub append_newline: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SendResult {
    pub sent: usize,
    pub note: String,
}

/// `recv` 的参数。游标语义：只返回这个读者上次没读过的。
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RecvParams {
    pub page: PageRef,
    /// 最多取这么多字节。
    #[serde(default = "default_max_bytes")]
    pub max_bytes: usize,
    /// 没有新数据时最多等这么多秒。
    #[serde(default = "default_timeout")]
    pub timeout: f64,
    /// 只看不取，游标不动。
    #[serde(default)]
    pub peek: bool,
    /// 把控制序列洗成可读文本。M0 还不支持，给了会报错。
    #[serde(default)]
    pub clean: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RecvResult {
    /// 原始字节按页面的字符集解码，解不开的换成替换字符。
    pub text: String,
    /// 原始字节的十六进制，大写，空格隔开。
    pub hex: String,
    pub bytes: usize,
    /// 取完之后还剩多少没读。
    pub pending: usize,
    pub conn_id: PageRef,
}

fn default_max_bytes() -> usize {
    8192
}

fn default_timeout() -> f64 {
    1.0
}
