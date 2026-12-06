//! 给集成测试用的假板子，只在 `testutil` 特性下编译。

pub mod pty;
pub mod ssh_server;

/// 等另一头动作，最多这么久。超时说明数据根本没到，不是慢。
pub const WAIT: std::time::Duration = std::time::Duration::from_secs(5);

/// 从连接的读半边读满 `len` 字节。
pub async fn read_exact(
    reader: &mut (impl tokio::io::AsyncReadExt + Unpin),
    len: usize,
) -> Vec<u8> {
    let mut buf = vec![0; len];
    tokio::time::timeout(WAIT, reader.read_exact(&mut buf))
        .await
        .expect("读超时")
        .expect("读失败");
    buf
}

pub use pty::PtyPair;
pub use ssh_server::{BoardWriter, PtyRequest, SshTestServer, WindowChange};
