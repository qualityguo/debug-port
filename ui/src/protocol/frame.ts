// 本地接口的二进制帧。格式定在 crates/dbg-core/src/wire/frame.rs，所有数都是小端。
//
//   流帧（核心发给外壳）：01 | 页号 u32 | 偏移 u64 | 稳定 key u32 | 负载
//   写入帧（外壳发给核心）：02 | 页号 u32 | 负载
//   清屏帧（核心发给外壳）：03 | 页号 u32
//
// 流帧的稳定 key 是发出这条流的页面会话的身份（页面信息里的 key）：页号按
// 位置编，拖拽换位前后同一页号上可能换了会话；连接层拿 key 分认，换位窗口
// 里 key 不符的帧不进终端也不碰偏移记账。

/** 流帧的帧头有多长：种类、页号、偏移、稳定 key。 */
export const STREAM_HEADER = 17
/** 写入帧的帧头有多长：种类、页号。 */
export const WRITE_HEADER = 5
/** 清屏帧的帧头有多长：种类、页号。 */
export const CLEAR_HEADER = 5

const KIND_STREAM = 0x01
const KIND_WRITE = 0x02
const KIND_CLEAR = 0x03

/** 页号在这个实例里的编号，从 1 起。 */
export type Page = number

export type StreamFrame = { kind: 'stream'; page: Page; offset: bigint; key: number; data: Uint8Array }
export type WriteFrame = { kind: 'write'; page: Page; data: Uint8Array }
export type ClearFrame = { kind: 'clear'; page: Page }
export type Frame = StreamFrame | WriteFrame | ClearFrame

function pageOf(bytes: Uint8Array): Page {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return view.getUint32(1, true)
}

/** 解一帧。帧太短或者种类不认识就抛错。 */
export function decodeFrame(bytes: Uint8Array): Frame {
  const kind = bytes[0]
  if (kind === undefined) {
    throw new Error(`帧太短：只有 ${bytes.byteLength} 字节`)
  }
  if (kind === KIND_STREAM) {
    if (bytes.byteLength < STREAM_HEADER) {
      throw new Error(`流帧太短：只有 ${bytes.byteLength} 字节，帧头就要 ${STREAM_HEADER} 字节`)
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    return {
      kind: 'stream',
      page: view.getUint32(1, true),
      offset: view.getBigUint64(5, true),
      key: view.getUint32(13, true),
      data: bytes.subarray(STREAM_HEADER),
    }
  }
  if (kind === KIND_WRITE) {
    if (bytes.byteLength < WRITE_HEADER) {
      throw new Error(`写入帧太短：只有 ${bytes.byteLength} 字节，帧头就要 ${WRITE_HEADER} 字节`)
    }
    return { kind: 'write', page: pageOf(bytes), data: bytes.subarray(WRITE_HEADER) }
  }
  if (kind === KIND_CLEAR) {
    if (bytes.byteLength < CLEAR_HEADER) {
      throw new Error(`清屏帧太短：只有 ${bytes.byteLength} 字节，帧头就要 ${CLEAR_HEADER} 字节`)
    }
    return { kind: 'clear', page: pageOf(bytes) }
  }
  throw new Error(`不认识的帧种类：${kind}`)
}

/** 把外壳要往页面里写的字节包成写入帧。 */
export function encodeWrite(page: Page, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const buffer = new ArrayBuffer(WRITE_HEADER + data.byteLength)
  const frame = new Uint8Array(buffer)
  frame[0] = KIND_WRITE
  new DataView(buffer).setUint32(1, page, true)
  frame.set(data, WRITE_HEADER)
  return frame
}
