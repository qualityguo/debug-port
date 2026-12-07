// 收发页自己的纯逻辑（票 20）。向量出自迁移方案附录 A.3/B 与核心设置模型
// （crates/dbg-core/src/settings.rs 的 remember_history 规则），行为权威是旧代码
// （ADR 0004），这里只搬界面这一侧需要的部分。

import { describe, expect, it } from 'vitest'
import {
  escapeForCore,
  intervalOr,
  receiveSendText,
  rememberHistory,
  serialScanNotice,
  trimDisplay,
  txBodyOf,
  parsePort,
} from './logic'

describe('rememberHistory（旧版 hosts[:8] 的规则：去重、新的排最前、最多 8 条）', () => {
  it('inserts a new entry at the front', () => {
    expect(rememberHistory([], '1.2.3.4')).toEqual(['1.2.3.4'])
    expect(rememberHistory(['a', 'b'], 'c')).toEqual(['c', 'a', 'b'])
  })

  it('moves a repeated entry to the front instead of duplicating it', () => {
    expect(rememberHistory(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c'])
  })

  it('keeps at most 8 entries', () => {
    const full = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7', 'h8']
    expect(rememberHistory(full, 'h9')).toEqual(['h9', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7'])
  })
})

describe('parsePort（非法端口被拦：1..=65535 的整数才算端口）', () => {
  it('accepts plain ports', () => {
    expect(parsePort('22')).toBe(22)
    expect(parsePort('65535')).toBe(65535)
  })

  it('rejects garbage, empties, zero and out-of-range values', () => {
    expect(parsePort('')).toBeNull()
    expect(parsePort('abc')).toBeNull()
    expect(parsePort('12.5')).toBeNull()
    expect(parsePort('0')).toBeNull()
    expect(parsePort('65536')).toBeNull()
    expect(parsePort('-1')).toBeNull()
  })
})

describe('intervalOr（间隔非法回默认：自动换行 200、循环周期 3000，合法范围 10..=3,600,000）', () => {
  const wrap = { min: 10, max: 3_600_000, fallback: 200 }
  const loop = { min: 10, max: 3_600_000, fallback: 3000 }

  it('keeps valid values', () => {
    expect(intervalOr('500', wrap)).toBe(500)
    expect(intervalOr('10', loop)).toBe(10)
    expect(intervalOr('3600000', loop)).toBe(3_600_000)
  })

  it('falls back to the default on garbage, empties and out-of-range values', () => {
    expect(intervalOr('', wrap)).toBe(200)
    expect(intervalOr('abc', wrap)).toBe(200)
    expect(intervalOr('9', wrap)).toBe(200)
    expect(intervalOr('0', loop)).toBe(3000)
    expect(intervalOr('3600001', loop)).toBe(3000)
    expect(intervalOr('200.5', loop)).toBe(3000)
  })
})

describe('escapeForCore（解析转义关着时，把反斜杠预加倍，core 那一遍 parse_escapes 后还原原文）', () => {
  it('passes text through when escape parsing is on', () => {
    expect(escapeForCore('A\\nB', true)).toBe('A\\nB')
  })

  it('doubles backslashes when escape parsing is off so bytes stay literal', () => {
    expect(escapeForCore('A\\nB', false)).toBe('A\\\\nB')
    expect(escapeForCore('path\\x41\\q', false)).toBe('path\\\\x41\\\\q')
    expect(escapeForCore('no escapes', false)).toBe('no escapes')
  })
})

describe('trimDisplay（超两百万字符裁掉前一半，与核心 DisplayLog 的裁法对齐）', () => {
  const MAX = 2_000_000

  it('keeps text at or under the cap untouched', () => {
    expect(trimDisplay('hello', MAX)).toBe('hello')
    expect(trimDisplay('x'.repeat(MAX), MAX)).toHaveLength(MAX)
  })

  it('cuts the front half over the cap', () => {
    const bloated = 'a'.repeat(MAX + 100_000)
    const trimmed = trimDisplay(bloated, MAX)
    // 210 万字符进来，裁完剩 105 万（前一半去掉），尾部内容保留。
    expect(trimmed).toHaveLength(1_050_000)
    expect(trimmed.endsWith('a'.repeat(1_000))).toBe(true)
  })

  it('cuts on a code-point boundary (astral chars stay whole)', () => {
    const bloated = '汉'.repeat(MAX + 2)
    const trimmed = trimDisplay(bloated, MAX)
    expect(Array.from(trimmed).every((ch) => ch === '汉')).toBe(true)
  })
})

describe('serialScanNotice（串口数量变化在状态栏提示；第一次扫描不提示）', () => {
  it('is silent when there is nothing to compare with yet', () => {
    expect(serialScanNotice(null, 3)).toBeNull()
  })

  it('stays silent while the count holds', () => {
    expect(serialScanNotice(3, 3)).toBeNull()
  })

  it('announces changes with the new count', () => {
    expect(serialScanNotice(2, 3)).toContain('3')
    expect(serialScanNotice(3, 0)).toContain('0')
  })
})

describe('receiveSendText（发送框绑定页面状态的读回判定：核心那份变了又不是自己写的才跟随）', () => {
  it('follows an external change and records the new observation', () => {
    expect(receiveSendText({ box: 'old', known: 'old', pending: null }, 'from-ai')).toEqual({
      box: 'from-ai',
      known: 'from-ai',
      pending: null,
    })
  })

  it('stays put on echoes of our own writes (unchanged core value)', () => {
    const echo = { box: 'typed', known: 'typed', pending: null }
    expect(receiveSendText(echo, 'typed')).toBe(echo)
  })

  it('ignores reports while our own sync is in flight (they predate it)', () => {
    const echo = { box: 'typing', known: 'old', pending: 'typing' }
    expect(receiveSendText(echo, 'old')).toBe(echo)
    expect(receiveSendText(echo, 'other')).toBe(echo)
  })

  it('adopts the core view when it differs even if we sent it in another form (hex backfill)', () => {
    // 自己按 hex 发的：核心的框是回填的显示格式（大写、空格分隔），页面状态如实报，
    // 界面的框跟核心的那份对齐。
    expect(receiveSendText({ box: 'aa bb', known: 'aa bb', pending: null }, 'AA BB')).toEqual({
      box: 'AA BB',
      known: 'AA BB',
      pending: null,
    })
  })
})

describe('txBodyOf（从 TX 日志行剥掉前缀拿正文：AI 发的原文在补行里，界面发送框照它回显）', () => {
  it('strips timestamp, direction, charset and optional peer', () => {
    expect(txBodyOf('[12:00:00.001] [TX][GBK]AT+TEST')).toBe('AT+TEST')
    expect(txBodyOf('[12:00:00.001] [TX][UTF8][1.2.3.4:5] hello')).toBe('hello')
  })

  it('keeps lines that are not TX log lines whole', () => {
    expect(txBodyOf('[12:00:00.001] [RX][GBK]board ready')).toBeNull()
    expect(txBodyOf('plain text')).toBeNull()
  })
})
