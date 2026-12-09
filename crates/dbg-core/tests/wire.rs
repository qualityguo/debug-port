//! 本地接口帧格式的金标准向量。前端按同一组向量测它那份解码器，两边对同一段字节的理解必须一致。

use bytes::Bytes;
use dbg_core::wire::{Frame, FrameError, PageId};

const PAGE: PageId = PageId(0x0102_0304);
const OFFSET: u64 = 0x0102_0304_0506_0708;
/// 发出这条流的会话的稳定 key。
const KEY: u32 = 0x1122_3344;

/// 流帧：页号 0x01020304，偏移 0x0102030405060708，稳定 key 0x11223344，负载 "AB"。
/// 多字节整数小端。
const STREAM: [u8; 19] = [
    0x01, //
    0x04, 0x03, 0x02, 0x01, //
    0x08, 0x07, 0x06, 0x05, 0x04, 0x03, 0x02, 0x01, //
    0x44, 0x33, 0x22, 0x11, //
    b'A', b'B',
];

#[test]
fn stream_frame_encodes_to_the_documented_bytes() {
    let frame = Frame::Stream {
        page: PAGE,
        offset: OFFSET,
        key: KEY,
        data: Bytes::from_static(b"AB"),
    };

    assert_eq!(frame.encode(), STREAM.as_slice());
}

/// 写入帧：页号 0x01020304，负载 "AB"。
const WRITE: [u8; 7] = [0x02, 0x04, 0x03, 0x02, 0x01, b'A', b'B'];

#[test]
fn write_frame_encodes_to_the_documented_bytes() {
    let frame = Frame::Write {
        page: PAGE,
        data: Bytes::from_static(b"AB"),
    };

    assert_eq!(frame.encode(), WRITE.as_slice());
}

#[test]
fn documented_stream_bytes_decode_to_the_frame() {
    let frame = Frame::decode(Bytes::copy_from_slice(&STREAM)).unwrap();

    assert_eq!(
        frame,
        Frame::Stream {
            page: PAGE,
            offset: OFFSET,
            key: KEY,
            data: Bytes::from_static(b"AB"),
        }
    );
}

#[test]
fn documented_write_bytes_decode_to_the_frame() {
    let frame = Frame::decode(Bytes::copy_from_slice(&WRITE)).unwrap();

    assert_eq!(
        frame,
        Frame::Write {
            page: PAGE,
            data: Bytes::from_static(b"AB"),
        }
    );
}

/// 每种帧的帧头长度：流 17 字节（含稳定 key），写入 5 字节，清屏 5 字节。
#[test]
fn a_frame_shorter_than_its_header_is_rejected() {
    assert_eq!(
        Frame::decode(Bytes::from_static(&[])),
        Err(FrameError::TooShort { got: 0 })
    );
    assert_eq!(
        Frame::decode(Bytes::from_static(&[0x01, 0x04, 0x03])),
        Err(FrameError::TooShort { got: 3 })
    );
    assert_eq!(
        Frame::decode(Bytes::from_static(&[0x02, 0x00])),
        Err(FrameError::TooShort { got: 2 })
    );
    assert_eq!(
        Frame::decode(Bytes::from_static(&[0x03, 0x04])),
        Err(FrameError::TooShort { got: 2 })
    );
}

#[test]
fn an_unknown_kind_is_rejected() {
    assert_eq!(
        Frame::decode(Bytes::from_static(&[0x00])),
        Err(FrameError::UnknownKind(0x00))
    );
    assert_eq!(
        Frame::decode(Bytes::from_static(&[0x04, 0x04, 0x03, 0x02, 0x01])),
        Err(FrameError::UnknownKind(0x04))
    );
}

/// 清屏帧：页号 0x01020304。
const CLEAR: [u8; 5] = [0x03, 0x04, 0x03, 0x02, 0x01];

#[test]
fn clear_frame_encodes_to_the_documented_bytes() {
    let frame = Frame::Clear { page: PAGE };

    assert_eq!(frame.encode(), CLEAR.as_slice());
}

#[test]
fn documented_clear_bytes_decode_to_the_frame() {
    let frame = Frame::decode(Bytes::copy_from_slice(&CLEAR)).unwrap();

    assert_eq!(frame, Frame::Clear { page: PAGE });
}

#[test]
fn a_frame_without_payload_carries_empty_data() {
    let stream = [
        0x01, 0x04, 0x03, 0x02, 0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0x44, 0x33, 0x22, 0x11,
    ];
    let write = [0x02, 0x04, 0x03, 0x02, 0x01];

    assert_eq!(
        Frame::decode(Bytes::copy_from_slice(&stream)).unwrap(),
        Frame::Stream {
            page: PAGE,
            offset: 0,
            key: KEY,
            data: Bytes::new(),
        }
    );
    assert_eq!(
        Frame::decode(Bytes::copy_from_slice(&write)).unwrap(),
        Frame::Write {
            page: PAGE,
            data: Bytes::new(),
        }
    );
}
