import { describe, expect, it } from 'vitest'
import { Exemptions } from './exemptions'

// 豁免白名单面板的外壳侧状态（票 ai-operation-modes/01 评审）：清单存核心
// （list_exemptions 查、clear_exemptions 清），外壳这份只画。开合的真相归
// 弹层互斥集（registry 的 'exemptions' 位，票 arch-deepening-2/04/05）——
// 本模型的 toggle/开合位随票 05 整形退役，这里只剩清单。

describe('Exemptions', () => {
  it('初值：空清单', () => {
    const panel = new Exemptions()
    expect(panel.snapshot).toEqual({ classes: [] })
  })

  it('set 换清单（核心的回答到手：首查与清除后的重查都走这），每次都喊一声', () => {
    const panel = new Exemptions()
    const seen: Array<{ classes: string[] }> = []
    panel.onChange = (snapshot) => seen.push(snapshot)

    panel.set(['uname', 'df'])
    expect(panel.snapshot).toEqual({ classes: ['uname', 'df'] })

    // 清掉一条后的重查：原样替换。
    panel.set(['uname'])
    expect(panel.snapshot.classes).toEqual(['uname'])
    expect(seen).toEqual([{ classes: ['uname', 'df'] }, { classes: ['uname'] }])
  })
})
