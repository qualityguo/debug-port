// useEchoHighlight 的用例（票 arch-deepening/02，spec 决定 7）：空闲编排的
// 「流停 150ms 冲半截回显」从 e2e 退役成 vitest 一条用例（假时钟可注入），
// 色源注入后测试里不碰 CSS 变量。
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EchoHighlight } from './echoHighlight'

describe('EchoHighlight', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('流停 150ms 把攒着的半截原样冲上屏，不押着不染色（spec 决定 7）', () => {
    const flushed: string[] = []
    let now = 1000
    const highlight = new EchoHighlight({
      onFlush: (text) => flushed.push(text),
      now: () => now,
      sgr: () => '36',
    })
    highlight.setPending('echo-me')
    // 半截命中：攒着不交，返回串里没有它。
    expect(highlight.feed('echo-')).toBe('')
    expect(flushed).toEqual([])
    // 流停 150ms：空闲定时器把攒着的半截原样放行（不包色——匹配没凑齐）。
    vi.advanceTimersByTime(150)
    expect(flushed).toEqual(['echo-'])
    // 冲完匹配状态清干净：剩下的字节原样过，不再对着旧目标染色。
    now += 1000
    expect(highlight.feed('me')).toBe('me')
  })

  it('流没停就等：空闲定时器跟着每次 feed 重摆，窗口内凑齐整段染色', () => {
    const flushed: string[] = []
    let now = 0
    const highlight = new EchoHighlight({
      onFlush: (text) => flushed.push(text),
      now: () => now,
      sgr: () => '36',
    })
    highlight.setPending('ok')
    expect(highlight.feed('o')).toBe('')
    vi.advanceTimersByTime(100) // 没到 150：不动
    expect(flushed).toEqual([])
    now += 100
    // 凑齐的那拍整段包色（色源注入的档），空闲冲刷无事可做。
    expect(highlight.feed('k')).toBe('\x1b[36mok\x1b[39m')
    vi.advanceTimersByTime(150)
    expect(flushed).toEqual([])
  })

  it('reset（清屏）把待匹配与空闲定时器一起丢掉，冲刷不再开火', () => {
    const flushed: string[] = []
    const highlight = new EchoHighlight({
      onFlush: (text) => flushed.push(text),
      now: () => 0,
      sgr: () => '36',
    })
    highlight.setPending('abc')
    highlight.feed('a')
    highlight.reset()
    vi.advanceTimersByTime(150)
    expect(flushed).toEqual([])
    expect(highlight.feed('bc')).toBe('bc')
  })

  it('dispose 之后空闲冲刷不再开火（卸载后不碰终端）', () => {
    const flushed: string[] = []
    const highlight = new EchoHighlight({
      onFlush: (text) => flushed.push(text),
      now: () => 0,
      sgr: () => '36',
    })
    highlight.setPending('abc')
    highlight.feed('a')
    highlight.dispose()
    vi.advanceTimersByTime(150)
    expect(flushed).toEqual([])
  })
})
