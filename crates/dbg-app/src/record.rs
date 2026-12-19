//! 记录文件：核心按选中的路径实时追加，句柄随停止记录或关页关掉。
//!
//! 两种类型沿用旧版 `_write_log`：数据文件只写原始数据，日志文件写带前缀的整行。
//! 每次写都冲一下，进程突然退出时已经落盘的内容是完整的（旧版也是每条 flush）。
//!
//! 按大小拆分（2026-12-19 用户口径，终端页实时保存的下拉档）：起记录用的是
//! 界面挑的路径（照旧追加），写满限额就换下一个——在扩展名前插 `-001` 起的
//! 编号，编号取不存在的最小那个，换出来的文件是新建的（不追加），限额按
//! 本文件已写字节数算，超在每次写之后查（粒度是一次写入，不卡半行）。

use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// 一个打开着的记录文件。
pub(crate) struct RecordFile {
    file: File,
    /// 按大小拆分：原始路径与限额。None = 不拆分（界面挑的那个路径一路写到底）。
    split: Option<Split>,
    /// 当前文件已写的字节数（拆分用的账；不拆分也记着，反正一次加法）。
    written: u64,
}

/// 拆分的原始路径与单文件限额。
struct Split {
    base: String,
    limit: u64,
}

impl RecordFile {
    /// 以追加方式打开（旧版 `open(path, "a")`）。文件不存在就新建；带拆分档
    /// 用 [`RecordFile::open_split`]。
    pub fn open_split(path: &str, limit: Option<u64>) -> Result<Self, String> {
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(Path::new(path))
            .map_err(|error| format!("打开记录文件失败:{error}"))?;
        Ok(RecordFile {
            file,
            split: limit.map(|limit| Split {
                base: path.to_owned(),
                limit,
            }),
            written: 0,
        })
    }

    /// 换下一个文件：编号取不存在的最小 `-NNN`（新建，不追加）。原始路径的
    /// 扩展名前插编号——没有扩展名就缀在名字后面。
    fn rotate(&mut self) -> io::Result<()> {
        let split = match &self.split {
            Some(split) => split,
            None => return Ok(()),
        };
        let mut next: Option<PathBuf> = None;
        for index in 1..10_000u32 {
            let candidate = split_path(&split.base, index);
            if !candidate.exists() {
                next = Some(candidate);
                break;
            }
        }
        let path = next.ok_or_else(|| io::Error::other("拆分编号用完了（9999 个文件）"))?;
        self.file = OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&path)
            .map_err(|error| {
                io::Error::new(
                    error.kind(),
                    format!("开下一个拆分文件失败（{path:?}）: {error}"),
                )
            })?;
        self.written = 0;
        Ok(())
    }

    /// 写一行（数据文件的帧、日志文件的带前缀行）。行尾换行由这里补——并进
    /// 同一次写入，拆分换文件不会把换行甩进下一个文件。
    pub fn write_line(&mut self, text: &str) -> io::Result<()> {
        let mut line = String::with_capacity(text.len() + 1);
        line.push_str(text);
        line.push('\n');
        self.write_bytes(line.as_bytes())
    }

    /// 写一段文本，不补换行（终端页记录：清洗器吐出什么就写什么）。
    pub fn write_text(&mut self, text: &str) -> io::Result<()> {
        self.write_bytes(text.as_bytes())
    }

    /// 写字节、冲盘、记账、查限额——限额超了就换下一个文件（本次内容落在
    /// 换出去之前的那个文件里，粒度是一次写入）。
    fn write_bytes(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.file.write_all(bytes)?;
        self.file.flush()?;
        self.written += bytes.len() as u64;
        let over = match &self.split {
            Some(split) => self.written >= split.limit,
            None => false,
        };
        if over {
            self.rotate()?;
        }
        Ok(())
    }

    /// 写一行并冲盘；写不进去就停记录——整个记录就地丢掉（self 被吃掉），
    /// 句柄随之关闭，只警告这一次，别反复报。收发页与终端页原先各抄一份
    /// 这半边，收在文件自己这里。
    pub(crate) fn write_line_or_stop(mut self, text: &str) -> Option<RecordFile> {
        match self.write_line(text) {
            Ok(()) => Some(self),
            Err(error) => {
                tracing::warn!(%error, "记录文件写不进去，停止记录");
                None
            }
        }
    }

    /// 写一段文本，不补换行；同样写不进去就停记录。
    pub(crate) fn write_text_or_stop(mut self, text: &str) -> Option<RecordFile> {
        match self.write_text(text) {
            Ok(()) => Some(self),
            Err(error) => {
                tracing::warn!(%error, "记录文件写不进去，停止记录");
                None
            }
        }
    }
}

/// 原始路径的扩展名前插 `-NNN`：`a.log` → `a-001.log`；没有扩展名的 `a` →
/// `a-001`；多点名字只认最后一个扩展名（`a.b.log` → `a.b-001.log`）。
fn split_path(base: &str, index: u32) -> PathBuf {
    let path = Path::new(base);
    let stem = path
        .file_stem()
        .and_then(|stem| stem.to_str())
        .unwrap_or_default();
    let file = match path.extension().and_then(|ext| ext.to_str()) {
        Some(ext) => format!("{stem}-{index:03}.{ext}"),
        None => format!("{stem}-{index:03}"),
    };
    path.with_file_name(file)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 一块测试自己的临时目录：进程号隔开并发的测试，跑完各自收掉。
    fn temp_dir(tag: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("dbg-record-test-{}-{tag}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn split_path_inserts_the_index_before_the_extension() {
        #[cfg(windows)]
        let f = |s: &str| s.replace('/', "\\");
        #[cfg(not(windows))]
        let f = |s: &str| s.to_owned();
        assert_eq!(
            split_path("/tmp/a.log", 1),
            PathBuf::from(f("/tmp/a-001.log"))
        );
        assert_eq!(
            split_path("/tmp/a.log", 12),
            PathBuf::from(f("/tmp/a-012.log"))
        );
        assert_eq!(split_path("/tmp/a", 2), PathBuf::from(f("/tmp/a-002")));
        assert_eq!(
            split_path("/tmp/a.b.log", 3),
            PathBuf::from(f("/tmp/a.b-003.log"))
        );
    }

    #[test]
    fn without_a_limit_the_picked_path_is_written_all_the_way() {
        let dir = temp_dir("no-limit");
        let path = dir.join("plain.log");
        let mut file = RecordFile::open_split(path.to_str().unwrap(), None).unwrap();
        file.write_text("第一段").unwrap();
        file.write_text("第二段").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "第一段第二段");
        // 没拆分就不换文件：旁边一个 -001 都不该有。
        assert!(!dir.join("plain-001.log").exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn hitting_the_limit_rotates_to_the_next_free_numbered_file() {
        let dir = temp_dir("rotate");
        let path = dir.join("term.txt");
        let mut file = RecordFile::open_split(path.to_str().unwrap(), Some(8)).unwrap();

        // 6 字节：没到 8，留在原文件。
        file.write_text("123456").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "123456");

        // 这一笔写满（累计 12 ≥ 8）：内容留在原文件；换文件就在这一拍完成
        // ——新文件立刻建出来（空着），下一笔从它起步。
        file.write_text("7890").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "1234567890");
        assert_eq!(
            std::fs::read_to_string(dir.join("term-001.txt")).unwrap(),
            ""
        );

        file.write_text("AB").unwrap();
        let rotated = dir.join("term-001.txt");
        assert_eq!(std::fs::read_to_string(&rotated).unwrap(), "AB");

        // 再写满再换：编号接着走，已存在的编号不撞（003 是手工造的占位）。
        std::fs::write(dir.join("term-002.txt"), "占位").unwrap();
        file.write_text("0123456789").unwrap();
        file.write_text("XY").unwrap();
        let skipped = dir.join("term-003.txt");
        assert_eq!(std::fs::read_to_string(&skipped).unwrap(), "XY");

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn rotate_writes_are_independent_of_the_write_limit_granularity() {
        let dir = temp_dir("line-grain");
        let path = dir.join("frames.log");
        let mut file = RecordFile::open_split(path.to_str().unwrap(), Some(4)).unwrap();
        // write_line 连字节带换行一次记账（6 字节 ≥ 4）：跨限的整行留在原文件，
        // 换行不甩进下一个文件；换文件在这一拍完成，新文件空着。
        file.write_line("ab").unwrap();
        file.write_line("cd").unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "ab\ncd\n");
        assert_eq!(
            std::fs::read_to_string(dir.join("frames-001.log")).unwrap(),
            ""
        );
        // 下一行从新文件起步。
        file.write_line("ef").unwrap();
        assert_eq!(
            std::fs::read_to_string(dir.join("frames-001.log")).unwrap(),
            "ef\n"
        );
        std::fs::remove_dir_all(&dir).ok();
    }
}
