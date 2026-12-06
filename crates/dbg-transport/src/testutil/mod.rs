//! 给集成测试用的假板子，只在 `testutil` 特性下编译。

pub mod pty;
pub mod ssh_server;

pub use pty::PtyPair;
pub use ssh_server::{PtyRequest, SshTestServer};
