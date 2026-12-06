//! 字节流的分接（沿用旧版 `ipc.py` 里的 tap）：每个读者一份游标，只拿到上次读完之后新到的。

use dbg_core::tap::ByteTap;

/// 灌进去的字节数超过上限时，旧版一次扔掉这么多。
const TRIM: usize = 512 * 1024;
/// 缓冲最多留这么多，旧版是两百万字节。
const CAP: usize = 2 * 1024 * 1024;

#[test]
fn a_reader_gets_only_what_arrived_after_it_last_read() {
    let mut tap = ByteTap::new();
    assert_eq!(tap.pending(), 0);

    tap.feed(b"hello ");
    assert_eq!(tap.take(8192), b"hello ");
    // 再读一次不重复。
    assert_eq!(tap.take(8192), b"");
    assert_eq!(tap.pending(), 0);

    tap.feed(b"world");
    assert_eq!(tap.take(8192), b"world");
}

#[test]
fn taking_is_capped_at_max_bytes_and_the_rest_stays() {
    let mut tap = ByteTap::new();
    tap.feed(b"0123456789");

    assert_eq!(tap.take(4), b"0123");
    assert_eq!(tap.pending(), 6);
    assert_eq!(tap.take(4), b"4567");
    assert_eq!(tap.take(4), b"89");
}

#[test]
fn peeking_does_not_move_the_cursor() {
    let mut tap = ByteTap::new();
    tap.feed(b"abc");

    assert_eq!(tap.peek(8192), b"abc");
    assert_eq!(tap.peek(2), b"ab");
    assert_eq!(tap.pending(), 3);
    assert_eq!(tap.take(8192), b"abc");
}

#[test]
fn when_the_buffer_overflows_the_oldest_bytes_are_dropped_and_the_reader_does_not_see_them_twice() {
    let mut tap = ByteTap::new();
    let chunk = vec![b'x'; 64 * 1024];
    while tap.buffered() + chunk.len() <= CAP {
        tap.feed(&chunk);
    }
    assert_eq!(tap.pending(), tap.buffered());

    tap.feed(&chunk);

    assert_eq!(tap.buffered(), CAP - TRIM + chunk.len());
    // 读者没读过的字节被扔掉了：游标跟着挪到缓冲的开头，剩下的都是真还在的。
    assert_eq!(tap.pending(), tap.buffered());
    assert!(tap.take(usize::MAX).iter().all(|&byte| byte == b'x'));
}

#[test]
fn a_reader_can_skip_everything_without_reading_it() {
    let mut tap = ByteTap::new();
    tap.feed(b"old");
    tap.skip_all();
    tap.feed(b"new");

    assert_eq!(tap.take(8192), b"new");
}
