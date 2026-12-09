// 字节流统计：量关卡用的几个数。喂的是真帧。
import { describe, expect, it } from 'vitest'
import { decodeFrame } from './frame'
import { ByteStreamStats } from './connection'
import type { StreamFrame } from './frame'

function streamFrame(page: number, offset: bigint, payload: string): StreamFrame {
  const data = new TextEncoder().encode(payload)
  const frame = new Uint8Array(17 + data.length)
  frame[0] = 1
  new DataView(frame.buffer).setUint32(1, page, true)
  new DataView(frame.buffer).setBigUint64(5, offset, true)
  // 稳定 key：统计只看页号与偏移，这里填 0。
  new DataView(frame.buffer).setUint32(13, 0, true)
  frame.set(data, 17)
  return decodeFrame(frame) as StreamFrame
}

describe('ByteStreamStats', () => {
  it('counts bytes and frames of a gapless stream', () => {
    const stats = new ByteStreamStats()
    stats.feed(streamFrame(1, 0n, 'hello ') as StreamFrame)
    stats.feed(streamFrame(1, 6n, 'world') as StreamFrame)

    expect(stats.bytes).toBe(11)
    expect(stats.frames).toBe(2)
    expect(stats.gaps).toBe(0)
  })

  it('counts one gap per discontinuity, however many bytes are missing', () => {
    const stats = new ByteStreamStats()
    stats.feed(streamFrame(1, 0n, 'abc') as StreamFrame)
    stats.feed(streamFrame(1, 10n, 'def') as StreamFrame)
    stats.feed(streamFrame(1, 13n, 'ghi') as StreamFrame)

    expect(stats.bytes).toBe(9)
    expect(stats.gaps).toBe(1)
  })

  it('counts a restart from a lower offset as a gap: the interface never rewinds', () => {
    // 新外壳从当前末尾接入，页面重开都该走新的统计对象；偏移倒回去按缺口算。
    const stats = new ByteStreamStats()
    stats.feed(streamFrame(1, 100n, 'later') as StreamFrame)
    stats.feed(streamFrame(1, 0n, 'from scratch') as StreamFrame)

    expect(stats.gaps).toBe(1)
    expect(stats.bytes).toBe(17)
  })
})
