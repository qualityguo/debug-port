// 状态栏的临时提示机制（票 18；语义与时长档 ui-polish2/02）。旧版的语义：页面发
// `status_message`(消息, 毫秒) 信号，壳转发给 `statusBar().showMessage`——状态栏
// 只有一个槽，新消息顶掉旧的，到时自动消失。触发源由后续票接入（页面自己送、
// 外壳的建/关页也送）。
//
// ui-polish2/02 起带语义档：ok（成功）/warn（警示，默认）/danger（失败）。默认
// 时长跟语义走——错误要来得及读（10 秒），成功看一眼就行（3 秒）；超长文案按
// 长度加时（多给点读完的时间，封顶 5 秒）。

/** 提示的语义档：成功的绿、提示的黄、失败的红。 */
export type NoticeTone = 'ok' | 'warn' | 'danger'

/** 缺省时长：错误 10 秒，其余 3 秒。 */
function baseDuration(tone: NoticeTone): number {
  return tone === 'danger' ? 10_000 : 3_000
}

/** 超长文案按长度加时：40 字起算，每 20 字加 1 秒，封顶多给 5 秒。 */
function lengthBonus(text: string): number {
  const extra = Math.max(0, text.length - 40)
  return Math.min(Math.ceil(extra / 20) * 1_000, 5_000)
}

/** 状态栏的临时提示槽：单槽，新提示顶掉旧的，几秒后自动消失。 */
export class NoticeSlot {
  private timer: ReturnType<typeof setTimeout> | null = null
  private text: string | null = null
  private toneValue: NoticeTone = 'warn'
  /** 提示变化（来了新的、旧的消失）时喊一声，界面拿它渲染。 */
  onChange: (text: string | null, tone: NoticeTone) => void = () => {}

  /** 顶一条新提示：旧的立刻让位，这条到时自己消失。时长缺省按语义与长度折。 */
  show(text: string, durationMs?: number, tone: NoticeTone = 'warn'): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
    }
    this.text = text
    this.toneValue = tone
    this.onChange(text, tone)
    const ms = durationMs ?? baseDuration(tone) + lengthBonus(text)
    this.timer = setTimeout(() => {
      this.timer = null
      this.text = null
      this.onChange(null, this.toneValue)
    }, ms)
  }

  /** 手动清掉：提示还没到时就没了意义（比如连接断了），不等它自己消失。 */
  clear(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.text === null) {
      return
    }
    this.text = null
    this.onChange(null, this.toneValue)
  }

  /** 现在挂着的提示；没有就是 null。 */
  get current(): string | null {
    return this.text
  }

  /** 现在挂着的语义档。 */
  get tone(): NoticeTone {
    return this.toneValue
  }
}
