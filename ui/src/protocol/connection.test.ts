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
  it('keeps stream frames that arrive before a page is chosen and plays them once chosen', () => {
    const { connection, socket, output } = connect()
    socket.open()

    // 板子的横幅比 pages 的回答先到，是正常的。
    socket.receive(Uint8Array.of(1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x68, 0x69))
    expect(output).toEqual([])

    connection.watchPage(1)
    expect(output).toEqual(['hi'])
  })

  it('drops frames for other pages that arrived before a page was chosen', () => {
    const { connection, socket, output } = connect()
    socket.open()

    socket.receive(Uint8Array.of(1, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x78))
    connection.watchPage(1)

    expect(output).toEqual([])
  })

  it('writes stream frame payloads as text, in order', () => {
    const { connection, socket, output } = connect()
    socket.open()
    connection.watchPage(1)

    // 流帧：种类 01，页号 1，偏移 0，负载 "hi"
    socket.receive(Uint8Array.of(1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x68, 0x69))
    socket.receive(Uint8Array.of(1, 1, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0x21))

    expect(output).toEqual(['hi', '!'])
  })

  it('joins a character split across two frames', () => {
    const { connection, socket, output } = connect()
    socket.open()
    connection.watchPage(1)

    // “中”是 E4 B8 AD，前两个字节在一帧里，最后一个在下一帧。
    socket.receive(Uint8Array.of(1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xe4, 0xb8))
    expect(output).toEqual([])

    socket.receive(Uint8Array.of(1, 1, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0xad))
    expect(output).toEqual(['中'])
  })

  it('ignores frames for other pages and text that is not an answer', () => {
    const { socket, output } = connect()
    socket.open()

    socket.receive(Uint8Array.of(1, 9, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x78))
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
    connection.watchPage(1)
    const cleared: number[] = []
    connection.onClear = (page) => cleared.push(page)

    // 清屏帧：种类 03，页号 1。字节流本身不动（偏移照旧往前走）。
    socket.receive(Uint8Array.of(3, 1, 0, 0, 0))
    socket.receive(Uint8Array.of(1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x68))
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
    connection.watchPage(1)

    connection.send(Uint8Array.of(0x6c, 0x73, 0x0d))

    expect(socket.sentBinary()).toEqual([encodeWrite(1, Uint8Array.of(0x6c, 0x73, 0x0d))])
  })

  it('drops typed bytes until a page is chosen: there is nowhere to send them', () => {
    const { connection, socket } = connect()
    socket.open()

    connection.send(Uint8Array.of(0x61))

    expect(socket.sent).toEqual([])
  })

  it('shows nothing and sends nothing until a page is chosen', () => {
    const { connection, socket, output } = connect()
    socket.open()

    socket.receive(Uint8Array.of(1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x79))
    connection.send(Uint8Array.of(0x61))
    expect(output).toEqual([])
    expect(socket.sent).toEqual([])

    connection.watchPage(1)
    connection.send(Uint8Array.of(0x61))
    expect(socket.sentBinary()).toEqual([encodeWrite(1, Uint8Array.of(0x61))])
  })
})

describe('re-pointing the watched page (票 reorder-stable-identity/02)', () => {
  /** 流帧：种类 01，页号 u32，偏移 u64（小端），负载。偏移用算术移位拆字节
   *  （JS 的 >>> 按模 32 移，u64 的高四位会绕回来）。 */
  function streamFrame(page: number, offset: number, payload: number[]): Uint8Array {
    const offsetBytes = Array.from({ length: 8 }, (_, i) => Math.floor(offset / 2 ** (8 * i)) % 256)
    return Uint8Array.of(1, page, 0, 0, 0, ...offsetBytes, ...payload)
  }

  it('follows the session to its new frame number and drops the old slot without inventing a gap', () => {
    const { connection, socket, output } = connect()
    socket.open()
    connection.watchPage(1)
    socket.receive(streamFrame(1, 0, [0x68, 0x69]))

    // 换位（票 reorder-stable-identity/02）：同一会话挪位后改用新页号认领，
    // 同一条连接重指——偏移接着走，不记缺口；旧页号现在属于别的页面，不理。
    connection.watchPage(2)
    socket.receive(streamFrame(1, 2, [0x58]))
    socket.receive(streamFrame(2, 2, [0x79, 0x6f]))

    expect(output).toEqual(['hi', 'yo'])
    expect(connection.stats.bytes).toBe(4)
    expect(connection.stats.frames).toBe(2)
    expect(connection.stats.gaps).toBe(0)
  })

  it('joins a character split across the re-point: the decoder is not restarted', () => {
    const { connection, socket, output } = connect()
    socket.open()
    connection.watchPage(1)
    // “中”是 E4 B8 AD：前两个字节随旧页号到，最后一个随新页号来。
    socket.receive(streamFrame(1, 0, [0xe4, 0xb8]))

    connection.watchPage(2)
    socket.receive(streamFrame(2, 2, [0xad]))

    expect(output).toEqual(['中'])
    expect(connection.stats.gaps).toBe(0)
  })

  it('sends typed bytes to the new frame number after the re-point', () => {
    const { connection, socket } = connect()
    socket.open()
    connection.watchPage(1)
    connection.watchPage(2)

    connection.send(Uint8Array.of(0x6c, 0x73, 0x0d))

    expect(socket.sentBinary()).toEqual([encodeWrite(2, Uint8Array.of(0x6c, 0x73, 0x0d))])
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
