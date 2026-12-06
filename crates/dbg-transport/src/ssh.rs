//! SSH 连接：密码登录，申请一个 xterm 的伪终端，开一个交互 shell。

use std::sync::Arc;
use std::time::Duration;

use russh::client;
use russh::keys::PublicKeyOrCertificate;

use super::{BoxedWriter, ConnectError, Connection, SshSpec};

/// 连板子最多等这么久，和旧版一样。
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);

/// 核心里还没有界面，先按这个尺寸申请伪终端，等界面连上来再同步行列。
const TERM: &str = "xterm";
const COLS: u32 = 80;
const ROWS: u32 = 24;

/// 主机指纹一律接受。这是有意的（迁移方案第 10 节第 10 条）：板子每重烧一次指纹就变，
/// 严格校验会每次都报错。已知主机列表和覆盖开关放到 M6 之后。
pub(crate) struct TrustAnyHostKey;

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

async fn connect(
    config: Arc<client::Config>,
    spec: &SshSpec,
) -> Result<Connection, ConnectError> {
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

    // 写端另做一份发字节的口；整条通道交给连接去拆：读半边进后台任务，
    // 写半边留着当控制操作（行列同步）的入口；会话句柄也留下来，会话要跟着
    // 连接一起活着。
    let writer: BoxedWriter = Box::new(channel.make_writer());
    Ok(Connection::from_ssh_channel(
        channel,
        writer,
        session,
        // 旧版读循环里 recv 返回空（远端正常关闭）报的就是这句。
        "远程主机关闭了连接",
    ))
}
