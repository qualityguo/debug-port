import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { pageKindOf, resolveSelection } from './pageArea'

// 页面区的两个挑选规则（票 18 的骨架语义）：选哪个页面、按种类挂哪种组件。
// 标签的交互语义（新建、关闭、恢复）是票 19 的，这里只有骨架需要的最小规则。

function page(id: string, plugin: string): PageInfo {
  return {
    id,
    key: 1,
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
    const pages = [page('gui:0', 'terminal'), page('gui:1', 'send_receive')]
    expect(resolveSelection(pages, null)).toBe('gui:0')
  })

  it('keeps the selection while the page still exists', () => {
    const pages = [page('gui:0', 'terminal'), page('gui:1', 'send_receive')]
    expect(resolveSelection(pages, 'gui:1')).toBe('gui:1')
  })

  it('falls back to the first page when the selected page is gone', () => {
    const pages = [page('gui:0', 'terminal')]
    expect(resolveSelection(pages, 'gui:3')).toBe('gui:0')
  })

  it('is null when the shell has no pages at all', () => {
    expect(resolveSelection([], null)).toBeNull()
    expect(resolveSelection([], 'gui:0')).toBeNull()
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
