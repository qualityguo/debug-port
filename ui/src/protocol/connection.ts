// 界面连本地接口的那一层：握手、把流帧拼成字符、调方法、接核心推来的事件。
// 终端本身不在这里。
import type { Request } from '../generated/Request'
import type { Response } from '../generated/Response'
import type { CoreEvent } from '../generated/CoreEvent'
import { decodeFrame, encodeWrite, type Page, type StreamFrame } from './frame'

export type Status = 'connecting' | 'connected' | 'disconnected'

/** 字节流走到哪了：量关卡（20 MB 无缺口、5 MB/s）就靠这几个数。 */
export class ByteStreamStats {
  /** 流帧里的负载一共多少字节。 */
  bytes = 0
  /** 到手的流帧数。 */
  frames = 0
  /** 偏移接不上的次数：每处缺口记一次，不管缺多少字节。 */
  gaps = 0
  /** 该页下一个该到的偏移；别的页不算。 */
  private nextOffset: bigint | null = null

  feed(frame: StreamFrame): void {
    if (this.nextOffset !== null && frame.offset !== this.nextOffset) {
      this.gaps++
    }
    this.nextOffset = frame.offset + BigInt(frame.data.byteLength)
    this.bytes += frame.data.byteLength
    this.frames++
  }

  /** 从第一个帧起到现在，平均每秒多少字节。 */
  throughput(started: number): number {
    const seconds = (performance.now() - started) / 1000
    return seconds > 0 ? this.bytes / seconds : 0
  }
}

/** 地址的 `#` 片段里只有令牌；界面就是从本地接口自己的地址上打开的。 */
export function readToken(fragment: string): string | null {
  const token = fragment.replace(/^#/, '')
  return token === '' ? null : token
}

type SocketFactory = (url: string) => WebSocket

/** `WebSocket.OPEN`：写死一个数，省得测的时候非得有浏览器的全局对象。 */
const SOCKET_OPEN = 1

/** 键入攒着的上限（字节）：连接没就绪时人还在敲，攒过这条线就丢新进的那块
 *  并报数。上限只为防失控增长（页面一直没选定、握手一直不来），不为省内存。 */
const WRITE_HOLD_LIMIT = 16 * 1024

export class CoreConnection {
  /** 终端收到的字符。一帧可能只有半个字符，这里给的总是拼好的。 */
  onOutput: (text: string) => void = () => {}
  onStatus: (status: Status) => void = () => {}
  /** 核心推来的事件（页面清单变化、显示日志增量）。不是方法回答。 */
  onEvent: (event: CoreEvent) => void = () => {}
  /** 核心广播的清屏帧到了（只有盯着的那页会喊）：这个页面的屏幕被清了，
   *  字节流本身不动。界面（终端页）收到就清自己的画面。 */
  onClear: (page: Page) => void = () => {}
  /** 没送出去的键入（硬断线清掉的、攒满挤掉的）报给界面，一次一报字节数
   *  ——击键无声消失是登录丢字的帮凶（票 approval-vs-typing/02），这里让它现形。 */
  onDropped: (bytes: number) => void = () => {}
  /** 盯着的页面的字节流统计；页面没选定时不动。 */
  readonly stats = new ByteStreamStats()

  private readonly socket: WebSocket
  private readonly decoder = new TextDecoder('utf-8')
  /** 这个连接盯着哪个页面的流。定了之前，页面的输出不给终端。 */
  private page: Page | null = null
  /** 盯着的页面会话的稳定 key（watchPage 必传）。流帧一律按 key 认：
   *  页号按位置编，换位窗口里旧页号上住的是别的会话，key 不符的帧直接丢。 */
  private expectedKey: number | null = null
  private nextId = 1
  /** 等着回答的调用。核心断了就都回绝。 */
  /** 握手完成前要调的方法，开着了再发。 */
  private queued: string[] = []
  /** 还没选定页面时到的流帧，选定了再倒给终端：页面的输出不等人。 */
  private early: Uint8Array[] = []
  /** 就绪前（握手没完成、页面没选定）的键入先攒着，就绪了立刻补发：击键
   *  是人在敲，迟到的总比丢了的强（票 approval-vs-typing/02）。 */
  private heldWrites: Uint8Array[] = []
  private heldWriteBytes = 0
  private readonly waiting = new Map<
    number,
    { resolve: (response: Response) => void; reject: (error: Error) => void }
  >()

  constructor(
    where: { host: string; token: string },
    makeSocket: SocketFactory = (url) => new WebSocket(url),
  ) {
    this.onStatus('connecting')
    this.socket = makeSocket(`ws://${where.host}/ws?token=${encodeURIComponent(where.token)}`)
    this.socket.binaryType = 'arraybuffer'
    this.socket.onopen = () => {
      this.onStatus('connected')
      // 握手没完成时攒下的调用，现在才发得出去。
      for (const request of this.queued.splice(0)) {
        this.socket.send(request)
      }
      // 握手没完成时攒下的键入，一并补发（页面已选定的话）。
      this.flushHeldWrites()
    }
    this.socket.onmessage = (event) => this.onMessage(event.data)
    this.socket.onclose = () => {
      this.onStatus('disconnected')
      // 攒着没发的键入随连接一起没了：数目报给界面，别无声消失。
      if (this.heldWrites.length > 0) {
        this.onDropped(this.heldWriteBytes)
        this.heldWrites = []
        this.heldWriteBytes = 0
      }
      // 核心断了，等着的调用都没有回答。
      for (const pending of this.waiting.values()) {
        pending.reject(new Error('和核心的连接断了，方法没有回答。'))
      }
      this.waiting.clear()
    }
  }

  /** 终端改看这个页面。之前到的这个页面的流帧这时才交给终端。
   *  会话的稳定 key 必传（页面信息里有）：流帧一律按 key 认——页号按位置
   *  编，换位窗口里旧页号上住的是别的会话，key 不符的帧直接丢，也认得出
   *  换位前在途、页号还编着旧位置的自己会话的帧。按页号认的旧语义已退场。 */
  watchPage(page: Page, key: number) {
    this.page = page
    this.expectedKey = key
    for (const bytes of this.early.splice(0)) {
      this.onStream(bytes)
    }
    // 页面选定了：攒着的键入这拍有处可去（套接字还握手中的话等 onopen）。
    this.flushHeldWrites()
  }

  /** 往盯着的页面里写字节，就是键入。连接没就绪（握手没完成、页面没选定）
   *  时先攒着，就绪即补发；硬断了攒不住，数目报给 onDropped——不再无声丢。 */
  send(data: Uint8Array) {
    if (this.page !== null && this.socket.readyState === SOCKET_OPEN) {
      this.socket.send(encodeWrite(this.page, data))
      return
    }
    this.holdWrite(data)
  }

  /** 键入的去处之二：CONNECTING 或页面没选定的短窗口先攒着；CLOSING/CLOSED
   *  （套接字不会自己活过来）与攒过上限的当场丢并报数。 */
  private holdWrite(data: Uint8Array) {
    if (this.socket.readyState > SOCKET_OPEN) {
      this.onDropped(data.byteLength)
      return
    }
    if (this.heldWriteBytes + data.byteLength > WRITE_HOLD_LIMIT) {
      this.onDropped(data.byteLength)
      return
    }
    this.heldWrites.push(data)
    this.heldWriteBytes += data.byteLength
  }

  /** 就绪的那一拍（握手完成、页面选定）补发攒下的键入，按人敲的次序。 */
  private flushHeldWrites() {
    if (this.page === null || this.socket.readyState !== SOCKET_OPEN) {
      return
    }
    const chunks = this.heldWrites.splice(0)
    this.heldWriteBytes = 0
    for (const chunk of chunks) {
      this.socket.send(encodeWrite(this.page, chunk))
    }
  }

  /** 调一个方法，等核心回答。核心拒绝了照常回答（`ok` 是 false）；连接断了才算没回答。 */
  call(method: string, params: Request['params']): Promise<Response> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++
      this.waiting.set(id, { resolve, reject })
      const request: Request = { id, method, params }
      const text = JSON.stringify(request)
      if (this.socket.readyState === SOCKET_OPEN) {
        this.socket.send(text)
      } else {
        this.queued.push(text)
      }
    })
  }

  close() {
    this.socket.close()
  }

  private onMessage(data: string | ArrayBuffer | ArrayBufferView) {
    if (typeof data === 'string') {
      // 不是 JSON 的文本不会是回答。
      let parsed: unknown
      try {
        parsed = JSON.parse(data) as unknown
      } catch {
        return
      }
      if (typeof parsed !== 'object' || parsed === null) {
        return
      }
      if ('event' in parsed) {
        // 不是回答的文本帧是推送事件（wire/events.rs 的约定）：带 `event` 字段。
        this.onEvent(parsed as CoreEvent)
        return
      }
      const response = parsed as Response
      if (response.id !== null) {
        this.waiting.get(response.id)?.resolve(response)
        this.waiting.delete(response.id)
      }
    } else {
      this.onStream(data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
    }
  }

  private onStream(bytes: Uint8Array) {
    let frame
    try {
      frame = decodeFrame(bytes)
    } catch {
      return
    }
    if (frame.kind !== 'stream') {
      // 清屏帧：核心里那半边的屏幕被清了（clear_screen 或换目标重开），
      // 盯着这页的外壳同步清自己的画面；别的页不理。
      if (frame.kind === 'clear' && frame.page === this.page) {
        this.onClear(frame.page)
      }
      return
    }
    if (this.page === null) {
      // 页面还没选定：先攒着，选定后按 key 过滤再倒给终端。
      this.early.push(bytes)
      return
    }
    // 流帧一律按 key 认（票 arch-deepening/05）。key 不符的帧是换位窗口里
    // 别的会话的（旧页号上新占坑的那位），直接丢——不进终端，也不碰偏移
    // 记账（stats 不记缺口）；key 相符的照收，哪怕页号还编着旧位置——那是
    // 换位前在途的自己会话的帧，偏移本来就接着走。
    if (frame.key !== this.expectedKey) {
      return
    }
    this.stats.feed(frame)
    const text = this.decoder.decode(frame.data, { stream: true })
    if (text !== '') {
      this.onOutput(text)
    }
  }
}
