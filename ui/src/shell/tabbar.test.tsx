// 页签栏的渲染（票 panel-create-draft/02）：页签栏 = 页签 + 右端新建入口。每
// 个页签「[状态点] [标题] [⋯] [×]」——状态点三态、「⋯」的 aria-expanded 是票面
// Testing 点名要 vitest 钉的两样。环境是 node，renderToString 只看首帧；开关、
// 拖动、落点这些交互归 e2e（config-popup.spec / tab-shell.spec）。
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { Tabbar } from './tabbar'

const page = (overrides: Partial<PageInfo> & Pick<PageInfo, 'key' | 'title'>): PageInfo => ({
  id: `gui:${overrides.key - 1}`,
  plugin: 'send_receive',
  connected: false,
  conn_type: 'serial',
  target: '',
  charset: 'gbk',
  supported: [],
  state: 'closed',
  reason: null,
  clients: [],
  rx_count: 0,
  tx_count: 0,
  selected_path: null,
  send_text: '',
  recording: false,
  send_file: false,
  ...overrides,
})

const noop = () => {}

function renderTabbar(overrides: Partial<TabbarProps> = {}): string {
  return renderToString(
    createElement(Tabbar, {
      pages: [
        page({ key: 1, title: '收发' }),
        page({ key: 2, title: '终端', plugin: 'terminal', state: 'connecting' }),
        page({
          key: 3,
          title: '终端 2',
          plugin: 'terminal',
          state: 'open',
          conn_type: 'ssh',
          target: 'ssh://root@10.0.0.5:22',
        }),
      ],
      currentKey: 1,
      connOpenKey: null,
      newOpen: false,
      dragKey: null,
      dropKey: null,
      onSelect: noop,
      onMove: noop,
      onToggleConn: noop,
      onToggleNew: noop,
      onClose: noop,
      onDragStart: noop,
      onDragEnter: noop,
      onDragEnd: noop,
      onDrop: noop,
      ...overrides,
    }),
  )
}

/** 每个页签（div[role=tab]）的整段标记，按文档序。 */
const tabs = (html: string): string[] => {
  const out: string[] = []
  const re = /<div class="tab[^"]*" role="tab"/g
  let match: RegExpExecArray | null
  while ((match = re.exec(html)) !== null) {
    const start = match.index
    const end = html.indexOf('<div class="tab', start + 1)
    out.push(html.slice(start, end < 0 ? html.indexOf('</header>', start) : end))
  }
  return out
}

type TabbarProps = Parameters<typeof Tabbar>[0]

describe('页签栏：页签 + 右端新建入口（票 panel-create-draft/02）', () => {
  it('页签行是一组 role=tablist，页签在里面按清单次序；右端一枚「＋ 新建连接」', () => {
    const html = renderTabbar()
    expect(html.startsWith('<header class="tabbar"')).toBe(true)
    const listAt = html.indexOf('class="tab-tabs" role="tablist"')
    expect(listAt).toBeGreaterThan(0)
    expect(listAt).toBeLessThan(html.indexOf('role="tab"'))
    expect(tabs(html)).toHaveLength(3)
    // 右端入口：文字、默认收起、aria-controls 指向新建面板的 id。
    const newAt = html.indexOf('class="tab-new"')
    const entry = html.slice(html.lastIndexOf('<button', newAt), html.indexOf('＋ 新建连接</button>') + '＋ 新建连接</button>'.length)
    expect(entry).toContain('class="tab-new"')
    expect(entry).toContain('aria-expanded="false"')
    expect(entry).toContain('aria-controls="config-panel"')
    // 入口不带 tab 类名 token（.tabbar .tab 数的是页签本体），也不叫 tab-add。
    expect(/class="([^"]*)"/.exec(entry)?.[1]!.split(/\s+/)).toEqual(['tab-new'])
    expect(html).not.toContain('tab-add')
  })

  it('页签结构 [状态点] [标题] [⋯] [×]：三态各一颗点（绿=已连接、黄=连接中、灰=未连接），点不进可及名', () => {
    const [closed, connecting, opened] = tabs(renderTabbar()) as [string, string, string]
    expect(closed).toContain('<span class="tab-dot tab-dot-closed" aria-hidden="true"></span>')
    expect(connecting).toContain('<span class="tab-dot tab-dot-connecting" aria-hidden="true"></span>')
    expect(opened).toContain('<span class="tab-dot tab-dot-open" aria-hidden="true"></span>')
    for (const tab of [closed, connecting, opened]) {
      const marks = ['class="tab-dot', 'class="tab-title', 'class="tab-more"', 'class="tab-close"']
      let last = -1
      for (const mark of marks) {
        const at = tab.indexOf(mark)
        expect(at, `${mark} 应按序出现`).toBeGreaterThan(last)
        last = at
      }
    }
    // 标题照旧：连上的页签是「类型 · 目标」摘要（title 给全文），没连的是页名。
    expect(opened).toContain('title="SSH · ssh://root@10.0.0.5:22"')
    expect(closed).toContain('title="收发"')
  })

  it('「⋯」= 这一页的连接：aria-expanded 只在弹层开着的那枚上为 true，aria-controls 指向弹层；悬停提示按连接态给', () => {
    const html = renderTabbar({ connOpenKey: 2 })
    const expanded = [...html.matchAll(/<button[^>]*class="tab-more"[^>]*>/g)].map((match) => match[0])
    expect(expanded).toHaveLength(3)
    expect(expanded.map((tag) => /aria-expanded="(\w+)"/.exec(tag)?.[1])).toEqual([
      'false',
      'true',
      'false',
    ])
    for (const tag of expanded) {
      expect(tag).toContain('aria-controls="conn-pop"')
      expect(tag).toContain('aria-label="此页的连接"')
    }
    // 未连接：填参数、连接；连着/连着中：改参数、断开。
    expect(expanded[0]).toContain('title="此页的连接：填参数、连接"')
    expect(expanded[1]).toContain('title="此页的连接：改参数、断开"')
    expect(expanded[2]).toContain('title="此页的连接：改参数、断开"')
  })

  it('「＋ 新建连接」的弹层开着：入口 aria-expanded=true', () => {
    expect(renderTabbar({ newOpen: true })).toContain('class="tab-new" aria-expanded="true"')
  })

  it('选中的页签带 tab-current；× 还在页签上管关页（aria-label 认页名）', () => {
    const html = renderTabbar()
    const [current] = tabs(html)
    expect(current!.startsWith('<div class="tab tab-current"')).toBe(true)
    expect(html).toContain('aria-label="关闭 终端 2"')
  })
})
