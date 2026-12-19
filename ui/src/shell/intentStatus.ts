// 意图状态行的聚合（票 ai-operation-modes/02）：ai_input 事件流进来，状态行
// 要的三个答案从这出——当前意图（无则状态行画空提示）、下一条意图来了替换、
// 点开看到的近期带意图标记的命令历史。纯逻辑不碰 React，界面上就是一行字。
//
// 边界（票面立此存照）：不做侧栏/时间线/进度——历史只为「点开」这一个动作
// 服务，容量收在这一个小常数上。

/** 历史容量：点开看的是「近期」，不是全量流水。 */
export const HISTORY_CAP = 20

/** 一条带意图标记的命令：审批框/历史里「意图 + 命令原文」成对出现。 */
export interface IntentEntry {
  intent: string
  text: string
}

/** 与 wire 的 ai_input 事件同形（intent 可缺，核心只透传）。 */
export interface AiInputLike {
  text: string
  intent?: string
}

/** 一个终端页一份：意图状态与近期历史，纯逻辑不碰 React。 */
export class IntentStatus {
  /** 现在显示的意图。null = 从没申报过，状态行画空提示（「🤖 正在做：」
      空着、不可点，2026-12-19 用户口径）。 */
  private current: string | null = null
  private readonly history: IntentEntry[] = []

  /** 现在正在做的意图；null 是「画空提示」的记号，别拿空串顶。 */
  get active(): string | null {
    return this.current
  }

  /** 近期带意图标记的命令，按到达序；点开状态行时展开的就是这份。 */
  get entries(): readonly IntentEntry[] {
    return this.history
  }

  /** ai_input 事件进来：带意图才动状态（替换）并记历史，缺的不碰上一条。 */
  follow(event: AiInputLike): void {
    const intent = event.intent?.trim()
    if (!intent) {
      return
    }
    this.current = intent
    this.history.push({ intent, text: event.text })
    if (this.history.length > HISTORY_CAP) {
      this.history.shift()
    }
  }
}
