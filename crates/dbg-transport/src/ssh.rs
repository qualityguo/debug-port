//! SSH 连接：密码登录，申请一个 xterm 的伪终端，开一个交互 shell。

use std::pin::Pin;
use std::sync::Arc;
use std::task::{Context, Poll};
use std::time::Duration;

use russh::client;
use russh::keys::PublicKeyOrCertificate;
use tokio::io::AsyncWrite;

use super::{ConnectError, Connection, SshSpec};

/// 连板子最多等这么久，和旧版一样。
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// 核心里还没有界面，先按这个尺寸申请伪终端，等界面连上来再同步行列。
const TERM: &str = "xterm";
const COLS: u32 = 80;
const ROWS: u32 = 24;

/// 主机指纹一律接受。这是有意的（迁移方案第 10 节第 10 条）：板子每重烧一次指纹就变，
/// 严格校验会每次都报错。已知主机列表和覆盖开关放到 M6 之后。
struct TrustAnyHostKey;

impl client::Handler for TrustAnyHostKey {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        _server_public_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        Ok(true)
    }
}

pub(crate) async fn open(spec: &SshSpec) -> Result<Connection, ConnectError> {
    let config = Arc::new(client::Config {
        inactivity_timeout: None,
        ..Default::default()
    });
    tokio::time::timeout(CONNECT_TIMEOUT, connect(config, spec))
        .await
        .map_err(|_| ConnectError::TimedOut)?
}

async fn connect(config: Arc<client::Config>, spec: &SshSpec) -> Result<Connection, ConnectError> {
    let mut session =
        client::connect(config, (spec.host.as_str(), spec.port), TrustAnyHostKey).await?;

    let auth = session
        .authenticate_password(&spec.user, &spec.password)
        .await?;
    if !auth.success() {
        return Err(ConnectError::AuthFailed);
    }

    let channel = session.channel_open_session().await?;
    channel
        .request_pty(true, TERM, COLS, ROWS, 0, 0, &[])
        .await?;
    channel.request_shell(true).await?;

    let (reader, writer) = tokio::io::split(channel.into_stream());
    Ok(Connection {
        reader: Box::new(reader),
        writer: Box::new(Holding {
            inner: writer,
            _session: session,
        }),
    })
}

/// SSH 的写半边，手里带着会话的句柄：会话要跟着连接一起活着。
struct Holding<W, T> {
    inner: W,
    _session: T,
}

// 只有 `inner` 会被固定住访问，`_session` 从不，所以哪怕句柄自己不是 Unpin，整体也是。
impl<W: Unpin, T> Unpin for Holding<W, T> {}

impl<W: AsyncWrite + Unpin, T> AsyncWrite for Holding<W, T> {
    fn poll_write(
        self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        buf: &[u8],
    ) -> Poll<std::io::Result<usize>> {
        Pin::new(&mut self.get_mut().inner).poll_write(cx, buf)
    }

    fn poll_flush(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_flush(cx)
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<std::io::Result<()>> {
        Pin::new(&mut self.get_mut().inner).poll_shutdown(cx)
    }
}
