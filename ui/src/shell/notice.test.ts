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

  // ---- 语义与时长档（ui-polish2/02）：错误要来得及读，成功看一眼就行 ----

  it('语义档跟着 onChange 与 tone 走，缺省 warn', () => {
    const slot = new NoticeSlot()
    const seen: Array<[string | null, string]> = []
    slot.onChange = (text, tone) => seen.push([text, tone])

    slot.show('默认是提示黄')
    expect(slot.tone).toBe('warn')

    slot.show('成功了', undefined, 'ok')
    expect(slot.tone).toBe('ok')

    slot.clear()
    // 消失的那声带上消失前的语义档。
    expect(seen).toEqual([
      ['默认是提示黄', 'warn'],
      ['成功了', 'ok'],
      [null, 'ok'],
    ])
  })

  it('错误缺省 10 秒、成功缺省 3 秒（不给时长时按语义折）', () => {
    const slot = new NoticeSlot()
    slot.show('打开失败：Permission denied', undefined, 'danger')
    vi.advanceTimersByTime(9_999)
    expect(slot.current).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(slot.current).toBeNull()

    slot.show('已发送 8 字节', undefined, 'ok')
    vi.advanceTimersByTime(2_999)
    expect(slot.current).not.toBeNull()
    vi.advanceTimersByTime(1)
    expect(slot.current).toBeNull()
  })

  it('超长文案按长度加时（40 字起算，封顶多给 5 秒）', () => {
    const slot = new NoticeSlot()
    // 60 字：超出 20 字，多给 1 秒。
    const long = '错'.repeat(60)
    slot.show(long, undefined, 'danger')
    vi.advanceTimersByTime(10_999)
    expect(slot.current).toBe(long)
    vi.advanceTimersByTime(1)
    expect(slot.current).toBeNull()

    // 超长封顶：500 字也只多给 5 秒（10s + 5s = 15s）。
    const huge = '错'.repeat(500)
    slot.show(huge, undefined, 'danger')
    vi.advanceTimersByTime(14_999)
    expect(slot.current).toBe(huge)
    vi.advanceTimersByTime(1)
    expect(slot.current).toBeNull()
  })
})
