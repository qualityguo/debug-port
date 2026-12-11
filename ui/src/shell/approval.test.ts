import { describe, expect, it } from 'vitest'
import { ApprovalGate, keyToChoice, type PendingApproval } from './approval'

// 审批框的外壳侧状态（票 ai-operation-modes/01）：单据存核心，外壳连上时查一次
// 现状（list_pending_approvals），之后只听 approval_pending / approval_resolved
// 事件跟着走。框上三个按钮都把 resolve_approval 发给核心，单据以核心的结果
// （回答 ok + approval_resolved 事件谁先到都一样）收起。

const item: PendingApproval = {
  request: 7,
  page: 1,
  text: 'uname -a',
  is_hex: false,
  class: 'uname',
  danger: null,
}

describe('ApprovalGate', () => {
  it('连上查一次现状，之后事件跟着走', () => {
    const gate = new ApprovalGate()
    const seen: number[] = []
    gate.onChange = (items) => seen.push(items.length)

    gate.init([item])
    expect(gate.pending.map((each) => each.request)).toEqual([7])
    expect(seen).toEqual([1])

    // 新的待批：就地加上。
    gate.followPending({ ...item, request: 8, text: 'ls' })
    expect(gate.pending.map((each) => each.request)).toEqual([7, 8])
    expect(seen).toEqual([1, 2])

    // 结果到了：单据收起（重复的结果不重复喊）。
    gate.followResolved(7)
    gate.followResolved(7)
    expect(gate.pending.map((each) => each.request)).toEqual([8])
    expect(seen).toEqual([1, 2, 1])
  })

  it('带意图的单据原样带着，缺意图的缺席（票 ai-operation-modes/02）', () => {
    const gate = new ApprovalGate()
    gate.followPending({ ...item, request: 9, intent: '确认内核版本' })
    gate.followPending({ ...item, request: 10 })
    expect(gate.pending.map((each) => each.intent)).toEqual(['确认内核版本', undefined])
  })

  it('重复的 pending 不重复入队（事件与 list 对账重叠时）', () => {
    const gate = new ApprovalGate()
    gate.init([item])
    gate.followPending(item)
    expect(gate.pending).toHaveLength(1)
  })

  it('一键化：y/Enter 批准，Esc/n 拒绝，别的键不认（票 01 评审）', () => {
    expect(keyToChoice('y')).toBe('allow-once')
    expect(keyToChoice('Y')).toBe('allow-once')
    expect(keyToChoice('Enter')).toBe('allow-once')
    expect(keyToChoice('Escape')).toBe('deny')
    expect(keyToChoice('n')).toBe('deny')
    expect(keyToChoice('N')).toBe('deny')
    // 别的键不认：框开着时人在别处敲键盘不误触。
    expect(keyToChoice('a')).toBeNull()
    expect(keyToChoice('Shift')).toBeNull()
    expect(keyToChoice('Tab')).toBeNull()
  })
})
