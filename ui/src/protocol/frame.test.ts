// 金标准向量和 Rust 那边 crates/dbg-core/tests/wire.rs 是同一组：两头各测一遍，对得上才敢说线上的字节一致。
import { describe, expect, it } from 'vitest'
import { decodeFrame, encodeWrite } from './frame'

function bytes(hex: string): Uint8Array {
  return Uint8Array.from(hex.split(' ').filter(Boolean).map((pair) => Number.parseInt(pair, 16)))
}

function hex(data: Uint8Array): string {
  return [...data].map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(' ')
}

describe('stream frames', () => {
  it('decodes the frame the core sends: kind, page, offset, key, then the payload', () => {
    const frame = decodeFrame(bytes('01 04 03 02 01 08 07 06 05 04 03 02 01 44 33 22 11 41 42'))

    expect(frame).toEqual({
      kind: 'stream',
      page: 0x01020304,
      offset: 0x0102030405060708n,
      key: 0x11223344,
      data: bytes('41 42'),
    })
  })

  it('keeps the offset exact above what a float can hold', () => {
    // 2^53 + 1：用 number 存就丢了最后一位。
    const frame = decodeFrame(bytes('01 01 00 00 00 01 00 00 00 00 00 20 00 00 00 00 00 FF'))

    expect(frame.kind === 'stream' && frame.offset).toBe(2n ** 53n + 1n)
  })

  it('treats a zero-length payload as valid: a frame can carry no data', () => {
    const frame = decodeFrame(bytes('01 02 00 00 00 00 00 00 00 00 00 00 00 00 00 00 00'))

    expect(frame).toEqual({ kind: 'stream', page: 2, offset: 0n, key: 0, data: new Uint8Array() })
  })

  it('reads a high page id without going negative', () => {
    const frame = decodeFrame(bytes('01 FF FF FF FF 00 00 00 00 00 00 00 00 00 00 00 00 00'))

    expect(frame.kind === 'stream' && frame.page).toBe(0xffffffff)
  })
})

describe('write frames', () => {
  it('encodes the bytes the core expects: kind, page, then the payload', () => {
    expect(hex(encodeWrite(1, bytes('6C 73 0D')))).toBe('02 01 00 00 00 6C 73 0D')
  })

  it('round-trips through the decoder', () => {
    const written = decodeFrame(encodeWrite(7, bytes('03')))

    expect(written).toEqual({ kind: 'write', page: 7, data: bytes('03') })
  })
})

describe('clear frames', () => {
  it('decodes the frame the core sends when the screen is cleared', () => {
    const frame = decodeFrame(bytes('03 04 03 02 01'))

    expect(frame).toEqual({ kind: 'clear', page: 0x01020304 })
  })

  it('refuses a frame too short to hold a clear header', () => {
    expect(() => decodeFrame(bytes('03 04'))).toThrow(/太短/)
  })
})

describe('bad frames', () => {
  it('refuses a frame too short to hold a stream header', () => {
    expect(() => decodeFrame(bytes('01 02 00 00'))).toThrow(/太短/)
  })

  it('refuses a frame with a kind nobody sends', () => {
    expect(() => decodeFrame(bytes('07 01 00 00 00 00 00 00 00 00 00 00 00 41'))).toThrow(/种类/)
  })
})
