//! 一对伪终端：从端当串口设备，主端当板子那一头。
//!
//! 串口连接按路径打开从端并把线路设成原始模式，之后两个方向上的字节都原样通过，
//! 不回显、不换行转换、不等整行。

use std::io;
use std::os::unix::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::time::Duration;

use rustix::fd::OwnedFd;
use rustix::fs::{Mode, OFlags, fcntl_setfl, open};
use rustix::pty::{OpenptFlags, grantpt, openpt, ptsname, unlockpt};
use tokio::io::Interest;
use tokio::io::unix::AsyncFd;

pub struct PtyPair {
    master: AsyncFd<std::fs::File>,
    /// 从端的描述符要一直开着：Linux 上从端没人打开时，读主端会报 EIO。
    slave: OwnedFd,
    slave_path: PathBuf,
}

impl PtyPair {
    pub fn open() -> io::Result<Self> {
        let master = openpt(OpenptFlags::RDWR | OpenptFlags::NOCTTY | OpenptFlags::CLOEXEC)?;
        grantpt(&master)?;
        unlockpt(&master)?;
        fcntl_setfl(&master, OFlags::NONBLOCK)?;

        let name = ptsname(&master, Vec::new())?;
        let slave_path = PathBuf::from(std::ffi::OsStr::from_bytes(name.to_bytes()));
        let slave = open(
            &slave_path,
            OFlags::RDWR | OFlags::NOCTTY | OFlags::CLOEXEC,
            Mode::empty(),
        )?;

        // SAFETY: 描述符有效且打开着，之后一直归这个 AsyncFd 所有，File 不会换掉它指向的东西。
        let master = unsafe { AsyncFd::register(std::fs::File::from(master))? };

        Ok(PtyPair {
            master,
            slave,
            slave_path,
        })
    }

    /// 从端的设备路径，交给串口连接去打开。
    pub fn slave_path(&self) -> &Path {
        &self.slave_path
    }

    /// 等串口连接把从端设成原始模式，也就是说它已经打开并配好了线路。
    pub async fn wait_until_raw(&self, timeout: Duration) -> io::Result<()> {
        tokio::time::timeout(timeout, async {
            while !is_raw(&self.slave)? {
                tokio::time::sleep(Duration::from_millis(2)).await;
            }
            Ok(())
        })
        .await
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "串口连接没有打开从端"))?
    }

    /// 板子那一头收到的东西：读满 `len` 字节为止。`timeout` 内凑不满就报错。
    pub async fn read(&self, len: usize, timeout: Duration) -> io::Result<Vec<u8>> {
        tokio::time::timeout(timeout, self.read_exact(len))
            .await
            .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "板子那一头没收到这么多字节"))?
    }

    async fn read_exact(&self, len: usize) -> io::Result<Vec<u8>> {
        use std::io::Read;

        let mut out = Vec::with_capacity(len);
        let mut chunk = [0u8; 4096];
        while out.len() < len {
            let mut ready = self.master.ready(Interest::READABLE).await?;
            let want = (len - out.len()).min(chunk.len());
            match ready.get_inner().read(&mut chunk[..want]) {
                Ok(0) => return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "对端已关闭")),
                Ok(n) => out.extend_from_slice(&chunk[..n]),
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => {}
                Err(e) => return Err(e),
            }
            ready.clear_ready();
        }
        Ok(out)
    }

    /// 板子那一头发出去的东西。
    pub fn write(&self, data: &[u8]) -> io::Result<()> {
        use std::io::Write;
        self.master.get_ref().write_all(data)
    }
}

/// 从端是不是原始模式：不按行缓冲、不回显、不解释控制字符。
fn is_raw(fd: &OwnedFd) -> io::Result<bool> {
    use rustix::termios::LocalModes;

    let termios = rustix::termios::tcgetattr(fd)?;
    let cooked = LocalModes::ICANON | LocalModes::ECHO | LocalModes::ISIG;
    Ok(termios.local_modes.intersection(cooked).is_empty())
}
