// 显示日志的接续状态机（票 20 起，票 reorder-stable-identity/02 抽纯钉住）：
// page_log 事件按 seq 接续；缺口不对账就丢行，所以缺口回到「未播种」并让
// 触发事件进缓冲，等 log 快照对账重来。快照盖住它之前的一切增量（核心侧
// 快照的回答排在它盖住的事件后头，同一条套接字按序到达）。

import type { CoreEvent } from '../../generated/CoreEvent'

/** page_log 事件的形状（wire/events.rs 的约定）。 */
export type PageLogEvent = Extract<CoreEvent, { event: 'page_log' }>

/** 显示日志的接续状态：播种没有、上一条 seq、播种前（对账中）攒着的事件。 */
export interface LogFeed {
  seeded: boolean
  lastSeq: number
  pending: PageLogEvent[]
}

export function emptyLogFeed(): LogFeed {
  return { seeded: false, lastSeq: 0, pending: [] }
}

/**
 * 事件进来：接得上就给增量；没播种先攒着；seq 缺口（或旧条重放）就触发对账
 * （log 重来）。触发事件本身不丢——它在缓冲里，快照取 max 时算上它。
 */
export function logFeedStep(
  feed: LogFeed,
  event: PageLogEvent,
): { kind: 'append'; text: string } | { kind: 'buffer' } | { kind: 'resync' } {
  if (!feed.seeded) {
    feed.pending.push(event)
    return { kind: 'buffer' }
  }
  if (event.seq !== feed.lastSeq + 1) {
    // 序号有缺口：对账重来（wire/events.rs 的约定）。
    feed.seeded = false
    feed.pending = [event]
    return { kind: 'resync' }
  }
  feed.lastSeq = event.seq
  return { kind: 'append', text: event.text }
}

/**
 * log 快照回来收尾：盖住缓冲里的一切增量，序号取最大（快照的回答在核心那一
 * 侧排在它盖住的事件后头），回到接续状态。
 */
export function logFeedSeed(feed: LogFeed): void {
  feed.lastSeq = feed.pending.reduce((max, event) => Math.max(max, event.seq), 0)
  feed.pending = []
  feed.seeded = true
}
