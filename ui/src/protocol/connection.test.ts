// 连接层：怎么握手、怎么把流帧拼成字符、怎么调方法。WebSocket 是假的。
import { describe, expect, it } from 'vitest'
import { CoreConnection, type Status } from './connection'
import { encodeWrite } from './frame'

/** 测试替身：收下连接层发的东西，也能假装核心往回发。 */
class FakeSocket {
  static sockets: FakeSocket[] = []
  url: string
  binaryType = 'blob'
  readyState = 0
  sent: (string | ArrayBuffer | Uint8Array)[] = []
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string | ArrayBuffer | Uint8Array }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor(url: string) {
    this.url = url
    FakeSocket.sockets.push(this)
  }

  open() {
    this.readyState = 1
    this.onopen?.()
  }

  send(data: string | ArrayBuffer | Uint8Array) {
    this.sent.push(data)
  }

  receiveText(text: string) {
    this.onmessage?.({ data: text })
  }

  receive(bytes: Uint8Array) {
    this.onmessage?.({ data: bytes.buffer as ArrayBuffer })
  }

  close() {
    this.readyState = 3
    this.onclose?.()
  }

  /** 连接层写出来的二进制帧。浏览器收的是字节视图，这里原样记下。 */
  sentBinary(): Uint8Array[] {
    return this.sent
      .filter((item): item is ArrayBuffer | Uint8Array => typeof item !== 'string')
      .map((item) => (item instanceof ArrayBuffer ? new Uint8Array(item) : item))
  }

  sentText(): string[] {
    return this.sent.filter((item): item is string => typeof item === 'string')
  }
}

function connect() {
  FakeSocket.sockets = []
  const output: string[] = []
  const statuses: Status[] = []
  const events: { event: string }[] = []
  const connection = new CoreConnection(
    { host: '127.0.0.1:4321', token: 'abc' },
    (url) => new FakeSocket(url) as unknown as WebSocket,
  )
  connection.onOutput = (text) => output.push(text)
  connection.onStatus = (status) => statuses.push(status)
  connection.onEvent = (event) => events.push(event)
  const socket = FakeSocket.sockets[0]!
  return { connection, output, statuses, events, socket }
}

describe('handshake', () => {
  it('puts the token in the query string, not in a header the browser would have to set', () => {
    const { socket } = connect()

    expect(socket.url).toBe('ws://127.0.0.1:4321/ws?token=abc')
  })

  it('asks for array buffers so stream frames arrive as bytes', () => {
    expect(connect().socket.binaryType).toBe('arraybuffer')
  })
})

describe('output from the board', () => {
  /** 流帧：种类 01，页号 u32，偏移 u64，稳定 key u32（小端），负载。连接层
   *  一律按 key 认帧（票 arch-deepening/05），测试里的 key 显式写明。偏移用
   *  算术移位拆字节。 */
  function streamFrame(page: number, offset: number, payload: number[], key = 7): Uint8Array {
    const offsetBytes = Array.from({ length: 8 }, (_, i) => Math.floor(offset / 2 ** (8 * i)) % 256)
    const keyBytes = Array.from({ length: 4 }, (_, i) => Math.floor(key / 2 ** (8 * i)) % 256)
    return Uint8Array.of(1, page, 0, 0, 0, ...offsetBytes, ...keyBytes, ...payload)
  }

  it('keeps stream frames that arrive before a page is chosen and plays them once chosen', () => {
    const { connection, socket, output } = connect()
    socket.open()

    // 板子的横幅比 pages 的回答先到，是正常的。
    socket.receive(streamFrame(1, 0, [0x68, 0x69], 7))
    expect(output).toEqual([])

    connection.watchPage(1, 7)
    expect(output).toEqual(['hi'])
  })

  it('drops buffered frames of another session at replay time, without touching the stats', () => {
    // 钉子（票 arch-deepening/05）：key 必传后，攒下的帧也按 key 过滤——
    // 别的会话（key 8）的帧在重放时直接丢，不进终端，偏移记账一动不动。
    const { connection, socket, output } = connect()
    socket.open()

    socket.receive(streamFrame(1, 0, [0x78], 8))
    connection.watchPage(1, 7)

    expect(output).toEqual([])
    expect(connection.stats.bytes).toBe(0)
    expect(connection.stats.frames).toBe(0)
    expect(connection.stats.gaps).toBe(0)
  })

  it('drops frames for other pages that arrived before a page was chosen', () => {
    const { connection, socket, output } = connect()
    socket.open()

    socket.receive(streamFrame(2, 0, [0x78], 8))
    connection.watchPage(1, 7)

    expect(output).toEqual([])
  })

  it('writes stream frame payloads as text, in order', () => {
    const { connection, socket, output } = connect()
    socket.open()
    connection.watchPage(1, 7)

    socket.receive(streamFrame(1, 0, [0x68, 0x69]))
    socket.receive(streamFrame(1, 2, [0x21]))

    expect(output).toEqual(['hi', '!'])
  })

  it('joins a character split across two frames', () => {
    const { connection, socket, output } = connect()
    socket.open()
    connection.watchPage(1, 7)

    // “中”是 E4 B8 AD，前两个字节在一帧里，最后一个在下一帧。
    socket.receive(streamFrame(1, 0, [0xe4, 0xb8]))
    expect(output).toEqual([])

    socket.receive(streamFrame(1, 2, [0xad]))
    expect(output).toEqual(['中'])
  })

  it('ignores frames for other pages and text that is not an answer', () => {
    const { socket, output } = connect()
    socket.open()

    socket.receive(streamFrame(9, 0, [0x78]))
    socket.receiveText('not for the terminal')

    expect(output).toEqual([])
  })

  it('reports when the core goes away', () => {
    const { socket, statuses } = connect()
    socket.open()
    socket.close()

    expect(statuses.at(-1)).toBe('disconnected')
  })

  it('announces a clear frame for the watched page only, without touching the byte counters', () => {
    const { connection, socket } = connect()
    socket.open()
    connection.watchPage(1, 7)
    const cleared: number[] = []
    connection.onClear = (page) => cleared.push(page)

    // 清屏帧：种类 03，页号 1。字节流本身不动（偏移照旧往前走）。
    socket.receive(Uint8Array.of(3, 1, 0, 0, 0))
    socket.receive(streamFrame(1, 0, [0x68]))
    socket.receive(Uint8Array.of(3, 2, 0, 0, 0))

    expect(cleared).toEqual([1])
    expect(connection.stats.bytes).toBe(1)
    expect(connection.stats.gaps).toBe(0)
  })
})

describe('input from the keyboard', () => {
  it('sends typed bytes to the page as a write frame', () => {
    const { connection, socket } = connect()
    socket.open()
    connection.watchPage(1, 7)

    connection.send(Uint8Array.of(0x6c, 0x73, 0x0d))

    expect(socket.sentBinary()).toEqual([encodeWrite(1, Uint8Array.of(0x6c, 0x73, 0x0d))])
  })

  it('holds typed bytes until a page is chosen, then sends them (票 approval-vs-typing/02)', () => {
    const { connection, socket } = connect()
    socket.open()

    connection.send(Uint8Array.of(0x61))
    expect(socket.sent).toEqual([])

    // 页面选定的那一拍，攒下的键入补发出去（不无声丢）。
    connection.watchPage(1, 7)
    expect(socket.sentBinary()).toEqual([encodeWrite(1, Uint8Array.of(0x61))])
  })

  it('shows nothing until a page is chosen; held keystrokes replay ahead of new ones', () => {
    const { connection, socket, output } = connect()
    socket.open()

    // 流帧：种类 01，页号 1，偏移 0，稳定 key 0（未报身份），负载 "y"。
    socket.receive(Uint8Array.of(1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x79))
    connection.send(Uint8Array.of(0x61))
    expect(output).toEqual([])
    expect(socket.sent).toEqual([])

    // 选定后：先补发人在页面选定前敲的（按敲的次序），新敲的跟在后面。
    connection.watchPage(1, 7)
    connection.send(Uint8Array.of(0x61))
    expect(socket.sentBinary()).toEqual([
      encodeWrite(1, Uint8Array.of(0x61)),
      encodeWrite(1, Uint8Array.of(0x61)),
    ])
  })

  it('holds keystrokes typed during the handshake and flushes them once open (票 approval-vs-typing/02)', () => {
    const { connection, socket } = connect()
    // 页面先选定、套接字还握手中：攒着（此时发不出去）。
    connection.watchPage(1, 7)
    connection.send(Uint8Array.of(0x6c, 0x73, 0x0d))
    expect(socket.sent).toEqual([])

    socket.open()
    expect(socket.sentBinary()).toEqual([encodeWrite(1, Uint8Array.of(0x6c, 0x73, 0x0d))])
  })

  it('reports keystrokes as dropped instead of losing them silently (票 approval-vs-typing/02)', () => {
    const { connection, socket } = connect()
    const dropped: number[] = []
    connection.onDropped = (bytes) => dropped.push(bytes)

    // 握手没完成人就在敲：攒着（不报——还没丢）。
    connection.send(Uint8Array.of(0x61, 0x62))
    expect(dropped).toEqual([])

    // 核心断了：攒着的随连接清掉，报数。
    socket.close()
    expect(dropped).toEqual([2])

    // 断了之后还敲的：当场报数，不攒（套接字不会自己活过来）。
    connection.send(Uint8Array.of(0x63))
    expect(dropped).toEqual([2, 1])
    expect(socket.sent).toEqual([])
  })

  it('drops keystrokes past the hold limit and reports them, keeping the head (票 approval-vs-typing/02)', () => {
    const { connection, socket } = connect()
    socket.open()
    const dropped: number[] = []
    connection.onDropped = (bytes) => dropped.push(bytes)

    // 上限内攒着；超限的那块当场丢并报数——保头弃尾（开头的是先敲的）。
    connection.send(new Uint8Array(16 * 1024))
    expect(dropped).toEqual([])
    connection.send(Uint8Array.of(0x61))
    expect(dropped).toEqual([1])

    connection.watchPage(1, 7)
    expect(socket.sentBinary()).toEqual([encodeWrite(1, new Uint8Array(16 * 1024))])
  })
})

describe('re-pointing the watched page (票 reorder-stable-identity/02)', () => {
  /** 流帧：种类 01，页号 u32，偏移 u64，稳定 key u32（小端），负载。 */
  function streamFrame(page: number, key: number, offset: number, payload: number[]): Uint8Array {
    const offsetBytes = Array.from({ length: 8 }, (_, i) => Math.floor(offset / 2 ** (8 * i)) % 256)
    const keyBytes = Array.from({ length: 4 }, (_, i) => Math.floor(key / 2 ** (8 * i)) % 256)
    return Uint8Array.of(1, page, 0, 0, 0, ...offsetBytes, ...keyBytes, ...payload)
  }

  it('follows the session to its new frame number and drops the old slot without inventing a gap', () => {
    const { connection, socket, output } = connect()
    socket.open()
    // 会话的 key 是 7：watchPage 一并交上去，连接层拿它滤帧。
    connection.watchPage(1, 7)
    socket.receive(streamFrame(1, 7, 0, [0x68, 0x69]))

    // 换位（票 reorder-stable-identity/02）：同一会话挪位后改用新页号认领，
    // 同一条连接重指——偏移接着走，不记缺口；旧页号现在属于别的页面（key 8），
    // key 不符，不理。
    connection.watchPage(2, 7)
    socket.receive(streamFrame(1, 8, 2, [0x58]))
    socket.receive(streamFrame(2, 7, 2, [0x79, 0x6f]))

    expect(output).toEqual(['hi', 'yo'])
    expect(connection.stats.bytes).toBe(4)
    expect(connection.stats.frames).toBe(2)
    expect(connection.stats.gaps).toBe(0)
  })

  it('joins a character split across the re-point: the decoder is not restarted', () => {
    const { connection, socket, output } = connect()
    socket.open()
    connection.watchPage(1, 7)
    // “中”是 E4 B8 AD：前两个字节随旧页号到，最后一个随新页号来。
    socket.receive(streamFrame(1, 7, 0, [0xe4, 0xb8]))

    connection.watchPage(2, 7)
    socket.receive(streamFrame(2, 7, 2, [0xad]))

    expect(output).toEqual(['中'])
    expect(connection.stats.gaps).toBe(0)
  })

  it('sends typed bytes to the new frame number after the re-point', () => {
    const { connection, socket } = connect()
    socket.open()
    connection.watchPage(1, 7)
    connection.watchPage(2, 7)

    connection.send(Uint8Array.of(0x6c, 0x73, 0x0d))

    expect(socket.sentBinary()).toEqual([encodeWrite(2, Uint8Array.of(0x6c, 0x73, 0x0d))])
  })
})

describe('swap-window frames and the stable key (评审修复：流帧带会话稳定 key)', () => {
  /** 流帧的新形状：种类 01，页号 u32，偏移 u64，会话稳定 key u32（小端），负载。 */
  function keyedFrame(page: number, key: number, offset: number, payload: number[]): Uint8Array {
    const offsetBytes = Array.from({ length: 8 }, (_, i) => Math.floor(offset / 2 ** (8 * i)) % 256)
    const keyBytes = Array.from({ length: 4 }, (_, i) => Math.floor(key / 2 ** (8 * i)) % 256)
    return Uint8Array.of(1, page, 0, 0, 0, ...offsetBytes, ...keyBytes, ...payload)
  }

  it('drops foreign-key frames in the swap window without polluting the offset accounting', () => {
    const { connection, socket, output } = connect()
    socket.open()
    // 终端页盯着 key 7 的会话，此刻它在页号 1 上。
    connection.watchPage(1, 7)
    socket.receive(keyedFrame(1, 7, 0, [0x68, 0x69]))
    expect(output).toEqual(['hi'])

    // 换位窗口：会话挪到页号 2，重指前后旧页号上先到了别人家的帧（key 8）——
    // 新占坑会话的帧不许进终端，也不许把 stats.nextOffset 改锚（不然后续
    // 自己的真帧全被记成缺口，终端页没有自愈）。
    connection.watchPage(2, 7)
    socket.receive(keyedFrame(1, 8, 2, [0x58]))
    socket.receive(keyedFrame(2, 8, 9, [0x59]))

    expect(output).toEqual(['hi'])
    expect(connection.stats.bytes).toBe(2)
    expect(connection.stats.frames).toBe(1)
    expect(connection.stats.gaps).toBe(0)

    // 自己会话的真帧（新页号、key 相符）照常进来，偏移接着走、不记缺口。
    socket.receive(keyedFrame(2, 7, 2, [0x79, 0x6f]))
    expect(output).toEqual(['hi', 'yo'])
    expect(connection.stats.gaps).toBe(0)
    expect(connection.stats.bytes).toBe(4)
  })

  it('keeps in-flight frames of the same session that still carry the old page number', () => {
    const { connection, socket, output } = connect()
    socket.open()
    connection.watchPage(1, 7)
    socket.receive(keyedFrame(1, 7, 0, [0xe4, 0xb8]))

    // 换位前在途的帧，重指之后才到：页号还编着旧位置，key 是自己的——照收，
    // 字节一个不丢（“中”的最后一个字节拼得上）。
    connection.watchPage(2, 7)
    socket.receive(keyedFrame(1, 7, 2, [0xad]))

    expect(output).toEqual(['中'])
    expect(connection.stats.bytes).toBe(3)
    expect(connection.stats.gaps).toBe(0)
  })
})

describe('method calls', () => {
  it('queues a call made before the handshake completes and sends it once open', async () => {
    const { connection, socket } = connect()
    // 先不 open：页面一加载就调方法是正常的。
    const answer = connection.call('pages', {})
    expect(socket.sent).toEqual([])

    socket.open()
    expect(JSON.parse(socket.sentText()[0]!)).toEqual({ id: 1, method: 'pages', params: {} })

    socket.receiveText(JSON.stringify({ id: 1, ok: true, result: { pages: [] } }))
    expect(await answer).toEqual({ id: 1, ok: true, result: { pages: [] } })
  })

  it('sends a request with an id and resolves on the answer with the same id', async () => {
    const { connection, socket } = connect()
    socket.open()

    const answer = connection.call('pages', {})
    await Promise.resolve()
    expect(JSON.parse(socket.sentText()[0]!)).toEqual({ id: 1, method: 'pages', params: {} })

    socket.receiveText(JSON.stringify({ id: 999, ok: true, result: { other: true } }))
    socket.receiveText(JSON.stringify({ id: 1, ok: true, result: { pages: [] } }))

    expect(await answer).toEqual({ id: 1, ok: true, result: { pages: [] } })
  })

  it('gives each request its own id', async () => {
    const { connection, socket } = connect()
    socket.open()

    const first = connection.call('ping', {})
    const second = connection.call('ping', {})
    await Promise.resolve()

    socket.receiveText(JSON.stringify({ id: 2, ok: true, result: { pong: true } }))
    socket.receiveText(JSON.stringify({ id: 1, ok: true, result: { pong: true } }))
    const [a, b] = await Promise.all([first, second])

    expect([a.id, b.id]).toEqual([1, 2])
  })

  it('resolves with the error text when the core rejects the call', async () => {
    const { connection, socket } = connect()
    socket.open()

    const answer = connection.call('nope', {})
    await Promise.resolve()
    socket.receiveText(JSON.stringify({ id: 1, ok: false, error: '未知方法' }))

    expect(await answer).toEqual({ id: 1, ok: false, error: '未知方法' })
  })

  it('rejects when the core disconnects before answering', async () => {
    const { connection, socket } = connect()
    socket.open()

    const answer = connection.call('pages', {})
    socket.close()

    await expect(answer).rejects.toThrow(/断了/)
  })
})

describe('events from the core', () => {
  it('hands pages_changed events to onEvent so the tab bar follows the core', () => {
    const { socket, events } = connect()
    socket.open()

    socket.receiveText(
      JSON.stringify({
        event: 'pages_changed',
        pages: [
          { id: 'gui:0', title: '收发', plugin: 'send_receive', state: 'closed' },
          { id: 'gui:1', title: '终端', plugin: 'terminal', state: 'open' },
        ],
      }),
    )

    expect(events).toEqual([
      {
        event: 'pages_changed',
        pages: [
          expect.objectContaining({ id: 'gui:0', title: '收发' }),
          expect.objectContaining({ id: 'gui:1', title: '终端' }),
        ],
      },
    ])
  })

  it('hands events over while a call is waiting, then still resolves the answer', async () => {
    // 核心把事件排在回答前面（票 19）：等回答的路上先见到的清单事件不许丢，
    // 不然加号新建的标签要等下一次刷新才出现。
    const { connection, socket, events } = connect()
    socket.open()

    const answer = connection.call('new_page', { plugin: 'terminal' })
    await Promise.resolve()
    socket.receiveText(
      JSON.stringify({ event: 'pages_changed', pages: [{ id: 'gui:2', title: '终端' }] }),
    )
    socket.receiveText(JSON.stringify({ id: 1, ok: true, result: { id: 'gui:2' } }))

    expect(await answer).toEqual({ id: 1, ok: true, result: { id: 'gui:2' } })
    expect(events).toEqual([
      { event: 'pages_changed', pages: [expect.objectContaining({ id: 'gui:2' })] },
    ])
  })
})

describe('events', () => {
  it('hands push events (text frames without an id) to onEvent', () => {
    const { connection, socket } = connect()
    const events: unknown[] = []
    connection.onEvent = (event) => events.push(event)

    socket.receiveText(
      JSON.stringify({ event: 'page_log', page: 1, seq: 3, text: '[12:00:00.000] [RX][GBK]hi\n' }),
    )

    expect(events).toEqual([
      { event: 'page_log', page: 1, seq: 3, text: '[12:00:00.000] [RX][GBK]hi\n' },
    ])
  })

  it('keeps event frames away from call answers and output', async () => {
    const { connection, output, socket } = connect()
    const events: unknown[] = []
    connection.onEvent = (event) => events.push(event)
    socket.open()
    const answer = connection.call('ping', {})
    await Promise.resolve()

    socket.receiveText(JSON.stringify({ event: 'page_log', page: 2, seq: 1, text: 'x\n' }))
    socket.receiveText(JSON.stringify({ id: 1, ok: true, result: { pong: true } }))

    expect(await answer).toEqual({ id: 1, ok: true, result: { pong: true } })
    expect(output).toEqual([])
    expect(events).toEqual([{ event: 'page_log', page: 2, seq: 1, text: 'x\n' }])
  })
})
