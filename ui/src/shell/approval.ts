// 审批框的外壳侧状态（票 ai-operation-modes/01）。单据存核心：外壳连上时查
// 一次现状（`list_pending_approvals`），之后只听 `approval_pending` /
// `approval_resolved` 事件跟着走——多标签/多外壳天然一致。框上的三选
// （放行一次 / 本会话此类免问 / 拒绝）都只把 `resolve_approval` 发给核心，
// 单据以核心的结果事件收起，外壳不自己猜。

/** 挂着的审批单（`PendingApprovalInfo` 生成物的子集形状，票 01）。 */
export interface PendingApproval {
  request: number
  page: number
  /** 写的原文（hex 发送是带空格的 HEX 展示）。 */
  text: string
  is_hex: boolean
  /** 同类豁免的归类标签。 */
  class: string
  /** 黑名单警示行（命中才有）。 */
  danger: string | null
  /** AI 申报的意图（票 ai-operation-modes/02）：send 的 intent 原样透传，缺省缺席。 */
  intent?: string | null
}

/** 审批框三选（票 01）。 */
export type ApprovalChoice = 'allow-once' | 'allow-class' | 'deny'

/** 一键化（票 01 评审）：框开着时的键盘批准——y/Enter 批准，Esc/n 拒绝，
 *  别的键不认。认不出的键给 null，界面就不动作。 */
export const keyToChoice = (key: string): ApprovalChoice | null => {
  if (key === 'Enter' || key.toLowerCase() === 'y') {
    return 'allow-once'
  }
  if (key === 'Escape' || key.toLowerCase() === 'n') {
    return 'deny'
  }
  return null
}

export class ApprovalGate {
  /** 现在挂着还没批的单据（界面照它画框）。 */
  private items: PendingApproval[] = []
  /** 现状变化（初值、事件）时喊一声，界面拿它渲染。 */
  onChange: (items: PendingApproval[]) => void = () => {}

  /** 现在挂着的单据。 */
  get pending(): PendingApproval[] {
    return this.items
  }

  /** 连上时查到的现状（`list_pending_approvals` 的回答），从这起算。 */
  init(items: PendingApproval[]): void {
    this.replace(items)
  }

  /** `approval_pending` 事件：新的待批单，就地加上（重复的单号不入队）。 */
  followPending(info: PendingApproval): void {
    if (this.items.some((each) => each.request === info.request)) {
      return
    }
    this.replace([...this.items, info])
  }

  /** `approval_resolved` 事件：单据有了结果，收起。没见过的单号忽略。 */
  followResolved(request: number): void {
    if (!this.items.some((each) => each.request === request)) {
      return
    }
    this.replace(this.items.filter((each) => each.request !== request))
  }

  /** 只动画面：换掉整份清单并喊一声。 */
  private replace(items: PendingApproval[]): void {
    this.items = items
    this.onChange(items)
  }
}
