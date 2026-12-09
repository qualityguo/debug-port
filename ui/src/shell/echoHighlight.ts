// AI 回显高亮的编排 hook（票 arch-deepening/02，spec 决定 7）：EchoMatcher
// 的空闲编排（喂后重摆定时器、流停 150ms 冲半截）收拢到一处，终端页经
// useEchoHighlight 挂接。它是终端页差异化行为，作为骨架挂接的独立 hook 存在，
// 不进 usePageShell 本体。
//
// 两个可注入的缝（spec 决定 7 的验收）：
// - 假时钟可注入：时刻从 `now` 来（默认 Date.now），空闲定时器就是
//   setTimeout——vitest 用 vi.useFakeTimers 就能拨 150ms 断言「流停冲半截」，
//   不再依赖 e2e。
// - 色源注入：`sgr` 在待匹配记下的那拍取一次 SGR 档（默认读主题的 --ai-echo
//   变量折成 SGR）。CSS 变量的读取待在 hook 里，组件事件路径里不再碰它；
//   界面中途切主题，下一拍事件就用上新档（原语义不变）。
import { useRef } from 'react'
import { EchoMatcher, sgrFromColor } from './echoMatch'

// 回显匹配的空闲冲刷（票 03 评审修复）：输出停了 150 毫秒就把攒着的半截
// 原样上屏——量级取与合并窗口同档的短空闲，比人眼的等待感短，比拆拍间隙
// （同拍连发的两 chunk 间隔）宽。
export const ECHO_IDLE_MS = 150

export interface EchoHighlightOptions {
  /** 空闲冲出来的半截交给谁上屏（终端页给 terminal.write）。 */
  onFlush: (text: string) => void
  /** 空闲冲刷的毫秒数（默认 150）。 */
  idleMs?: number
  /** 时刻来源（默认 Date.now），喂给 EchoMatcher 的时间窗与空闲编排。 */
  now?: () => number
  /** 色源：待匹配记下时取一次 SGR 参数（默认读主题 --ai-echo 折 SGR）。 */
  sgr?: () => string
}

/** 一个终端页一份：EchoMatcher 加空闲定时器的编排，纯逻辑不碰 React。 */
export class EchoHighlight {
  private readonly matcher = new EchoMatcher()
  private readonly idleMs: number
  private readonly now: () => number
  private readonly sgr: () => string
  private readonly onFlush: (text: string) => void
  private idle: ReturnType<typeof setTimeout> | null = null

  constructor(options: EchoHighlightOptions) {
    this.onFlush = options.onFlush
    this.idleMs = options.idleMs ?? ECHO_IDLE_MS
    this.now = options.now ?? (() => Date.now())
    this.sgr = options.sgr ?? defaultSgr
  }

  /** 记一条待匹配的 AI 输入：时刻与颜色档在这里取（新事件覆盖旧的）。 */
  setPending(text: string): void {
    this.matcher.setPending(text, this.now(), this.sgr())
  }

  /**
   * 进一段回显，返回写进 xterm 的文本（命中的整段包好色，其余原样）。
   * 每次 feed 后重摆空闲定时器：流停 idleMs 就把攒着的半截经 onFlush 原样
   * 交出——超窗只在下一拍判定的话，流停了半截会一直押着（评审修复）。
   */
  feed(text: string): string {
    this.armIdle()
    return this.matcher.feed(text, this.now())
  }

  /** 清屏这类时候把待匹配丢掉：屏幕都清了，空闲定时器一并收掉。 */
  reset(): void {
    this.dropIdle()
    this.matcher.reset()
  }

  /** 卸载时收定时器：冲刷不再开火，不碰已 dispose 的终端。 */
  dispose(): void {
    this.dropIdle()
  }

  private armIdle(): void {
    this.dropIdle()
    this.idle = setTimeout(() => {
      this.idle = null
      const rest = this.matcher.flushIdle()
      if (rest !== '') {
        this.onFlush(rest)
      }
    }, this.idleMs)
  }

  private dropIdle(): void {
    if (this.idle !== null) {
      clearTimeout(this.idle)
      this.idle = null
    }
  }
}

/** 当前生效主题的 AI 回显色折成 SGR 参数：档配在 App.css 的主题变量块
 *  （--ai-echo，深浅各一档，themeCss 的检查管覆盖）。读取待在 hook 的
 *  色源缝里，组件事件路径里没有 CSS 变量读取。 */
function defaultSgr(): string {
  const color = getComputedStyle(document.documentElement).getPropertyValue('--ai-echo')
  return sgrFromColor(color)
}

/** 终端页挂接点：一份 EchoHighlight 挂一次，卸载时收空闲定时器。 */
export function useEchoHighlight(options: EchoHighlightOptions): EchoHighlight {
  const highlightRef = useRef<EchoHighlight | null>(null)
  if (highlightRef.current === null) {
    highlightRef.current = new EchoHighlight(options)
  }
  const highlight = highlightRef.current
  useEffect(() => () => highlight.dispose(), [highlight])
  return highlight
}
