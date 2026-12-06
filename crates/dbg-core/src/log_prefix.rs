//! 收发日志的行前缀格式，同旧版 `send_receive.py` 的 `_log_prefix`。
//!
//! 形状：`[时:分:秒.毫秒] [方向][字符集]`，网络模式再加 `[对端] `（注意后缀带空格）。

use jiff::ZonedDateTime;

/// 日志前缀。方向是 `RX` / `TX`；字符集沿用旧版的写法（`"gbk"` 显示 `GBK`，其余显示 `UTF8`）；
/// `peer` 非空时追加 `[对端] `；时间不给就用现在。
///
/// 时间是本机墙钟（时区跟系统走），旧版是 `datetime.now()`。
pub fn log_prefix(
    direction: &str,
    encoding: &str,
    peer: &str,
    ts: Option<&ZonedDateTime>,
) -> String {
    let name = if encoding == "gbk" { "GBK" } else { "UTF8" };
    let suffix = if peer.is_empty() {
        String::new()
    } else {
        format!("[{peer}] ")
    };
    // 旧版是 strftime('%H:%M:%S.%f') 再砍掉最后三位，即毫秒、截断不进位。
    let now = ts.cloned().unwrap_or_else(ZonedDateTime::now);
    format!(
        "[{:02}:{:02}:{:02}.{:03}] [{direction}][{name}]{suffix}",
        now.hour(),
        now.minute(),
        now.second(),
        now.subsec_nanosecond() / 1_000_000,
    )
}
