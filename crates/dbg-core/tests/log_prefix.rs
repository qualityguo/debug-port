//! 收发日志的行前缀格式（旧断言「时间戳已加」「记录:带日志前缀帧」的格式出处，
//! 实现在 `send_receive.py` 的 `_log_prefix`）。

use dbg_core::log_prefix::log_prefix;
use jiff::civil::date;
use jiff::tz::TimeZone;

fn at(hour: i8, minute: i8, second: i8, millis: i32) -> jiff::ZonedDateTime {
    date(2026, 12, 6)
        .at(hour, minute, second, millis * 1_000_000)
        .to_zoned_datetime(TimeZone::UTC)
        .unwrap()
}

#[test]
fn prefix_has_time_direction_and_charset() {
    assert_eq!(
        log_prefix("RX", "utf-8", "", Some(&at(12, 34, 56, 789))),
        "[12:34:56.789] [RX][UTF8]"
    );
}

#[test]
fn gbk_displays_as_gbk_otherwise_utf8() {
    assert_eq!(
        log_prefix("TX", "gbk", "", Some(&at(9, 8, 7, 0))),
        "[09:08:07.000] [TX][GBK]"
    );
    assert_eq!(
        log_prefix("TX", "没见过的字符集", "", Some(&at(9, 8, 7, 0))),
        "[09:08:07.000] [TX][UTF8]"
    );
}

#[test]
fn network_mode_carries_the_peer_with_a_trailing_space() {
    assert_eq!(
        log_prefix("RX", "utf-8", "192.168.1.50:5555", Some(&at(23, 59, 1, 12))),
        "[23:59:01.012] [RX][UTF8][192.168.1.50:5555] "
    );
}
