//! 本地接口的握手规则（ADR 0003）。
//!
//! 1. `Host` 必须是回环地址：`localhost`、`127.0.0.0/8`、`[::1]`。挡的是 DNS 重绑定。
//! 2. `Origin` 可以没有，MCP 服务这类非浏览器外壳不带它。带了就必须是本工具自己的来源：
//!    http 或 https，主机和端口与 `Host` 完全相同。挡的是别的网页。

use std::net::IpAddr;
use std::str::FromStr;

use http::uri::Authority;

/// 握手被拒绝的原因。
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum Rejected {
    #[error("缺少 Host 头")]
    MissingHost,
    #[error("Host 不是回环地址")]
    HostNotLoopback,
    #[error("Origin 不是 http 或 https 的来源")]
    BadOrigin,
    #[error("Origin 和 Host 不是同一个来源")]
    OriginMismatch,
}

/// 检查握手请求的 `Host` 和 `Origin` 两个头。
pub fn check_handshake(host: Option<&str>, origin: Option<&str>) -> Result<(), Rejected> {
    let host = host.ok_or(Rejected::MissingHost)?;
    let authority = Authority::from_str(host).map_err(|_| Rejected::HostNotLoopback)?;
    if !is_loopback(authority.host()) {
        return Err(Rejected::HostNotLoopback);
    }

    let Some(origin) = origin else {
        return Ok(());
    };
    // `Origin: null` 是“来源说不清”的页面，是一个来源，但不是本工具的。
    if origin == "null" {
        return Err(Rejected::OriginMismatch);
    }
    let uri = http::Uri::from_str(origin).map_err(|_| Rejected::BadOrigin)?;
    let origin_authority = uri.authority().ok_or(Rejected::BadOrigin)?;
    if !matches!(uri.scheme_str(), Some("http" | "https")) || uri.path() != "/" {
        return Err(Rejected::BadOrigin);
    }
    if !origin_authority
        .as_str()
        .eq_ignore_ascii_case(authority.as_str())
    {
        return Err(Rejected::OriginMismatch);
    }
    Ok(())
}

fn is_loopback(host: &str) -> bool {
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    bare.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// 令牌是否相符。逐字节比较完才下结论，不因第一个不同的字符提前返回。
pub fn token_matches(expected: &str, presented: &str) -> bool {
    if expected.is_empty() {
        return false;
    }
    let (a, b) = (expected.as_bytes(), presented.as_bytes());
    // 令牌长度是公开的，比长度不算泄露。
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |diff, (x, y)| diff | (x ^ y)) == 0
}
