// 豁免白名单面板的外壳侧状态（票 ai-operation-modes/01 评审）：清单存核心
// ——面板打开（或清完）时查一次 `list_exemptions`，清除走 `clear_exemptions`
// 后重查。外壳这份只画：开合与当前清单，核心没有对应事件，跟着查询走。

/** 面板的现状：开合加会话免问的归类标签。 */
export interface ExemptionsSnapshot {
  open: boolean
  classes: string[]
}

/** 面板开合与清单的机（审批框里那格）。 */
export class Exemptions {
  private open = false
  private classes: string[] = []

  /** 现状变化（开合、清单到手）时喊一声，界面拿它渲染。 */
  onChange: (snapshot: ExemptionsSnapshot) => void = () => {}

  /** 现在的现状。 */
  get snapshot(): ExemptionsSnapshot {
    return { open: this.open, classes: this.classes }
  }

  /** 点了开合钮：翻一下并喊一声。清单不动，打开后界面去查。 */
  toggle(): void {
    this.open = !this.open
    this.emit()
  }

  /** `list_exemptions` 的回答到手（首查、清除后的重查都走这）：换清单。
   *  开合状态不动。 */
  set(classes: string[]): void {
    this.classes = classes
    this.emit()
  }

  /** 只动画面：喊一声。 */
  private emit(): void {
    this.onChange(this.snapshot)
  }
}
