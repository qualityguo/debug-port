// 显示日志的接续状态机（票 reorder-stable-identity/02 从 SendReceivePage 抽纯）：
// page_log 事件按 seq 接续；缺口不对账就丢行，所以缺口回到「未播种」并让触发
// 事件进缓冲，等 log 快照对账重来。快照盖住它之前的一切增量（核心侧快照的
// 回答排在它盖住的事件后头，同一条套接字按序到达）。换位重指（同票）后页号
// 过滤翻新，窗口里被滤掉的增量同样以缺口现形、走同一条对账路——现状不受影响。
import { describe, expect, it } from 'vitest'
import type { CoreEvent } from '../../generated/CoreEvent'
import { emptyLogFeed, logFeedSeed, logFeedStep, type PageLogEvent } from './logFeed'

function logEvent(seq: number, text: string): PageLogEvent {
  return { event: 'page_log', page: 1, seq, text } as Extract<
    CoreEvent,
    { event: 'page_log' }
  >
}

describe('logFeedStep', () => {
  it('appends events that continue the sequence', () => {
    const feed = emptyLogFeed()
    logFeedSeed(feed)
    feed.lastSeq = 4

    expect(logFeedStep(feed, logEvent(5, '[RX]a\n'))).toEqual({ kind: 'append', text: '[RX]a\n' })
    expect(logFeedStep(feed, logEvent(6, '[RX]b\n'))).toEqual({ kind: 'append', text: '[RX]b\n' })
    expect(feed.lastSeq).toBe(6)
  })

  it('buffers events that arrive before the seed', () => {
    const feed = emptyLogFeed()
    expect(logFeedStep(feed, logEvent(1, '[RX]a\n'))).toEqual({ kind: 'buffer' })
    expect(logFeedStep(feed, logEvent(2, '[RX]b\n'))).toEqual({ kind: 'buffer' })
    expect(feed.pending).toHaveLength(2)
    expect(feed.seeded).toBe(false)
  })

  it('calls for a resync on a sequence gap and keeps the triggering event buffered', () => {
    const feed = emptyLogFeed()
    logFeedSeed(feed)
    feed.lastSeq = 4

    expect(logFeedStep(feed, logEvent(7, '[RX]x\n'))).toEqual({ kind: 'resync' })
    // 缺口触发的对账不能把触发事件本身弄丢：它在缓冲里，快照取 max 时算上。
    expect(feed.seeded).toBe(false)
    expect(feed.pending).toEqual([logEvent(7, '[RX]x\n')])
  })

  it('calls for a resync on a stale or replayed sequence too', () => {
    const feed = emptyLogFeed()
    logFeedSeed(feed)
    feed.lastSeq = 4

    expect(logFeedStep(feed, logEvent(4, '[RX]again\n'))).toEqual({ kind: 'resync' })
  })

  it('seeds past everything buffered: snapshot wins, sequence resumes from the max', () => {
    const feed = emptyLogFeed()
    logFeedStep(feed, logEvent(3, '[RX]a\n'))
    logFeedStep(feed, logEvent(4, '[RX]b\n'))

    logFeedSeed(feed)
    expect(feed.seeded).toBe(true)
    expect(feed.pending).toEqual([])
    expect(feed.lastSeq).toBe(4)

    expect(logFeedStep(feed, logEvent(5, '[RX]c\n'))).toEqual({ kind: 'append', text: '[RX]c\n' })
  })

  it('re-converges after a reorder-shaped gap: resync, seed, continue', () => {
    // 换位窗口（页号过滤翻新前）被滤掉的增量，在下一个认得的事件上现形为缺口，
    // 对账重来后接续——钉住「log 对账现状不受影响」。
    const feed = emptyLogFeed()
    logFeedSeed(feed)
    feed.lastSeq = 9

    expect(logFeedStep(feed, logEvent(12, '[RX]lost window\n'))).toEqual({ kind: 'resync' })
    logFeedSeed(feed)
    expect(feed.lastSeq).toBe(12)
    expect(logFeedStep(feed, logEvent(13, '[RX]next\n'))).toEqual({
      kind: 'append',
      text: '[RX]next\n',
    })
  })
})
