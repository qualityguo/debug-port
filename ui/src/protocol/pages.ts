// 从核心给的页面列表里挑出终端该显示的那个。
import type { PageInfo } from '../generated/PageInfo'

/**
 * 页面的 id 形如 `gui:3`，流帧和写入帧里的页号是它的后继：`gui:0` 是页号 1。
 * 方法参数从 0 编（沿用旧版 ipc.py），帧头从 1 编（0 是核心自留的），两头都不好改。
 */
export function pageNumberOf(id: string): number | null {
  const match = /^gui:(\d+)$/.exec(id)
  return match === null ? null : Number(match[1]) + 1
}

/** M0 的终端只显示一个页面：有 SSH 页就显示第一个 SSH 页，没有就显示第一个。 */
export function choosePage(pages: ReadonlyArray<PageInfo>): PageInfo | undefined {
  return pages.find((page) => page.conn_type === 'ssh') ?? pages[0]
}
