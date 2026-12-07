import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { connectionOpenNotices, NoticeSlot } from './notice'

// 状态栏的临时提示机制（票 18）：单槽，新提示顶掉旧的，几秒后自动消失。
// 触发源（连接开、记录中、出错）由后续票接入；这里只钉机制本身。

function page(id: string, title: string, state: PageInfo['state']): PageInfo {
  return {
    id,
    title,
    plugin: 'terminal',
    connected: state === 'open',
    conn_type: 'ssh',
    target: '',
    charset: 'utf-8',
    supported: [],
    state,
    clients: [],
    rx_count: 0,
    tx_count: 0,
  }
}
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


describe('connectionOpenNotices', () => {
  it('announces a page whose connection just opened', () => {
    const before = [page('gui:0', '终端', 'closed')]
    const after = [page('gui:0', '终端', 'open')]
    expect(connectionOpenNotices(before, after)).toEqual(['「终端」的连接已打开'])
  })

  it('announces the connecting to open step the same way, and never the reverse', () => {
    const connecting = [page('gui:0', '终端', 'connecting')]
    expect(connectionOpenNotices(connecting, [page('gui:0', '终端', 'open')])).toEqual([
      '「终端」的连接已打开',
    ])
    expect(connectionOpenNotices([page('gui:0', '终端', 'open')], connecting)).toEqual([])
    expect(connectionOpenNotices([page('gui:0', '终端', 'open')], [page('gui:0', '终端', 'closed')])).toEqual([])
  })

  it('stays quiet when nothing opened, and names pages that opened later in the list', () => {
    const before = [page('gui:0', '终端', 'open'), page('gui:1', '终端 2', 'closed')]
    const after = [page('gui:0', '终端', 'open'), page('gui:1', '终端 2', 'open')]
    expect(connectionOpenNotices(before, after)).toEqual(['「终端 2」的连接已打开'])
    expect(connectionOpenNotices(after, after)).toEqual([])
  })
})
