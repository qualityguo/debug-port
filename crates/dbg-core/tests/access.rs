//! 本地接口的握手规则（ADR 0003）：Host 必须是回环地址；浏览器会带 Origin，带了就得是本工具自己的来源。
//! 令牌每个连接都要带，比较不因内容不同而提前返回。

use dbg_core::access::{Rejected, check_handshake, token_matches};

#[test]
fn host_must_be_present() {
    assert_eq!(check_handshake(None, None), Err(Rejected::MissingHost));
}

#[test]
fn host_must_be_a_loopback_name() {
    assert_eq!(
        check_handshake(Some("192.168.1.5:40123"), None),
        Err(Rejected::HostNotLoopback)
    );
    // DNS 重绑定：别人的域名解析到 127.0.0.1
    assert_eq!(
        check_handshake(Some("evil.example:40123"), None),
        Err(Rejected::HostNotLoopback)
    );
    assert_eq!(
        check_handshake(Some("not a host"), None),
        Err(Rejected::HostNotLoopback)
    );
}

#[test]
fn host_on_loopback_is_accepted_in_all_its_spellings() {
    assert_eq!(check_handshake(Some("127.0.0.1:40123"), None), Ok(()));
    assert_eq!(check_handshake(Some("localhost:40123"), None), Ok(()));
    assert_eq!(check_handshake(Some("[::1]:40123"), None), Ok(()));
    assert_eq!(check_handshake(Some("127.0.0.1"), None), Ok(()));
}

#[test]
fn origin_from_another_site_is_rejected() {
    assert_eq!(
        check_handshake(Some("127.0.0.1:40123"), Some("https://evil.example")),
        Err(Rejected::OriginMismatch)
    );
    assert_eq!(
        check_handshake(Some("127.0.0.1:40123"), Some("null")),
        Err(Rejected::OriginMismatch)
    );
    // 同在回环上，但不是同一个来源
    assert_eq!(
        check_handshake(Some("127.0.0.1:40123"), Some("http://localhost:40123")),
        Err(Rejected::OriginMismatch)
    );
    assert_eq!(
        check_handshake(Some("127.0.0.1:40123"), Some("http://127.0.0.1:5173")),
        Err(Rejected::OriginMismatch)
    );
}

#[test]
fn origin_that_is_not_http_is_rejected() {
    assert_eq!(
        check_handshake(Some("127.0.0.1:40123"), Some("ftp://127.0.0.1:40123")),
        Err(Rejected::BadOrigin)
    );
    assert_eq!(
        check_handshake(Some("127.0.0.1:40123"), Some("127.0.0.1:40123")),
        Err(Rejected::BadOrigin)
    );
}

#[test]
fn the_tool_s_own_origin_is_accepted() {
    assert_eq!(
        check_handshake(Some("127.0.0.1:40123"), Some("http://127.0.0.1:40123")),
        Ok(())
    );
    assert_eq!(
        check_handshake(Some("[::1]:40123"), Some("http://[::1]:40123")),
        Ok(())
    );
    assert_eq!(
        check_handshake(Some("127.0.0.1"), Some("http://127.0.0.1")),
        Ok(())
    );
    // 大小写不影响
    assert_eq!(
        check_handshake(Some("localhost:40123"), Some("http://LOCALHOST:40123")),
        Ok(())
    );
}

#[test]
fn token_must_be_exactly_equal() {
    assert!(token_matches("0f3a", "0f3a"));
    assert!(!token_matches("0f3a", "0f3b"));
    assert!(!token_matches("0f3a", "0f3"));
    assert!(!token_matches("0f3a", "0f3a00"));
    assert!(!token_matches("0f3a", "0F3A"));
}

#[test]
fn an_empty_expected_token_never_matches() {
    assert!(!token_matches("", ""));
}
