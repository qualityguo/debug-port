//! pty 夹具读环的就绪保留（票 `.scratch/pty-test-load-flakiness/issues/01`）。
//!
//! 满载下「写入先于读取」是常态：字节先到内核缓冲，读方一段段取。夹具的读环
//! 曾在读到数据后无条件清就绪，重新登记时把缓冲里还没取走的字节事件丢了——
//! 就绪永久丢失，读方干等到超时。这条测试把触发排序钉成确定性场景：一次性写入
//! 比一次读多的字节，然后连续两段读，第二段必须立刻拿到。

use std::time::Duration;

use dbg_transport::testutil::PtyPair;

#[tokio::test]
async fn consecutive_reads_get_every_written_byte_even_when_written_before_reading() {
    let board = PtyPair::open().unwrap();
    board.start_loopback().await.unwrap();
    board.wait_until_raw(Duration::from_secs(5)).await.unwrap();

    // 先写 7+5 字节，再分两次读：第二段读开始时，字节早就躺在内核缓冲里了。
    board.write(b"from ui").unwrap();
    board.write(b"typed").unwrap();

    let short = Duration::from_secs(5);
    assert_eq!(board.read(7, short).await.unwrap(), b"from ui");
    assert_eq!(board.read(5, short).await.unwrap(), b"typed");
}
