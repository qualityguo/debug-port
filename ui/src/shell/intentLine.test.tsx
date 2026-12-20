// @vitest-environment jsdom
// AI 意图行 hook 的钉子（票 arch-deepening-2/01）：ai_input 转入口的快照
// 更新、缺意图保持上一条、点开合、Esc 收浮层；组件按状态渲染空提示/按钮/
// 历史浮层。聚合语义本体在 intentStatus.test，这里钉外壳组合。
import { act, render, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { IntentLine } from './intentLine'
import { useIntentLine } from './useIntentLine'

describe('useIntentLine', () => {
  it('follow 带意图：快照更新并记历史；缺意图保持上一条', () => {
    const { result } = renderHook(() => useIntentLine())
    expect(result.current.view.active).toBe(null)
    act(() => {
      result.current.follow({ text: 'ls -la', intent: '列目录' })
    })
    expect(result.current.view.active).toBe('列目录')
    expect(result.current.view.entries).toEqual([{ intent: '列目录', text: 'ls -la' }])
    act(() => {
      result.current.follow({ text: '没有意图的输入' })
    })
    expect(result.current.view.active).toBe('列目录')
    expect(result.current.view.entries).toHaveLength(1)
  })

  it('点开合；开着时 Esc 兜底收掉', () => {
    const { result } = renderHook(() => useIntentLine())
    expect(result.current.open).toBe(false)
    act(() => {
      result.current.follow({ text: 'ls', intent: '列目录' })
    })
    act(() => result.current.toggle())
    expect(result.current.open).toBe(true)
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(result.current.open).toBe(false)
    // 别的键不收。
    act(() => result.current.toggle())
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    })
    expect(result.current.open).toBe(true)
  })
})

describe('IntentLine 组件', () => {
  it('没申报过意图：画空提示（不可点的 span）；申报了换可点按钮；开着且历史非空画浮层', () => {
    const { result } = renderHook(() => useIntentLine())
    const view = render(<IntentLine intent={result.current} />)
    expect(view.container.querySelector('.ai-intent-line-empty')).not.toBe(null)
    expect(view.container.querySelector('button.ai-intent-line')).toBe(null)

    act(() => {
      result.current.follow({ text: 'ls', intent: '列目录' })
    })
    act(() => result.current.toggle())
    view.rerender(<IntentLine intent={result.current} />)
    expect(view.container.querySelector('button.ai-intent-line')).not.toBe(null)
    expect(view.container.querySelector('.ai-intent-history')).not.toBe(null)
    expect(view.container.querySelector('.ai-intent-history code')!.textContent).toBe('ls')
  })
})
