//! 字节流的分接：页面收到的字节攒在这里，每个读者一份游标，只拿到上次读完之后新到的。
//! 上限和裁掉的数量沿用旧版 `ipc.py`。

/// 缓冲最多留这么多字节。
const CAP: usize = 2 * 1024 * 1024;
/// 超过上限时一次扔掉最旧的这么多。
const TRIM: usize = 512 * 1024;

/// 核心替一个页面保留的字节流：这个页面收到的全部字节，按到达顺序排成一串，
/// 留最近的一段。外壳从流帧的偏移里发现缺口，就从这里按偏移补字节。
///
/// 和 [`ByteTap`] 的区别：ByteTap 是一个读者的游标，游标之前的数据读不到；
/// 字节流是页面自己的，谁都能按偏移读，超过 [`CAP`] 才裁。
#[derive(Debug, Default)]
pub struct StreamLog {
    buf: Vec<u8>,
    /// `buf[0]` 在字节流里的位置。裁掉旧字节时它跟着往前走。
    base: u64,
    /// 字节流到目前一共收了多少字节，也是下一段的起点偏移。
    len: u64,
}

impl StreamLog {
    pub fn new() -> Self {
        Self::default()
    }

    /// 页面新到了字节：记下位置，攒进来，超限就裁掉最旧的一段。
    /// 返回这一段的起始偏移。
    pub fn feed(&mut self, data: &[u8]) -> u64 {
        let offset = self.len;
        self.len += data.len() as u64;
        self.buf.extend_from_slice(data);
        if self.buf.len() > CAP {
            self.buf.drain(..TRIM);
            self.base += TRIM as u64;
        }
        offset
    }

    /// 还留着的最早一个字节的偏移。更早的字节裁掉了，读不到。
    pub fn start(&self) -> u64 {
        self.base
    }

    /// 字节流的长度：下一段的起点偏移。
    pub fn stream_len(&self) -> u64 {
        self.len
    }

    /// 从 `offset` 起读最多 `max_bytes` 个字节。`offset` 早于留着的开头就夹到开头，
    /// 晚于结尾就是空的。返回实际开读的位置和那一段字节。
    pub fn read_at(&self, offset: u64, max_bytes: usize) -> (u64, &[u8]) {
        let offset = offset.clamp(self.base, self.len);
        let start = (offset - self.base) as usize;
        let end = start.saturating_add(max_bytes).min(self.buf.len());
        (offset, &self.buf[start..end])
    }
}

/// 一页字节流的缓冲，带一份游标。游标是字节流里的绝对位置。
#[derive(Debug, Default)]
pub struct ByteTap {
    buf: Vec<u8>,
    /// `buf[0]` 在字节流里的位置。
    base: u64,
    cursor: u64,
}

impl ByteTap {
    pub fn new() -> Self {
        Self::default()
    }

    /// 页面新到了字节。
    pub fn feed(&mut self, data: &[u8]) {
        self.buf.extend_from_slice(data);
        if self.buf.len() > CAP {
            self.buf.drain(..TRIM);
            self.base += TRIM as u64;
            // 读者没读到的字节没了，游标不能落在缓冲前面。
            self.cursor = self.cursor.max(self.base);
        }
    }

    /// 还有多少字节没读过。
    pub fn pending(&self) -> usize {
        (self.buf.len() as u64 - (self.cursor - self.base)) as usize
    }

    /// 缓冲里现在留着多少字节，读过的也算。
    pub fn buffered(&self) -> usize {
        self.buf.len()
    }

    /// 取走最多 `max_bytes` 个没读过的字节，游标跟着走。
    pub fn take(&mut self, max_bytes: usize) -> &[u8] {
        let start = (self.cursor - self.base) as usize;
        let end = start.saturating_add(max_bytes).min(self.buf.len());
        self.cursor = self.base + end as u64;
        &self.buf[start..end]
    }

    /// 看一眼没读过的字节，游标不动。
    pub fn peek(&self, max_bytes: usize) -> &[u8] {
        let start = (self.cursor - self.base) as usize;
        let end = start.saturating_add(max_bytes).min(self.buf.len());
        &self.buf[start..end]
    }

    /// 读者以后只要新到的：现在攒着的都不要了。
    pub fn skip_all(&mut self) {
        self.cursor = self.base + self.buf.len() as u64;
    }
}
