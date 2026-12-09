// 回显匹配（票 03，spec 决定 1）：ai_input 事件带来的原文，在随后的回显字节里
// best-effort 地找出来，命中的整段在写进 xterm 前本地包上前景色 SGR 码。
// 纯逻辑：不碰 WebSocket、不碰终端，时刻从外面喂进来。
//
// 口径（照票面）：失配（输出插屏、shell 改写）静默降级为不着色，绝不阻断
// 显示——喂进来什么文本，出去还是什么文本，差的只是命中的那段包了颜色。
// 空闲即冲（评审修复）：流停了就没有「下一拍」来判定超窗，攒着的半截会一直
// 押着。调用方每次 feed 后摆一个短空闲定时器，流停就调 `flushIdle` 把半截
// 原样放行；流没停就一直等（拆拍匹配的语义不变）。

/** 喂进来的一段回显该在多久内对上答案：超窗就放弃本次匹配（票面「如 2 秒」）。 */
const DEFAULT_WINDOW_MS = 2000
/** 匹配期间累计吞下的字符数上限：折行等夹带把预算吃满还没对上就放弃。 */
const DEFAULT_MAX_CHARS = 4096
/** 着色收尾：前景色还原成默认（只包前景，别的属性不动）。 */
const SGR_RESET = '39'
/** 认不出主题色时的兜底：标准 cyan（票面「前景色 cyan」）。 */
const FALLBACK_SGR = '36'

export interface EchoMatchOptions {
  /** 放弃前的窗口毫秒数（默认 2000，从事件到达那拍算起）。 */
  windowMs?: number
  /** 匹配期间累计吞下的字符数上限（默认 4096）。 */
  maxChars?: number
}

/**
 * 一个终端页一份（连接本来就是每页一条）。待匹配的 AI 输入只有一条：
 * 新事件覆盖旧的，AI 连发时旧的放弃。
 */
export class EchoMatcher {
  private readonly windowMs: number
  private readonly maxChars: number
  /** 待匹配的原文；null 是没有（或已放弃），一切原样放行。 */
  private target: string | null = null
  /** 事件到达的时刻，超窗从这拍算。 */
  private at = 0
  /** 命中段包的 SGR 参数（不含 CSI 与 m）。 */
  private sgr = FALLBACK_SGR
  /** 原文里下一个该对上的字符位置。 */
  private index = 0
  /** 攒着的命中段：整段包色，没凑齐前不能先写终端。 */
  private held: string[] = []
  /** 匹配期间累计吞下的字符数（含折行夹带）。 */
  private consumed = 0
  /** 覆盖/放弃那拍攒下却没处交的半截：下一拍 feed 开头原样补交，绝不丢显示。 */
  private orphan = ''

  constructor(options: EchoMatchOptions = {}) {
    this.windowMs = options.windowMs ?? DEFAULT_WINDOW_MS
    this.maxChars = options.maxChars ?? DEFAULT_MAX_CHARS
  }

  /** 记一条待匹配的 AI 输入（事件原文 + 到达时刻 + 本档颜色）。新事件覆盖旧的。 */
  setPending(text: string, at: number, sgr: string): void {
    this.orphan += this.flushHeld()
    if (text === '') {
      return
    }
    this.target = text
    this.at = at
    this.sgr = sgr
    this.index = 0
    this.held = []
    this.consumed = 0
  }

  /**
   * 进一段回显文本，返回写进 xterm 的文本：命中的整段包好颜色码，其余原样。
   * 攒着没凑齐的部分先不交（返回串里没有它），凑齐或放弃的那拍一起出去。
   */
  feed(text: string, at: number): string {
    let out = this.orphan
    this.orphan = ''
    if (this.target !== null && at - this.at >= this.windowMs) {
      out += this.flushHeld()
    }
    for (let i = 0; i < text.length; ) {
      const target = this.target
      if (target === null) {
        // 没有在匹配的：剩下的原样过去。
        out += text.slice(i)
        break
      }
      const incoming = text[i]!
      const expected = target[this.index]!
      if (incoming === expected) {
        this.held.push(incoming)
        this.index++
        this.consumed++
        i++
        if (this.index === target.length) {
          out += `\x1b[${this.sgr}m${this.held.join('')}\x1b[${SGR_RESET}m`
          this.clear()
        } else if (this.consumed >= this.maxChars) {
          out += this.flushHeld()
        }
        continue
      }
      // 折行夹带：pty 在折行点塞进来的 \r\n 不是原文的一部分，跳过接着对
      //（攒进命中段，跟着整段一起包色；预算照算，吃满上限照样放弃）。
      if (incoming === '\r' || incoming === '\n') {
        this.held.push(incoming)
        this.consumed++
        i++
        if (this.consumed >= this.maxChars) {
          out += this.flushHeld()
        }
        continue
      }
      // 失配（输出插屏、shell 改写）：整段放弃，攒下的原样吐出，绝不阻断显示。
      out += this.flushHeld()
    }
    return out
  }

  /** 清屏这类时候把待匹配丢掉：攒着的半截也不要了（屏幕都清了）。 */
  reset(): void {
    this.orphan = ''
    this.clear()
  }

  /**
   * 流停了（空闲冲刷，评审修复）：输出停了就没有「下一拍」可言，攒着的半截
   * 若一直押着就违反「绝不阻断显示」。调用方的空闲定时器在流停时调这个——
   * 攒着的（含连发覆盖留下的 orphan）原样交出，匹配状态清干净，新输出来了
   * 从头再对。没攒的就什么都不动：慢端的头一拍还归时间窗管，照常等。
   */
  flushIdle(): string {
    let out = this.orphan
    this.orphan = ''
    if (this.held.length > 0) {
      out += this.flushHeld()
    }
    return out
  }

  /** 放弃匹配：目标清掉，攒着的部分原样交还给当前输出。 */
  private flushHeld(): string {
    const plain = this.held.join('')
    this.clear()
    return plain
  }

  private clear(): void {
    this.target = null
    this.index = 0
    this.held = []
    this.consumed = 0
  }
}

/** 十六进制颜色（#rgb / #rrggbb）折成前景色 SGR 参数；认不出的按标准 cyan 兜底。 */
export function sgrFromColor(color: string): string {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim())
  if (hex === null) {
    return FALLBACK_SGR
  }
  const digits = hex[1]!
  const full =
    digits.length === 3
      ? (digits[0]! + digits[0]! + digits[1]! + digits[1]! + digits[2]! + digits[2]!)
      : digits
  const red = parseInt(full.slice(0, 2), 16)
  const green = parseInt(full.slice(2, 4), 16)
  const blue = parseInt(full.slice(4, 6), 16)
  return `38;2;${red};${green};${blue}`
}
