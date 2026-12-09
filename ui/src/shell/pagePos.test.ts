// 位置现查现用（票 reorder-stable-identity/02）：外壳只认稳定 key，位置引用
// 每次从最新清单里查。口径：换位跟随、前后增删挪号、页面被关、key 不在清单。
import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { pageOfKey } from './pagePos'

function page(id: string, key: number, plugin = 'terminal'): PageInfo {
  return {
    id,
    key,
    title: '终端',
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

describe('pageOfKey', () => {
  it('claims the page by its stable key wherever it currently sits', () => {
    const pages = [page('gui:0', 1, 'send_receive'), page('gui:1', 2)]
    expect(pageOfKey(pages, 2)?.id).toBe('gui:1')
    expect(pageOfKey(pages, 2)?.key).toBe(2)
  })

  it('follows the page to its new slot after a reorder', () => {
    // 拖拽换位：同一份 key 认回同一个会话，位置引用按新清单现编。
    const before = [page('gui:0', 1), page('gui:1', 2)]
    expect(pageOfKey(before, 2)?.id).toBe('gui:1')
    const after = [page('gui:0', 2), page('gui:1', 1)]
    expect(pageOfKey(after, 2)?.id).toBe('gui:0')
    expect(pageOfKey(after, 1)?.id).toBe('gui:1')
  })

  it('re-numbers the position as pages come and go around it, key unmoved', () => {
    // 前面插一页：我的 gui:N 往后挪；前面关掉一页：往前挪。key 不动。
    const grown = [page('gui:0', 3, 'send_receive'), page('gui:1', 1)]
    expect(pageOfKey(grown, 1)?.id).toBe('gui:1')
    const shrunk = [page('gui:0', 1)]
    expect(pageOfKey(shrunk, 1)?.id).toBe('gui:0')
  })

  it('keeps resolving a page whose connection closed while it stays in the list', () => {
    // 关的是连接（state closed），页面还在清单里：身份照样认领——重连不改号。
    const pages = [{ ...page('gui:0', 1), state: 'closed' as const }]
    expect(pageOfKey(pages, 1)?.id).toBe('gui:0')
  })

  it('gives null when the key is not in the list (page closed away, or not yet known)', () => {
    expect(pageOfKey([page('gui:0', 1)], 9)).toBeNull()
  })

  it('gives null for an empty list (out of range by construction)', () => {
    expect(pageOfKey([], 1)).toBeNull()
  })
})
