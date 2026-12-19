// 页签栏的渲染（票 panel-create-draft/02；plus-direct-create/01 右端入口改回
// 「+」种类菜单）：页签栏 = 页签 + 右端「+」。每个页签「[状态点] [标题] [⋯] [×]」
// ——状态点三态、「⋯」的 aria-expanded、「+」菜单的两项标记是票面点名要 vitest
// 钉的几样。环境是 node，renderToString 只看首帧；开关、键盘（Esc/方向键）、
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
      menuOpen: false,
      dragKey: null,
      dropKey: null,
      onSelect: noop,
      onMove: noop,
      onToggleConn: noop,
      onToggleMenu: noop,
      onAddPage: noop,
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

describe('页签栏：页签 + 右端「+」（票 panel-create-draft/02、plus-direct-create/01）', () => {
  it('页签行是一组 role=tablist，页签在里面按清单次序；右端一枚「+」（默认收起，悬停提示/可及名照旧版「新建页面」）', () => {
    const html = renderTabbar()
    expect(html.startsWith('<header class="tabbar"')).toBe(true)
    const listAt = html.indexOf('class="tab-tabs" role="tablist"')
    expect(listAt).toBeGreaterThan(0)
    expect(listAt).toBeLessThan(html.indexOf('role="tab"'))
    expect(tabs(html)).toHaveLength(3)
    // 右端入口：文字「+」、默认收起、可及名与悬停提示是旧版的「新建页面」。
    const addAt = html.indexOf('class="tab-add"')
    expect(addAt).toBeGreaterThan(0)
    const entry = html.slice(html.lastIndexOf('<button', addAt), html.indexOf('+</button>', addAt) + '+</button>'.length)
    expect(entry).toContain('class="tab-add"')
    expect(entry).toContain('aria-expanded="false"')
    expect(entry).toContain('aria-haspopup="menu"')
    expect(entry).toContain('title="新建页面"')
    expect(entry).toContain('aria-label="新建页面"')
    // 入口不带 tab 类名 token（.tabbar .tab 数的是页签本体）；
    // 「＋ 新建连接」的旧入口（tab-new）与面板宿主（config-panel）不许回来。
    expect(/class="([^"]*)"/.exec(entry)?.[1]!.split(/\s+/)).toEqual(['tab-add'])
    expect(html).not.toContain('tab-new')
    expect(html).not.toContain('config-panel')
    // 菜单默认不渲染（关闭态没有 tab-menu 节点）。
    expect(html).not.toContain('tab-menu')
  })

  it('「+」的种类菜单开着：role=menu 两项按序「收发页」「终端页」（指令页不在迁移范围），入口 aria-expanded=true', () => {
    const html = renderTabbar({ menuOpen: true })
    expect(/class="tab-add"[^>]*aria-expanded="true"/.test(html)).toBe(true)
    const menuAt = html.indexOf('class="tab-menu" role="menu"')
    expect(menuAt).toBeGreaterThan(html.indexOf('class="tab-add"'))
    const menu = html.slice(menuAt, html.indexOf('</div>', html.indexOf('终端页', menuAt)))
    const items = [...menu.matchAll(/<button[^>]*role="menuitem"[^>]*>([^<]*)<\/button>/g)].map(
      (match) => match[1],
    )
    expect(items).toEqual(['收发页', '终端页'])
    expect(html).not.toContain('指令页')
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

  it('选中的页签带 tab-current；× 还在页签上管关页（aria-label 认页名）', () => {
    const html = renderTabbar()
    const [current] = tabs(html)
    expect(current!.startsWith('<div class="tab tab-current"')).toBe(true)
    expect(html).toContain('aria-label="关闭 终端 2"')
  })
})
