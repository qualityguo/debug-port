// 意图状态行的聚合（票 ai-operation-modes/02）：ai_input 事件流进来，状态行
// 要的三个答案从这出——当前意图（无则不显示不留空行）、下一条意图来了替换、
// 点开看到的近期带意图标记的命令历史。纯逻辑不碰 React，界面上就是一行字。
import { describe, expect, it } from 'vitest'
import { HISTORY_CAP, IntentStatus } from './intentStatus'

describe('IntentStatus', () => {
  it('带意图的事件成为当前意图；没有意图前不显示不留空行', () => {
    const status = new IntentStatus()
    // 从没申报过：状态行不显示（null 的意思是「别渲染这一行」）。
    expect(status.active).toBeNull()
    expect(status.entries).toEqual([])

    status.follow({ text: 'ls', intent: '确认目录结构' })
    expect(status.active).toBe('确认目录结构')
    expect(status.entries).toEqual([{ intent: '确认目录结构', text: 'ls' }])
  })

  it('缺意图的事件不改状态行：命令照常进终端，上一条意图保持', () => {
    const status = new IntentStatus()
    status.follow({ text: 'ls', intent: '确认目录结构' })
    status.follow({ text: 'cat foo' })
    expect(status.active).toBe('确认目录结构')
    // 历史也不收：它只收带意图标记的命令。
    expect(status.entries).toEqual([{ intent: '确认目录结构', text: 'ls' }])
  })

  it('下一条意图到来时替换当前意图，历史按序留下', () => {
    const status = new IntentStatus()
    status.follow({ text: 'ls', intent: '确认目录结构' })
    status.follow({ text: 'ps', intent: '看进程' })
    expect(status.active).toBe('看进程')
    expect(status.entries).toEqual([
      { intent: '确认目录结构', text: 'ls' },
      { intent: '看进程', text: 'ps' },
    ])
  })

  it('空白意图按没申报算：状态行与历史都不动', () => {
    const status = new IntentStatus()
    status.follow({ text: 'ls', intent: '确认目录结构' })
    status.follow({ text: 'pwd', intent: '   ' })
    expect(status.active).toBe('确认目录结构')
    expect(status.entries).toHaveLength(1)
  })

  it(`历史只留最近 ${HISTORY_CAP} 条：早的被挤出去，当前意图不受影响`, () => {
    const status = new IntentStatus()
    for (let i = 0; i < HISTORY_CAP + 3; i += 1) {
      status.follow({ text: `cmd-${i}`, intent: `意图-${i}` })
    }
    expect(status.active).toBe(`意图-${HISTORY_CAP + 2}`)
    expect(status.entries).toHaveLength(HISTORY_CAP)
    expect(status.entries[0]).toEqual({ intent: `意图-3`, text: 'cmd-3' })
    expect(status.entries.at(-1)).toEqual({
      intent: `意图-${HISTORY_CAP + 2}`,
      text: `cmd-${HISTORY_CAP + 2}`,
    })
  })
})
