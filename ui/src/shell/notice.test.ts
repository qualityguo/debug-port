import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoticeSlot } from './notice'

// 状态栏的临时提示机制（票 18）：单槽，新提示顶掉旧的，几秒后自动消失。
// 触发源（连接开、记录中、出错）由后续票接入；这里只钉机制本身。

describe('NoticeSlot', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows a message and lets it disappear after the given while', () => {
    const slot = new NoticeSlot()
    const seen: Array<string | null> = []
    slot.onChange = (text) => seen.push(text)

    slot.show('已打开 /dev/ttyUSB0 @ 115200', 3000)
    expect(slot.current).toBe('已打开 /dev/ttyUSB0 @ 115200')

    // 没到点不消失。
    vi.advanceTimersByTime(2999)
    expect(slot.current).toBe('已打开 /dev/ttyUSB0 @ 115200')

    // 到点自动消失。
    vi.advanceTimersByTime(1)
    expect(slot.current).toBeNull()
    expect(seen).toEqual(['已打开 /dev/ttyUSB0 @ 115200', null])
  })

  it('replaces the previous message instead of queueing it', () => {
    const slot = new NoticeSlot()
    const seen: Array<string | null> = []
    slot.onChange = (text) => seen.push(text)

    slot.show('先来的提示', 3000)
    slot.show('顶掉它的提示', 8000)
    expect(slot.current).toBe('顶掉它的提示')

    // 旧的 3 秒到点不动新的：新提示的定时器把旧的顶掉了。
    vi.advanceTimersByTime(3000)
    expect(slot.current).toBe('顶掉它的提示')

    vi.advanceTimersByTime(5000)
    expect(slot.current).toBeNull()
    expect(seen).toEqual(['先来的提示', '顶掉它的提示', null])
  })

  it('clears immediately when asked', () => {
    const slot = new NoticeSlot()
    slot.show('还在显示的提示', 3000)
    slot.clear()
    expect(slot.current).toBeNull()
    // 清掉之后到点也不会再喊一次「消失」。
    const seen: Array<string | null> = []
    slot.onChange = (text) => seen.push(text)
    vi.advanceTimersByTime(3000)
    expect(seen).toEqual([])
  })

  it('defaults to a few seconds when no duration is given', () => {
    const slot = new NoticeSlot()
    slot.show('没给时长的提示')
    vi.advanceTimersByTime(2999)
    expect(slot.current).toBe('没给时长的提示')
    vi.advanceTimersByTime(1)
    expect(slot.current).toBeNull()
  })
})
