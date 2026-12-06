//! 传输：串口、TCP Client、TCP Server、UDP、SSH，统一成一种连接抽象。
//!
//! M0 只有终端页要用的两种，串口和 SSH。一条连接拆成读、写两半，都是 tokio 的异步读写，
//! 页面会话不关心对面到底是哪一种。

pub mod serial;
pub mod ssh;

#[cfg(feature = "testutil")]
pub mod testutil;

use tokio::io::{AsyncRead, AsyncWrite};

/// 一条连接的读半边：板子发来的字节从这里出。
pub type BoxedReader = Box<dyn AsyncRead + Unpin + Send>;

/// 一条连接的写半边：往这里写就是发给板子。
pub type BoxedWriter = Box<dyn AsyncWrite + Unpin + Send>;

/// 要打开哪一种连接。
pub enum Spec {
    Serial(SerialSpec),
    Ssh(SshSpec),
}

/// 串口：8 个数据位、无校验、1 个停止位、无流控。
#[derive(Clone)]
pub struct SerialSpec {
    pub port: String,
    pub baud: u32,
}

/// SSH：密码登录。
#[derive(Clone)]
pub struct SshSpec {
    pub host: String,
    pub port: u16,
    pub user: String,
    pub password: String,
}

/// 打开连接时出的错。
#[derive(Debug, thiserror::Error)]
pub enum ConnectError {
    #[error(transparent)]
    Io(#[from] std::io::Error),
    #[error("串口打不开：{0}")]
    Serial(#[from] serialport::Error),
    #[error("SSH 出错：{0}")]
    Ssh(#[from] russh::Error),
    #[error("SSH 认证失败：用户名或密码不对")]
    AuthFailed,
    #[error("SSH 连接超时")]
    TimedOut,
}

/// 一条打开的连接。
pub struct Connection {
    reader: BoxedReader,
    writer: BoxedWriter,
}

impl Connection {
    pub fn into_halves(self) -> (BoxedReader, BoxedWriter) {
        (self.reader, self.writer)
    }
}

/// 打开一条连接。
pub async fn open(spec: Spec) -> Result<Connection, ConnectError> {
    match spec {
        Spec::Serial(spec) => serial::open(&spec).await,
        Spec::Ssh(spec) => ssh::open(&spec).await,
    }
}
