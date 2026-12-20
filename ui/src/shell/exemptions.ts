// 豁免白名单面板的外壳侧状态（票 ai-operation-modes/01 评审）：清单存核心
// ——面板打开（或清完）时查一次 `list_exemptions`，清除走 `clear_exemptions`
// 后重查。外壳这份只画清单；开合不在这里——真相归弹层互斥集的 'exemptions'
// 位（shell/usePopRegistry，票 arch-deepening-2/04 起，票 05 收编进
// useApprovals 的接线），本模型的 toggle 与开合位随票 arch-deepening-2/05
// 整形退役。

/** 面板的现状：会话免问的归类标签（开合归互斥集，不在这份里）。 */
export interface ExemptionsSnapshot {
  classes: string[]
}

/** 免问清单的机。 */
export class Exemptions {
  private classes: string[] = []

  /** 现状变化（清单到手）时喊一声，界面拿它渲染。 */
  onChange: (snapshot: ExemptionsSnapshot) => void = () => {}

  /** 现在的现状。 */
  get snapshot(): ExemptionsSnapshot {
    return { classes: this.classes }
  }

  /** `list_exemptions` 的回答到手（首查、清除后的重查都走这）：换清单。 */
  set(classes: string[]): void {
    this.classes = classes
    this.onChange(this.snapshot)
  }
}
