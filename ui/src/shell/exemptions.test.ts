import { describe, expect, it } from 'vitest'
import { Exemptions } from './exemptions'

// 豁免白名单面板的外壳侧状态（票 ai-operation-modes/01 评审）：清单存核心
// （list_exemptions 查、clear_exemptions 清），外壳这份只画——开合与清单。

describe('Exemptions', () => {
  it('初值：收着、空清单', () => {
    const panel = new Exemptions()
    expect(panel.snapshot).toEqual({ open: false, classes: [] })
  })

  it('toggle 开合，每次都喊一声', () => {
    const panel = new Exemptions()
    const seen: Array<{ open: boolean; classes: string[] }> = []
    panel.onChange = (snapshot) => seen.push(snapshot)

    panel.toggle()
    expect(panel.snapshot.open).toBe(true)
    panel.toggle()
    expect(panel.snapshot.open).toBe(false)
    expect(seen).toEqual([
      { open: true, classes: [] },
      { open: false, classes: [] },
    ])
  })

  it('set 换清单（核心的回答到手），开合状态不动', () => {
    const panel = new Exemptions()
    panel.toggle()
    panel.set(['uname', 'df'])
    expect(panel.snapshot).toEqual({ open: true, classes: ['uname', 'df'] })

    // 清掉一条后的重查：原样替换。
    panel.set(['uname'])
    expect(panel.snapshot.classes).toEqual(['uname'])
  })
})
