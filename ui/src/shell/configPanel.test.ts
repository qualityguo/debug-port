// 页面设置面板的首帧渲染（票 config-popup/01）：照 SendReceivePage.test.ts 的
// renderToString 先例——vitest 环境是 node，只看首帧的渲染输出，不碰 WebSocket
// 与交互（面板开合、建页、外点收起这些交互归 e2e config-popup.spec）。
// 本票只搭骨架：新建页面区 + 连接段占位，断言按票面范围钉边界——连接表单
// 不许提前进场（归票 02）。
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { ConfigPanel } from './configPanel'

/** 首帧渲染要用的最小页面信息（字段形状照 SendReceivePage.test.ts 的先例）。 */
const pageOf = (overrides?: Partial<PageInfo>): PageInfo => ({
  id: 'gui:0',
  key: 1,
  title: '收发',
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

function renderPanel(current: PageInfo | null = pageOf()): string {
  return renderToString(createElement(ConfigPanel, { current, onCreatePage: () => {} }))
}

describe('页面设置面板骨架（票 config-popup/01）', () => {
  it('顶部「新建页面」区在前：标题 + 两枚按钮；分隔线之后才是连接段（文档序）', () => {
    const html = renderPanel()
    const marks = [
      '>新建页面</',
      'class="create-grid"',
      '＋ 收发页',
      '＋ 终端页',
      'class="panel-sep"',
      'class="config-conn"',
      '>连接</',
    ]
    let last = -1
    for (const mark of marks) {
      const at = html.indexOf(mark)
      expect(at, `${mark} 应按文档序出现`).toBeGreaterThan(last)
      last = at
    }
  })

  it('连接段只是占位（票 02 迁真实表单）：没有任何连接控件，占位文案跟着当前页', () => {
    const html = renderPanel()
    // 连接控件与其余表单记号都不许在本票进场。
    for (const cls of ['conn-type', 'conn-device', 'serial-baud', 'conn-toggle', 'state-pill', 'conn-form']) {
      expect(html, `${cls} 不该在占位面板里`).not.toContain(`class="${cls}`)
    }
    // 占位报当前页名：面板内容跟随页签的可见凭证（e2e 按文案断言跟随）。
    // renderToString 会在插值文本节点间插 <!-- --> 记号，剥掉再比对（先例同）。
    const plain = (html: string) => html.replace(/<!-- -->/g, '')
    expect(plain(html)).toContain('「收发」')
    expect(plain(renderPanel(pageOf({ title: '终端 2' })))).toContain('「终端 2」')
  })

  it('没有页面时占位照实说，不冒出页面名', () => {
    const html = renderPanel(null)
    expect(html).toContain('没有页面')
    expect(html).not.toContain('「收发」')
  })
})
