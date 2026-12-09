// 收发页自己的纯逻辑（票 20）。向量出自迁移方案附录 A.3/B 与核心设置模型
// （crates/dbg-core/src/settings.rs 的 remember_history 规则），行为权威是旧代码
// （ADR 0004），这里只搬界面这一侧需要的部分。

import { describe, expect, it } from 'vitest'
import {
  clampSplitter,
  escapeForCore,
  intervalOr,
  parsePort,
  receiveSendText,
  rememberHistory,
  serialConnectParams,
  serialScanNotice,
  splitterFromSettings,
  splitterToSettings,
  SPLITTER_MIN_RECV_PX,
  SPLITTER_MIN_SEND_PX,
  splitRemote,
  trimDisplay,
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

describe('splitRemote（UDP 远程主机 IP:端口 拆不开就拦：没填提示的判定，评审 I）', () => {
  it('拆得开的给主机与端口', () => {
    expect(splitRemote('192.0.2.10:6100')).toEqual({ host: '192.0.2.10', port: 6100 })
    expect(splitRemote('board.local:22')).toEqual({ host: 'board.local', port: 22 })
    // IPv6 写法不带方括号也认：按最后一个冒号拆。
    expect(splitRemote('::1:6100')).toEqual({ host: '::1', port: 6100 })
  })

  it('没填（空串）拆不开——调用方提示「远程主机要填成 IP:端口」，不发连接请求', () => {
    expect(splitRemote('')).toBeNull()
  })

  it('缺主机、缺冒号、缺端口、端口非法都拆不开', () => {
    expect(splitRemote('192.0.2.10')).toBeNull() // 没有冒号
    expect(splitRemote(':6100')).toBeNull() // 主机空着
    expect(splitRemote('192.0.2.10:')).toBeNull() // 端口空着
    expect(splitRemote('192.0.2.10:abc')).toBeNull() // 端口不是数字
    expect(splitRemote('192.0.2.10:0')).toBeNull() // 0 不是端口
    expect(splitRemote('192.0.2.10:99999')).toBeNull() // 出界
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

describe('serialConnectParams（票 03：串口连接参数按下拉框所选值组装）', () => {
  const form = { baud: '9600', dataBits: '7', stopBits: '2', parity: 'even', flowControl: 'rtscts' }

  it('数值类的换数（baud/数据位/停止位），wire 标签原样（校验/流控）', () => {
    expect(serialConnectParams(form)).toEqual({
      baud: 9600,
      data_bits: 7,
      stop_bits: 2,
      parity: 'even',
      flow_control: 'rtscts',
    })
  })

  it('默认 115200 8N1 无流控组装成核心认的那份', () => {
    expect(serialConnectParams({ ...form, baud: '115200', dataBits: '8', stopBits: '1', parity: 'none', flowControl: 'none' })).toEqual({
      baud: 115200,
      data_bits: 8,
      stop_bits: 1,
      parity: 'none',
      flow_control: 'none',
    })
  })
})

describe('clampSplitter（票 23：分隔条拖出来的接收区高度，夹在两边最小高度里）', () => {
  it('keeps a position inside the range as is', () => {
    expect(clampSplitter(300, 800)).toBe(300)
  })

  it('clamps to the receive-area minimum', () => {
    expect(clampSplitter(10, 800)).toBe(SPLITTER_MIN_RECV_PX)
  })

  it('clamps so the send area keeps its minimum', () => {
    expect(clampSplitter(700, 800)).toBe(800 - SPLITTER_MIN_SEND_PX)
  })

  it('falls back to the receive minimum when the container is tiny', () => {
    expect(clampSplitter(300, 150)).toBe(SPLITTER_MIN_RECV_PX)
  })

  it('rounds fractional positions to whole pixels', () => {
    expect(clampSplitter(300.7, 800)).toBe(301)
  })
})

describe('splitterHeights（设置里的 window/splitter：读、写各半边）', () => {
  it('reads the stored receive height when it is usable', () => {
    expect(splitterFromSettings([320, 240])).toEqual({ recv: 320, send: 240 })
  })

  it('accepts a list that only has the receive height', () => {
    expect(splitterFromSettings([320])).toEqual({ recv: 320, send: null })
  })

  it('rejects empty, non-positive and non-integer entries', () => {
    expect(splitterFromSettings([])).toBeNull()
    expect(splitterFromSettings([0, 100])).toBeNull()
    expect(splitterFromSettings([-20, 100])).toBeNull()
    expect(splitterFromSettings([1.5, 100])).toBeNull()
    expect(splitterFromSettings(undefined)).toBeNull()
  })

  it('writes the pair for the settings file', () => {
    expect(splitterToSettings(320, 240)).toEqual([320, 240])
  })
})

// txBodyOf 已随票 25 退役：发送框改绑页面状态的 send_text 读回（receiveSendText），
// TX 行反推的近似整段换掉了。
