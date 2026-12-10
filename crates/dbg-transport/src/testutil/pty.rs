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
    slave: Option<OwnedFd>,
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
            slave: Some(slave),
            slave_path,
        })
    }

    /// 放掉夹具自己开着的那份从端，好让别人看出串口设备还有没有连接握着。
    /// 之后别再读写主端，读会报 EIO。
    pub fn release_slave(&mut self) {
        self.slave.take();
    }

    /// 板子那一头是不是已经挂断：从端一份都没打开时，Linux 上读主端报 EIO。
    /// 调用前先 [`release_slave`]，否则夹具自己那份从端会把它挡住。
    pub fn is_hung_up(&self) -> io::Result<bool> {
        use std::io::Read;

        let mut sink = [0u8; 256];
        loop {
            match self.master.get_ref().read(&mut sink) {
                Ok(_) => {} // 积压的字节倒掉，接着看。
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => return Ok(false),
                Err(e) => {
                    return Ok(e.kind() == io::ErrorKind::BrokenPipe || e.raw_os_error() == Some(5));
                }
            }
        }
    }

    /// 从端的设备路径，交给串口连接去打开。
    pub fn slave_path(&self) -> &Path {
        &self.slave_path
    }

    /// 等串口连接把从端设成原始模式，也就是说它已经打开并配好了线路。
    pub async fn wait_until_raw(&self, timeout: Duration) -> io::Result<()> {
        tokio::time::timeout(timeout, async {
            while !is_raw(self.slave.as_ref().expect("从端还开着"))? {
                tokio::time::sleep(Duration::from_millis(2)).await;
            }
            Ok(())
        })
        .await
        .map_err(|_| io::Error::new(io::ErrorKind::TimedOut, "串口连接没有打开从端"))?
    }

    /// 起一个「串口连接」替身：把从端设成原始模式，再把从端读到的字节原样写回
    /// 从端——master→从端→从端→master 构成完整环路，夹具的纯夹具测试不用真起
    /// 核心。等价于串口连接打开+回显的那一侧，返回回环任务，用完可以 abort。
    pub async fn start_loopback(&self) -> io::Result<tokio::task::JoinHandle<io::Result<()>>> {
        use rustix::termios::{InputModes, LocalModes, OptionalActions, OutputModes};

        let slave = self.slave.as_ref().expect("从端还开着");
        let mut tio = rustix::termios::tcgetattr(slave)?;
        tio.local_modes &=
            !(LocalModes::ICANON | LocalModes::ECHO | LocalModes::ISIG | LocalModes::IEXTEN);
        tio.input_modes &=
            !(InputModes::ICRNL | InputModes::INLCR | InputModes::IGNCR | InputModes::IXON);
        tio.output_modes &= !OutputModes::OPOST;
        rustix::termios::tcsetattr(slave, OptionalActions::Now, &tio)?;

        // 从端这个 OwnedFd 归夹具所有，回环任务借用它不安全——复制一份描述符。
        let dup = slave.try_clone()?;
        Ok(tokio::spawn(async move { loopback(dup).await }))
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
        loop {
            let want = (len - out.len()).min(chunk.len());
            // 先裸读：缓冲里已有字节就不经过就绪机制。满载下「写入先于读取」
            // 是常态，读到一半清就绪 + 重新登记会把缓冲里还没取走的字节事件丢掉
            // ——就绪永久丢失，读方干等到超时（票 pty-test-load-flakiness/01 的
            // 根因）。裸读只有出 WouldBlock 才说明缓冲真空了，这时清就绪、等下一
            // 次可读都不会丢数据；不清则就绪缓存永远立着，ready() 立即返回，
            // 单线程 runtime 上是热自旋，连 timer 都轮不到。
            match self.master.get_ref().read(&mut chunk[..want]) {
                Ok(0) => return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "对端已关闭")),
                Ok(n) => {
                    out.extend_from_slice(&chunk[..n]);
                    if out.len() >= len {
                        return Ok(out);
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                    self.master.ready(Interest::READABLE).await?.clear_ready();
                }
                Err(e) => return Err(e),
            }
        }
    }

    /// 板子那一头发出去的东西。
    pub fn write(&self, data: &[u8]) -> io::Result<()> {
        use std::io::Write;
        self.master.get_ref().write_all(data)
    }
}

/// 回环任务：从端读到的字节原样写回从端。读端挂断（EIO，夹具的从端副本全没了
/// 之类）就退出。读侧与 [`PtyPair::read`] 同一结构：裸读优先，真空了才等就绪。
async fn loopback(dup: OwnedFd) -> io::Result<()> {
    use std::io::Read;

    fcntl_setfl(&dup, OFlags::NONBLOCK)?;
    let reader = unsafe {
        // SAFETY: dup 这份描述符归回环任务独有，File 不会换掉它指向的东西。
        AsyncFd::register(std::fs::File::from(dup))?
    };
    let mut chunk = [0u8; 4096];
    loop {
        match reader.get_ref().read(&mut chunk) {
            Ok(0) => return Ok(()),
            Ok(n) => write_slave(&reader, &chunk[..n]).await?,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                reader.ready(Interest::READABLE).await?.clear_ready();
            }
            Err(e) => return Err(e),
        }
    }
}

/// 向从端写满一段字节（非阻塞 fd，写不动就等可写）。
async fn write_slave(reader: &AsyncFd<std::fs::File>, data: &[u8]) -> io::Result<()> {
    use std::io::Write;

    let mut done = 0;
    while done < data.len() {
        match reader.get_ref().write(&data[done..]) {
            Ok(n) => done += n,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                reader.ready(Interest::WRITABLE).await?.clear_ready();
            }
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

/// 从端是不是原始模式：不按行缓冲、不回显、不解释控制字符。
fn is_raw(fd: &OwnedFd) -> io::Result<bool> {
    use rustix::termios::LocalModes;

    let termios = rustix::termios::tcgetattr(fd)?;
    let cooked = LocalModes::ICANON | LocalModes::ECHO | LocalModes::ISIG;
    Ok(termios.local_modes.intersection(cooked).is_empty())
}
