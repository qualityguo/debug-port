//! 本地接口上跑的二进制帧：页面的字节流、外壳写回的输入、清屏通知。
//!
//! 一条 WebSocket 二进制消息就是一帧，多字节整数一律小端。
//!
//! | 帧 | 字节 0 | 之后 |
//! |---|---|---|
//! | 流（核心 → 外壳） | `0x01` | 页号 u32，流偏移 u64，稳定 key u32，然后是数据 |
//! | 写入（外壳 → 核心） | `0x02` | 页号 u32，然后是数据 |
//! | 清屏（核心 → 外壳） | `0x03` | 页号 u32 |

use bytes::{BufMut, Bytes, BytesMut};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

/// 页号：核心给每个页面分配的编号，一个实例内不重复。
/// 二进制帧里按 u32 手工编解码；JSON（推送事件）里就是一个数。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize, TS)]
#[serde(transparent)]
#[ts(export)]
pub struct PageId(pub u32);

/// 本地接口上的一条二进制帧。
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Frame {
    /// 核心 → 外壳：页面的字节流从 `offset` 起，新到了 `data`。
    ///
    /// `key` 是发出这条流的页面会话的稳定 key（页面信息里的那份）。页号按
    /// 位置编，换位前后同一页号上可能换了会话；外壳的连接层拿 key 分认——
    /// key 相符的是同一条会话的帧（含换位前在途、页号还编着旧位置的），
    /// key 不符的是换位窗口里新占坑会话的帧，不进终端也不碰偏移记账。
    Stream {
        page: PageId,
        offset: u64,
        key: u32,
        data: Bytes,
    },
    /// 外壳 → 核心：把 `data` 写进页面的连接。
    Write { page: PageId, data: Bytes },
    /// 核心 → 外壳：终端页的核心屏幕清空了（清屏接口或换目标重开），
    /// 界面照着清自己的显示。字节流不动，这只是屏幕状态的通知。
    Clear { page: PageId },
}

const STREAM: u8 = 0x01;
const WRITE: u8 = 0x02;
const CLEAR: u8 = 0x03;

/// 一帧解不开的原因。
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum FrameError {
    /// 连帧头都不够长。
    #[error("帧太短：只有 {got} 字节")]
    TooShort { got: usize },
    #[error("未知的帧类型 0x{0:02x}")]
    UnknownKind(u8),
}

impl Frame {
    pub fn encode(&self) -> Bytes {
        match self {
            Frame::Stream {
                page,
                offset,
                key,
                data,
            } => {
                let mut buf = BytesMut::with_capacity(17 + data.len());
                buf.put_u8(STREAM);
                buf.put_u32_le(page.0);
                buf.put_u64_le(*offset);
                buf.put_u32_le(*key);
                buf.put_slice(data);
                buf.freeze()
            }
            Frame::Write { page, data } => {
                let mut buf = BytesMut::with_capacity(5 + data.len());
                buf.put_u8(WRITE);
                buf.put_u32_le(page.0);
                buf.put_slice(data);
                buf.freeze()
            }
            Frame::Clear { page } => {
                let mut buf = BytesMut::with_capacity(5);
                buf.put_u8(CLEAR);
                buf.put_u32_le(page.0);
                buf.freeze()
            }
        }
    }

    /// 负载不拷贝，直接切出原字节里的一段。
    pub fn decode(bytes: Bytes) -> Result<Frame, FrameError> {
        let (kind, body) = match bytes.split_first() {
            Some(split) => split,
            None => return Err(FrameError::TooShort { got: 0 }),
        };
        let got = bytes.len();
        match *kind {
            STREAM if body.len() >= 16 => {
                let page = PageId(le_u32(&body[..4]));
                let offset = le_u64(&body[4..12]);
                let key = le_u32(&body[12..16]);
                Ok(Frame::Stream {
                    page,
                    offset,
                    key,
                    data: bytes.slice(17..),
                })
            }
            WRITE if body.len() >= 4 => Ok(Frame::Write {
                page: PageId(le_u32(&body[..4])),
                data: bytes.slice(5..),
            }),
            CLEAR if body.len() >= 4 => Ok(Frame::Clear {
                page: PageId(le_u32(&body[..4])),
            }),
            STREAM | WRITE | CLEAR => Err(FrameError::TooShort { got }),
            other => Err(FrameError::UnknownKind(other)),
        }
    }
}

fn le_u32(bytes: &[u8]) -> u32 {
    u32::from_le_bytes(bytes.try_into().expect("长度已检查过"))
}

fn le_u64(bytes: &[u8]) -> u64 {
    u64::from_le_bytes(bytes.try_into().expect("长度已检查过"))
}
