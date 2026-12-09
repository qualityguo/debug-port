import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { pageKindOf, resolveSelection } from './pageArea'

// 页面区的两个挑选规则（票 18 的骨架语义）：选哪个页面、按种类挂哪种组件。
// 标签的交互语义（新建、关闭、恢复）是票 19 的，这里只有骨架需要的最小规则。

function page(id: string, key: number, plugin: string): PageInfo {
  return {
    id,
    key,
    title: '页面',
    plugin,
    connected: false,
    conn_type: 'serial',
    target: '',
    charset: 'GBK',
    supported: [],
    state: 'closed',
    clients: [],
    rx_count: 0,
    tx_count: 0,
    send_text: '',
    recording: false,
    send_file: false,
  }
}

describe('resolveSelection', () => {
  it('falls back to the first page when nothing is selected yet', () => {
    const pages = [page('gui:0', 1, 'terminal'), page('gui:1', 2, 'send_receive')]
    expect(resolveSelection(pages, null)).toBe(1)
  })

  it('keeps the selection while the page still exists', () => {
    const pages = [page('gui:0', 1, 'terminal'), page('gui:1', 2, 'send_receive')]
    expect(resolveSelection(pages, 1)).toBe(1)
  })

  it('keeps the selection across a reorder: the id is re-numbered, the key is not (票 reorder-stable-identity/02)', () => {
    // 拖拽换位后 id 换成新位置的 gui:N，key 没换：选中的还是同一个页面。
    const after = [page('gui:0', 2, 'terminal'), page('gui:1', 1, 'send_receive')]
    expect(resolveSelection(after, 1)).toBe(1)
    expect(resolveSelection(after, 2)).toBe(2)
  })

  it('falls back to the first page when the selected page is gone', () => {
    const pages = [page('gui:0', 1, 'terminal')]
    expect(resolveSelection(pages, 3)).toBe(1)
  })

  it('is null when the shell has no pages at all', () => {
    expect(resolveSelection([], null)).toBeNull()
    expect(resolveSelection([], 1)).toBeNull()
  })
})

describe('pageKindOf', () => {
  it('routes terminal and send_receive pages by their kind', () => {
    expect(pageKindOf('terminal')).toBe('terminal')
    expect(pageKindOf('send_receive')).toBe('send_receive')
  })

  it('treats anything else as unknown (指令页不在迁移范围)', () => {
    expect(pageKindOf('protocol')).toBe('unknown')
    expect(pageKindOf('')).toBe('unknown')
  })
})
