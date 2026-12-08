// tabs 折算（票 19）：外壳写回设置的三个键、重启后的初始选中。
import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { initialSelectedIndex, tabsFor } from './tabs'

function page(id: string, title: string, plugin: string): PageInfo {
  return {
    id,
    title,
    plugin,
    connected: false,
    conn_type: 'serial',
    target: '',
    charset: 'gbk',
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

describe('tabsFor', () => {
  it('folds the page list into the three tab keys, in order', () => {
    const pages = [page('gui:0', '收发', 'send_receive'), page('gui:1', '终端', 'terminal')]
    expect(tabsFor(pages, 1)).toEqual({
      keys: ['send_receive', 'terminal'],
      titles: ['收发', '终端'],
      current: 1,
    })
  })

  it('folds an empty shell into empty keys, so a restart restores the empty shell', () => {
    expect(tabsFor([], -1)).toEqual({ keys: [], titles: [], current: 0 })
  })

  it('clamps the selected index into the list before writing it back', () => {
    const pages = [page('gui:0', '收发', 'send_receive')]
    expect(tabsFor(pages, 5).current).toBe(0)
    expect(tabsFor(pages, -1).current).toBe(0)
  })
})

describe('initialSelectedIndex', () => {
  it('lands the remembered current onto the rebuilt pages', () => {
    const pages = [page('gui:0', '收发', 'send_receive'), page('gui:1', '终端', 'terminal')]
    expect(initialSelectedIndex(pages, { keys: [], titles: [], current: 1 })).toBe(1)
  })

  it('falls back to the first page when the remembered index is out of range', () => {
    const pages = [page('gui:0', '收发', 'send_receive')]
    expect(initialSelectedIndex(pages, { keys: [], titles: [], current: 3 })).toBe(0)
    expect(initialSelectedIndex([], { keys: [], titles: [], current: 0 })).toBe(0)
  })
})
