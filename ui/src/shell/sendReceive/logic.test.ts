// 收发页自己的纯逻辑（票 20）。向量出自迁移方案附录 A.3/B 与核心设置模型
// （crates/dbg-core/src/settings.rs 的 remember_history 规则），行为权威是旧代码
// （ADR 0004），这里只搬界面这一侧需要的部分。

import { describe, expect, it } from 'vitest'
import {
  clampSplitter,
  createSettingsSaver,
  DEFAULT_WRAP,
  escapeForCore,
  fileChipName,
  intervalOr,
  parsePort,
  receiveSendText,
  rememberHistory,
  serialConnectParams,
  serialScanNotice,
  splitterFromSettings,
  splitterToSettings,
  SEND_CARD_MIN_PX,
  SPLITTER_MIN_RECV_PX,
  SPLITTER_MIN_SEND_PX,
  splitRemote,
  logChunkDirection,
  splitLogColumns,
  trimDisplay,
  wrapOptionForReady,
} from './logic'

describe('fileChipName（票 config-popup/05：文件名小片的折算——显路径末段，悬停全文由 title 兜底）', () => {
  it('取最后一个斜杠后的文件名；无斜杠原样', () => {
    expect(fileChipName('/home/user/cmd/list.txt')).toBe('list.txt')
    expect(fileChipName('data.txt')).toBe('data.txt')
    expect(fileChipName('/')).toBe('')
  })
})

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

  // 一对值的算术契约（2026-12-19 发送卡最小高）：页级保底要盖住「页脚按钮
  // ~24 + AI 意图行 ~29 + 分隔条 4 + 卡间缝 ~12 ≈ 69px」的过路开销，保证
  // 现夹之后发送卡到手 ≥ 卡自身的最小高。改任何一个先动这里的注释和这对数。
  it('页级保底盖住过路开销后，发送卡到手仍 ≥ 卡自身最小高', () => {
    expect(SEND_CARD_MIN_PX).toBe(100)
    expect(SPLITTER_MIN_SEND_PX).toBeGreaterThanOrEqual(SEND_CARD_MIN_PX + 69)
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

// ---- 票 1（sr-recall e2e 抖动）的回归钉：设置读改写 ----
// 现象：UDP 远程历史的写回（fire-and-forget）被紧随其后的间隔落盘写整份顶掉
// （后者拿着不含该历史的旧快照做读改写），刷新后 datalist 空了，重试也不回来。
// 钉在这里是因为 saver 是纯逻辑：串行排队、快照缺席就现读（绝不跳过）、
// 陈旧播种不回退已写快照。期望值全是手写的独立字面量。

/** 手搓的延迟闭包：测试自己控制 read/write 何时落定，把竞态摆到台面上。 */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

interface Shape {
  net: { udp_remotes: string[] }
  input: { wrap_interval: string }
}

function shape(udp: string[], wrap: string): Shape {
  return { net: { udp_remotes: udp }, input: { wrap_interval: wrap } }
}

// ---- 票 config-popup/04：收发分区显示的方向折算（外壳按选项过滤显示的
//   纯逻辑；标记在日志行前缀里，核心 wire 零改动） ----

describe('logChunkDirection（票 04：一块日志增量落在「收」栏还是「发」栏）', () => {
  it('日志模式的行带 RX/TX 前缀，照前缀认方向（log_prefix 的形状，带对端的 TX 行也认）', () => {
    expect(logChunkDirection('[12:00:00.000] [RX][GBK]hello')).toBe('rx')
    expect(logChunkDirection('[09:05:03.123] [TX][UTF8][127.0.0.1:8080] hi')).toBe('tx')
    expect(logChunkDirection('[09:05:03.123] [TX][GBK]plain')).toBe('tx')
  })

  it('不带前缀的块只可能是非日志模式的接收数据（TX 补行永远带前缀），归「收」', () => {
    expect(logChunkDirection('hello')).toBe('rx')
    expect(logChunkDirection('\n')).toBe('rx')
    expect(logChunkDirection('')).toBe('rx')
  })

  it('前缀认行首：行中出现的 RX/TX 字样不是方向标记', () => {
    expect(logChunkDirection('data [12:00:00.000] [TX][GBK]x')).toBe('rx')
  })
})

describe('splitLogColumns（票 04：log 快照整段拆两栏，对账重来的路；逐行保序、逐行带换行）', () => {
  it('日志模式的整段：TX 行归「发」，RX 行归「收」，各自保持原序', () => {
    const text = [
      '[12:00:00.000] [RX][GBK]abc',
      '[12:00:01.000] [TX][GBK]hello',
      '[12:00:02.000] [RX][GBK]def',
      '',
    ].join('\n')
    expect(splitLogColumns(text)).toEqual({
      rx: '[12:00:00.000] [RX][GBK]abc\n[12:00:02.000] [RX][GBK]def\n',
      tx: '[12:00:01.000] [TX][GBK]hello\n',
    })
  })

  it('非日志模式的整段：无前缀的行归「收」，AI 补的 TX 前缀行归「发」', () => {
    const text = 'rx-a\n[12:00:01.000] [TX][GBK]ai-sent\nrx-b'
    expect(splitLogColumns(text)).toEqual({ rx: 'rx-a\nrx-b', tx: '[12:00:01.000] [TX][GBK]ai-sent\n' })
  })

  it('空段两栏都空', () => {
    expect(splitLogColumns('')).toEqual({ rx: '', tx: '' })
  })
})

describe('createSettingsSaver（票 1：并发读改写丢更新的回归钉）', () => {
  it('并发的 save 串行排队：后一笔的 mutate 看到前一笔落盘后的全量', async () => {
    let stored = shape([], '1000')
    const saver = createSettingsSaver<Shape>(
      async () => stored,
      async (draft) => {
        stored = draft
        return draft
      },
    )
    const first = saver.save((draft) => {
      draft.net.udp_remotes = ['192.0.2.10:6100']
    })
    const second = saver.save((draft) => {
      draft.input.wrap_interval = '500'
    })
    await Promise.all([first, second])
    // 两笔改动都在：历史没被间隔写顶掉。
    expect(stored.net.udp_remotes).toEqual(['192.0.2.10:6100'])
    expect(stored.input.wrap_interval).toBe('500')
  })

  it('快照缺席时 save 现读现写，不跳过（旧实现直接 return，第一笔历史永久丢）', async () => {
    let stored = shape([], '1000')
    let reads = 0
    const saver = createSettingsSaver<Shape>(
      async () => {
        reads += 1
        return stored
      },
      async (draft) => {
        stored = draft
        return draft
      },
    )
    await saver.save((draft) => {
      draft.net.udp_remotes = ['192.0.2.10:6100']
    })
    expect(reads).toBe(1)
    expect(stored.net.udp_remotes).toEqual(['192.0.2.10:6100'])
  })

  it('迟到（陈旧）的播种不回退已落盘的快照', async () => {
    let stored = shape([], '1000')
    const gate = deferred<Shape>()
    const saver = createSettingsSaver<Shape>(
      async () => stored,
      async (draft) => {
        stored = draft
        return draft
      },
    )
    saver.adopt(shape(['10.0.0.1:1'], '1000')) // 播种：读到的是写入前的旧全量
    const writing = saver.save((draft) => {
      draft.net.udp_remotes = ['192.0.2.10:6100']
    })
    gate.resolve(shape(['10.0.0.1:1'], '1000')) // 另一处播种此刻才回来（还是旧全量）
    saver.adopt(await gate.promise)
    await writing
    expect(saver.snapshot()?.net.udp_remotes).toEqual(['192.0.2.10:6100'])
  })

  it('saveFresh 总是现读：播种过的快照也不拿来写（陈旧快照会把别的键顶回去）', async () => {
    let stored = shape(['10.0.0.1:1'], '1000')
    const written: { value: Shape | null } = { value: null }
    const saver = createSettingsSaver<Shape>(
      async () => stored,
      async (draft) => {
        stored = draft
        written.value = draft
        return draft
      },
    )
    saver.adopt(shape([], '1000')) // 本页快照是旧的，别的壳刚写过 net
    await saver.saveFresh((draft) => {
      draft.input.wrap_interval = '500'
    })
    expect(written.value?.net.udp_remotes).toEqual(['10.0.0.1:1'])
    expect(written.value?.input.wrap_interval).toBe('500')
  })
})

// ---- review 修复的测试缝：ready 这拍 wrap 落什么 ----
// 旧实现在每次连接 ready 都无条件落 wrap:true——用户取消勾选后重连会被强改回
// 勾选（违反 spec story 19「重布局不改变任何接口语义」）。新策略以界面当前
// state 为准同步：首启界面 state 就是默认（首启默认勾选），取消后重连只落
// false（不被重置）。重连场景 e2e 未覆盖（sr.spec 无重连用例），策略在这条
// 单测缝钉住；组件接线（wrapRef 现读 + ready 调用）见 SendReceivePage。
describe('wrapOptionForReady（review 修复：重连不重置用户取消的勾选）', () => {
  it('首启：界面默认勾选落核心', () => {
    expect(wrapOptionForReady(DEFAULT_WRAP)).toBe(true)
  })

  it('用户取消勾选后重连：落 false，不再被强改回勾选', () => {
    expect(wrapOptionForReady(false)).toBe(false)
  })
})
