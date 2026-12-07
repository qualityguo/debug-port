//! 记录文件：核心按选中的路径实时追加，句柄随停止记录或关页关掉。
//!
//! 两种类型沿用旧版 `_write_log`：数据文件只写原始数据，日志文件写带前缀的整行。
//! 每次写都冲一下，进程突然退出时已经落盘的内容是完整的（旧版也是每条 flush）。

use std::fs::{File, OpenOptions};
use std::io::{self, Write};
use std::path::Path;

/// 一个打开着的记录文件。
pub(crate) struct RecordFile {
    file: File,
}

impl RecordFile {
    /// 以追加方式打开（旧版 `open(path, "a")`）。文件不存在就新建。
    pub fn open(path: &str) -> Result<Self, String> {
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(Path::new(path))
            .map_err(|error| format!("打开记录文件失败:{error}"))?;
        Ok(RecordFile { file })
    }

    /// 写一行（数据文件的帧、日志文件的带前缀行）。行尾换行由这里补。
    pub fn write_line(&mut self, text: &str) -> io::Result<()> {
        self.file.write_all(text.as_bytes())?;
        self.file.write_all(b"\n")?;
        self.file.flush()
    }

    /// 写一段文本，不补换行（终端页记录：清洗器吐出什么就写什么）。
    pub fn write_text(&mut self, text: &str) -> io::Result<()> {
        self.file.write_all(text.as_bytes())?;
        self.file.flush()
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
