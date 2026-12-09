// 状态栏「AI 写」toggle 的外壳侧状态（票 ai-input-visibility/05）。开关本身存
// 核心（票 04）：外壳连上时查一次初值（`get_ai_write_allowed`），之后只听
// `ai_write_changed` 事件跟着走——多标签/多外壳天然一致。点击的语义是乐观更新：
// set 还在路上按钮先翻过去，set 失败回滚并带错误文案回去给状态栏提示。
//
// 权威值（settled）只认核心给的三样：初值回答、事件、set 的成功回答。回滚回到
// 的是它而不是「翻转前的老值」——在途期间事件把权威值改了的话，失败也不把那次
// 纠正冲掉。票 04 约定值没变的 set 不广播事件，所以不会被自己触发的回声打翻。

/** 翻一次开关的抓手：把新值发给核心，回答兑现成核心确认后的值；失败就拒绝。 */
export type SendAiWrite = (allowed: boolean) => Promise<boolean>

export class AiWriteToggle {
  /** 界面现在画的值（乐观值也算数）。 */
  private value = false
  /** 最近一次核心确认过的值：回滚回到这里。 */
  private settled = false
  /** 初值到手了没：没到手按钮不画（连上才有得说）。 */
  private ready = false
  /** 现状变化（初值落定、事件跟随、乐观翻转、回滚）时喊一声，界面拿它渲染。 */
  onChange: (allowed: boolean) => void = () => {}

  /** 现在允不允许 AI 写（界面画的值）。 */
  get allowed(): boolean {
    return this.value
  }

  /** 初值到手了没：连上查过一次（或有事件来过）才算。 */
  get known(): boolean {
    return this.ready
  }

  /** 连上时查到的初值（`get_ai_write_allowed` 的回答），现状从这起算。 */
  init(allowed: boolean): void {
    this.ready = true
    this.confirm(allowed)
  }

  /** `ai_write_changed` 事件：核心确认的变化，就地更新。 */
  follow(allowed: boolean): void {
    this.ready = true
    this.confirm(allowed)
  }

  /** 点一下：乐观翻到 `!settled`，set 失败回滚。返回错误文案（成功是 null）。 */
  async toggle(send: SendAiWrite): Promise<string | null> {
    if (!this.ready) {
      return '还没连上核心'
    }
    const target = !this.settled
    this.paint(target)
    try {
      const confirmed = await send(target)
      this.settled = confirmed
      // 事件比回答先到（票 04 约定）的话界面已经在权威值上，不重复喊。
      if (confirmed !== this.value) {
        this.paint(confirmed)
      }
      return null
    } catch (error: unknown) {
      if (this.settled !== this.value) {
        this.paint(this.settled)
      }
      return error instanceof Error ? error.message : String(error)
    }
  }

  /** 核心确认：权威值落定，画面跟着走。 */
  private confirm(allowed: boolean): void {
    this.settled = allowed
    this.paint(allowed)
  }

  /** 只动画面：乐观翻转和回滚都走这里，权威值不动。 */
  private paint(allowed: boolean): void {
    this.value = allowed
    this.onChange(allowed)
  }
}
