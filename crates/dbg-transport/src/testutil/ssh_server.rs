//! 进程内的 SSH 测试服务器：冒充板子那一头。不依赖系统里的 sshd，也不需要 sudo。
//!
//! 它接受任何用户名和密码（也可以让它拒收密码），客户端申请伪终端和 shell 都答应，
//! 然后扮演一块板子：测试用 [`SshTestServer::write`] 给的字节从 shell 吐出来，
//! 客户端敲过来的字节数在 [`SshTestServer::received`] 里。

use std::io;
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use bytes::Bytes;
use russh::keys::Algorithm;
use russh::keys::PrivateKey;
use russh::server::Server as _;
use russh::server::{Auth, ChannelOpenHandle, Handle, Msg, RunningServerHandle, Session};
use russh::{Channel, ChannelId, Pty};
use tokio::net::TcpListener;
use tokio::sync::{Notify, mpsc, oneshot};
use tokio::task::JoinHandle;

use crate::{Spec, SshSpec};

/// 等另一头动作最多等这么久。
const WAIT: Duration = Duration::from_secs(5);

/// 客户端申请的伪终端。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PtyRequest {
    pub term: String,
    pub cols: u32,
    pub rows: u32,
}

/// 客户端发来的窗口尺寸变化。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WindowChange {
    pub cols: u32,
    pub rows: u32,
}

pub struct SshTestServer {
    addr: SocketAddr,
    /// 板子要吐给 shell 的字节，交给 shell 那个任务发出去。
    board_output: mpsc::UnboundedSender<Bytes>,
    shared: Arc<Shared>,
    accept_loop: JoinHandle<()>,
    shutdown: RunningServerHandle,
}

struct Shared {
    accept_password: bool,
    /// 连上来之后 shell 那个任务要读的板子输出。
    shell_input: Mutex<Option<mpsc::UnboundedReceiver<Bytes>>>,
    pty_request: Mutex<Option<PtyRequest>>,
    pty_notify: Notify,
    /// 客户端发来的窗口尺寸变化。
    window_change: Mutex<Option<WindowChange>>,
    /// 客户端发来的窗口尺寸变化，全部记下来（连接期间可能同步好几次）。
    window_changes: Mutex<Vec<WindowChange>>,
    window_change_notify: Notify,
    /// 客户端敲过来的字节。
    received: Mutex<Vec<u8>>,
    received_notify: Notify,
    /// 客户端有没有把 shell 开起来。
    shell_open: Mutex<bool>,
    shell_notify: Notify,
    /// 客户端的 shell 通道，关掉它就等于板子挂断了这一头。
    shell: Mutex<Option<(Handle, ChannelId)>>,
    /// 客户端有没有把连接收掉。
    disconnected: Mutex<bool>,
    disconnect_notify: Notify,
}

impl SshTestServer {
    /// 起一个来者不拒的服务器。
    pub async fn start() -> io::Result<Self> {
        Self::start_with(true, 0).await
    }

    /// 起一个拒收密码的服务器，用来看认证失败时的表现。
    pub async fn start_rejecting_passwords() -> io::Result<Self> {
        Self::start_with(false, 0).await
    }

    /// 起一个来者不拒的服务器，监听给定的端口（给手工验证用的假板子）。
    pub async fn start_on(port: u16) -> io::Result<Self> {
        Self::start_with(true, port).await
    }

    /// 起一个拒收密码的服务器，监听给定的端口（假板子演认证失败用）。
    pub async fn start_rejecting_on(port: u16) -> io::Result<Self> {
        Self::start_with(false, port).await
    }

    async fn start_with(accept_password: bool, port: u16) -> io::Result<Self> {
        let key =
            PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).map_err(io::Error::other)?;
        let config = Arc::new(russh::server::Config {
            keys: vec![key],
            inactivity_timeout: None,
            auth_rejection_time: Duration::ZERO,
            ..Default::default()
        });
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, port)).await?;
        let addr = listener.local_addr()?;

        let (board_output, shell_input) = mpsc::unbounded_channel::<Bytes>();
        let shared = Arc::new(Shared {
            accept_password,
            shell_input: Mutex::new(Some(shell_input)),
            pty_request: Mutex::new(None),
            pty_notify: Notify::new(),
            window_change: Mutex::new(None),
            window_changes: Mutex::new(Vec::new()),
            window_change_notify: Notify::new(),
            received: Mutex::new(Vec::new()),
            received_notify: Notify::new(),
            shell_open: Mutex::new(false),
            shell_notify: Notify::new(),
            shell: Mutex::new(None),
            disconnected: Mutex::new(false),
            disconnect_notify: Notify::new(),
        });

        // 接受连接的那个 Future 借着服务器和监听套接字，所以两者都得搬进任务里；
        // 关停用的句柄再从任务里递出来。
        let (shutdown_tx, shutdown_rx) = oneshot::channel();
        let server_shared = Arc::clone(&shared);
        let accept_loop = tokio::spawn(async move {
            let mut server = TestServer {
                shared: server_shared,
            };
            let running = server.run_on_socket(config, &listener);
            let _ = shutdown_tx.send(running.handle());
            let _ = running.await;
        });
        let shutdown = shutdown_rx
            .await
            .map_err(|_| io::Error::other("SSH 测试服务器没起来"))?;

        Ok(SshTestServer {
            addr,
            board_output,
            shared,
            accept_loop,
            shutdown,
        })
    }

    /// 服务器的地址。
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    /// 客户端现在的窗口大小：最近一次 window-change，没有就是初始申请的
    /// 伪终端尺寸，还没申请过就按 80×24。给假板子的全屏程序（top 这类）用。
    pub fn window_size(&self) -> (u32, u32) {
        let changes = self.shared.window_changes.lock().unwrap();
        if let Some(change) = changes.last() {
            return (change.cols, change.rows);
        }
        drop(changes);
        let pty = self.shared.pty_request.lock().unwrap();
        match pty.as_ref() {
            Some(request) => (request.cols, request.rows),
            None => (80, 24),
        }
    }

    /// 连到这台假板子的参数。用户名 `root`，密码 `secret`。
    pub fn spec(&self) -> Spec {
        Spec::Ssh(SshSpec {
            host: self.addr.ip().to_string(),
            port: self.addr.port(),
            user: "root".into(),
            password: "secret".into(),
        })
    }

    /// 让板子从 shell 吐出这些字节。
    pub fn write(&self, data: impl AsRef<[u8]>) {
        self.writer().write(data);
    }

    /// 板子那一头的写入端，能克隆，交给别的任务在别的时刻写。
    pub fn writer(&self) -> BoardWriter {
        BoardWriter {
            board_output: self.board_output.clone(),
        }
    }

    /// 等客户端开 shell，不限时。给假板子那样的手工例子用。
    pub async fn wait_for_shell_any(&self) -> io::Result<()> {
        tokio::time::timeout(Duration::from_secs(3600), async {
            loop {
                if *self.shared.shell_open.lock().unwrap() {
                    return;
                }
                self.shared.shell_notify.notified().await;
            }
        })
        .await
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "等客户端等了一个小时还没来"))
    }

    /// 客户端敲到板子上的字节，攒够 `len` 个才返回。
    pub async fn received(&self, len: usize) -> Vec<u8> {
        let wait = async {
            loop {
                let notified = self.shared.received_notify.notified();
                {
                    let received = self.shared.received.lock().unwrap();
                    if received.len() >= len {
                        return received[..len].to_vec();
                    }
                }
                notified.await;
            }
        };
        tokio::time::timeout(WAIT, wait)
            .await
            .expect("板子那一头没等到这么多字节")
    }

    /// 等客户端把 shell 开起来，也就是连接这一头完全就绪了。
    pub async fn wait_for_shell(&self) {
        let wait = async {
            loop {
                let notified = self.shared.shell_notify.notified();
                if *self.shared.shell_open.lock().unwrap() {
                    return;
                }
                notified.await;
            }
        };
        tokio::time::timeout(WAIT, wait)
            .await
            .expect("客户端没有开 shell");
    }

    /// 等客户端把连接收掉：它关了通道，或者整个会话断了。
    pub async fn wait_for_disconnect(&self) {
        let wait = async {
            loop {
                let notified = self.shared.disconnect_notify.notified();
                if *self.shared.disconnected.lock().unwrap() {
                    return;
                }
                notified.await;
            }
        };
        tokio::time::timeout(WAIT, wait)
            .await
            .expect("客户端没有断开连接");
    }

    /// 客户端申请到的伪终端尺寸。
    pub async fn pty_request(&self) -> PtyRequest {
        let wait = async {
            loop {
                let notified = self.shared.pty_notify.notified();
                if let Some(request) = self.shared.pty_request.lock().unwrap().clone() {
                    return request;
                }
                notified.await;
            }
        };
        tokio::time::timeout(WAIT, wait)
            .await
            .expect("客户端没有申请伪终端")
    }

    /// 客户端发来的窗口尺寸变化，按到达顺序攒够 `len` 条才返回。
    pub async fn window_changes(&self, len: usize) -> Vec<WindowChange> {
        let wait = async {
            loop {
                let notified = self.shared.window_change_notify.notified();
                {
                    let changes = self.shared.window_changes.lock().unwrap();
                    if changes.len() >= len {
                        return changes[..len].to_vec();
                    }
                }
                notified.await;
            }
        };
        tokio::time::timeout(WAIT, wait)
            .await
            .expect("没等到这么多条窗口尺寸变化")
    }

    /// 客户端第一次发来的窗口尺寸变化。
    pub async fn window_change(&self) -> WindowChange {
        let wait = async {
            loop {
                let notified = self.shared.window_change_notify.notified();
                if let Some(change) = self.shared.window_change.lock().unwrap().clone() {
                    return change;
                }
                notified.await;
            }
        };
        tokio::time::timeout(WAIT, wait)
            .await
            .expect("客户端没有变窗口尺寸")
    }

    /// 让板子把 shell 正常关掉（发 EOF）。旧版语义里远端正常关闭就是 recv 返回空。
    pub async fn close_shell(&self) {
        let wait = async {
            loop {
                let notified = self.shared.shell_notify.notified();
                if let Some(shell) = self.shared.shell.lock().unwrap().clone() {
                    return shell;
                }
                notified.await;
            }
        };
        let (handle, channel) = tokio::time::timeout(WAIT, wait)
            .await
            .expect("客户端没有开 shell");
        let _ = handle.eof(channel).await;
    }
}

impl Drop for SshTestServer {
    fn drop(&mut self) {
        self.shutdown.shutdown("测试结束".into());
        self.accept_loop.abort();
    }
}

/// 让板子从 shell 吐字节的把手，从 [`SshTestServer::writer`] 来。
#[derive(Debug, Clone)]
pub struct BoardWriter {
    board_output: mpsc::UnboundedSender<Bytes>,
}

impl BoardWriter {
    pub fn write(&self, data: impl AsRef<[u8]>) {
        // 没人收就是客户端已经断了，测试自会失败。
        let _ = self
            .board_output
            .send(Bytes::copy_from_slice(data.as_ref()));
    }
}

#[derive(Clone)]
struct TestServer {
    shared: Arc<Shared>,
}

impl russh::server::Server for TestServer {
    type Handler = Self;

    fn new_client(&mut self, _peer_addr: Option<SocketAddr>) -> Self {
        self.clone()
    }
}

impl russh::server::Handler for TestServer {
    type Error = russh::Error;

    async fn auth_none(&mut self, _user: &str) -> Result<Auth, Self::Error> {
        Ok(Auth::Accept)
    }

    async fn auth_password(&mut self, _user: &str, _password: &str) -> Result<Auth, Self::Error> {
        Ok(if self.shared.accept_password {
            Auth::Accept
        } else {
            Auth::reject()
        })
    }

    async fn channel_open_session(
        &mut self,
        _channel: Channel<Msg>,
        reply: ChannelOpenHandle,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        // 不调用 accept 的话，这个句柄一丢通道就被拒了。
        reply.accept().await;
        Ok(())
    }

    async fn pty_request(
        &mut self,
        _channel: ChannelId,
        term: &str,
        col_width: u32,
        row_height: u32,
        _pix_width: u32,
        _pix_height: u32,
        _modes: &[(Pty, u32)],
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        *self.shared.pty_request.lock().unwrap() = Some(PtyRequest {
            term: term.to_owned(),
            cols: col_width,
            rows: row_height,
        });
        self.shared.pty_notify.notify_one();
        Ok(())
    }

    async fn window_change_request(
        &mut self,
        _channel: ChannelId,
        col_width: u32,
        row_height: u32,
        _pix_width: u32,
        _pix_height: u32,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        let change = WindowChange {
            cols: col_width,
            rows: row_height,
        };
        *self.shared.window_change.lock().unwrap() = Some(change.clone());
        self.shared.window_changes.lock().unwrap().push(change);
        self.shared.window_change_notify.notify_one();
        Ok(())
    }

    async fn shell_request(
        &mut self,
        channel: ChannelId,
        session: &mut Session,
    ) -> Result<(), Self::Error> {
        // 留一份句柄：close_shell 要用它把这头正常挂断。
        let handle = session.handle();
        *self.shared.shell.lock().unwrap() = Some((handle.clone(), channel));
        self.shared.shell_notify.notify_one();
        session.channel_success(channel)?;

        let Some(mut input) = self.shared.shell_input.lock().unwrap().take() else {
            return Ok(());
        };
        tokio::spawn(async move {
            while let Some(data) = input.recv().await {
                // 发不出去就是客户端已经断了。
                if handle.data(channel, data).await.is_err() {
                    break;
                }
            }
        });
        *self.shared.shell_open.lock().unwrap() = true;
        self.shared.shell_notify.notify_one();
        Ok(())
    }

    async fn channel_close(
        &mut self,
        _channel: ChannelId,
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        *self.shared.disconnected.lock().unwrap() = true;
        self.shared.disconnect_notify.notify_one();
        Ok(())
    }

    async fn data(
        &mut self,
        _channel: ChannelId,
        data: &[u8],
        _session: &mut Session,
    ) -> Result<(), Self::Error> {
        self.shared.received.lock().unwrap().extend_from_slice(data);
        self.shared.received_notify.notify_one();
        Ok(())
    }
}
