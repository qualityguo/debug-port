// 状态栏的临时提示机制（票 18）。旧版的语义：页面发 `status_message`(消息, 毫秒)
// 信号，壳转发给 `statusBar().showMessage`——状态栏只有一个槽，新消息顶掉旧的，
// 到时自动消失。触发源（连接开、记录中、出错）由后续票接入，这里只立机制。
import type { PageInfo } from '../generated/PageInfo'

/** 状态栏的临时提示槽：单槽，新提示顶掉旧的，几秒后自动消失。 */
export class NoticeSlot {
  private timer: ReturnType<typeof setTimeout> | null = null
  private text: string | null = null
  /** 提示变化（来了新的、旧的消失）时喊一声，界面拿它渲染。 */
  onChange: (text: string | null) => void = () => {}

  /** 顶一条新提示：旧的立刻让位，这条 `durationMs` 毫秒后自己消失。 */
  show(text: string, durationMs = 3000): void {
    if (this.timer !== null) {
      clearTimeout(this.timer)
    }
    this.text = text
    this.onChange(text)
    this.timer = setTimeout(() => {
      this.timer = null
      this.text = null
      this.onChange(null)
    }, durationMs)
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
    this.onChange(null)
  }

  /** 现在挂着的提示；没有就是 null。 */
  get current(): string | null {
    return this.text
  }
}

/**
 * 连接开的反馈（票 19 把它接进提示槽）：拿上一份页面清单和这一份比，
 * 哪个页面的连接从没断/连接中走到了已打开，就报一声。其他方向（关掉、
 * 拔出报错）不在这里报——关页有自己的提示，报错归页面上显示的原因。
 */
export function connectionOpenNotices(
  before: ReadonlyArray<PageInfo>,
  after: ReadonlyArray<PageInfo>,
): string[] {
  const notices: string[] = []
  for (const page of after) {
    const was = before.find((old) => old.id === page.id)
    if (was === undefined || was.state === 'open') {
      continue
    }
    if (page.state === 'open') {
      notices.push(`「${page.title}」的连接已打开`)
    }
  }
  return notices
}
