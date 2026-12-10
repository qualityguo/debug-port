// 收发页的渲染接线（票 03）：波特率从自由文本框换成下拉框，与终端页同源
// （serialOptions.ts 的 BAUD_RATES，spec 决定 3 的「两页参数控件从此真正同构」）。
// vitest 环境是 node（vite.config.ts），这里用 react-dom/server 的
// renderToString 只看首帧的渲染输出——不碰 WebSocket 与交互（交互与连接归
// e2e sr.spec）。选项与默认值的期望用独立字面量，不引 serialOptions 的常量，
// 免得「常量等于自己」的恒真断言。
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../../generated/PageInfo'
import { SendReceivePage } from './SendReceivePage'

/** 首帧渲染要用的最小页面信息：串口表单的默认态（closed、未连任何东西）。 */
const page: PageInfo = {
  id: 'gui:0',
  key: 1,
  title: '收发 1',
  plugin: 'send_receive',
  connected: true,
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
}

function renderPage(overrides?: Partial<PageInfo>): string {
  return renderToString(
    createElement(SendReceivePage, {
      page: { ...page, ...overrides },
      token: 't',
      active: true,
      notify: () => {},
    }),
  )
}

/** 从渲染输出里抠出 class 对应控件的开始标签（找不到返回空串）。 */
function controlTag(html: string, className: string): string {
  const start = html.indexOf(`class="${className}"`)
  if (start < 0) {
    return ''
  }
  const tagStart = html.lastIndexOf('<', start)
  const tagEnd = html.indexOf('>', start)
  return html.slice(tagStart, tagEnd < 0 ? html.length : tagEnd + 1)
}

/** 从渲染输出里抠出 serial-baud 那个控件的整段标记。 */
function baudControl(html: string): string {
  const start = html.indexOf('class="serial-baud"')
  if (start < 0) {
    return ''
  }
  const tagStart = html.lastIndexOf('<', start)
  const end = html.indexOf('</select>', start)
  return html.slice(tagStart, end < 0 ? html.length : end)
}

/** 可用性接线（票 ui-availability/02）：置灰消费 usabilityOf 的判定——
 *  断开/连接中操作区真 disabled（发送框、记录、循环发送、清零），连接参数区
 *  保持可编辑；已连接反过来（参数区置灰、操作区亮）。在这里只看首帧渲染的
 *  disabled 属性（判定本身的矩阵归 usability.test.ts），交互归 e2e sr.spec。 */
describe('收发页可用性接线（票 ui-availability/02）', () => {
  it('closed：操作区（发送框/记录/循环发送/清零/发送按钮）disabled，连接参数区（类型选择/波特率）可编辑', () => {
    const html = renderPage()
    for (const cls of [
      'send-text',
      'opt-record',
      'opt-autosend',
      'opt-send-file',
      'clear-counters',
      'send-button',
    ]) {
      expect(controlTag(html, cls), cls).toMatch(/\sdisabled[=\s/>]/)
    }
    for (const cls of ['conn-type', 'conn-device', 'serial-baud']) {
      expect(controlTag(html, cls), cls).not.toMatch(/\sdisabled[=\s/>]/)
    }
  })

  it('open：连接参数区 disabled，操作区可编辑；connecting 同 closed', () => {
    const open = renderPage({ state: 'open' })
    for (const cls of ['conn-type', 'conn-device', 'serial-baud']) {
      expect(controlTag(open, cls), cls).toMatch(/\sdisabled[=\s/>]/)
    }
    for (const cls of [
      'send-text',
      'opt-record',
      'opt-autosend',
      'opt-send-file',
      'clear-counters',
      'send-button',
    ]) {
      expect(controlTag(open, cls), cls).not.toMatch(/\sdisabled[=\s/>]/)
    }
    const connecting = renderPage({ state: 'connecting' })
    expect(controlTag(connecting, 'send-text')).toMatch(/\sdisabled[=\s/>]/)
    expect(controlTag(connecting, 'serial-baud')).not.toMatch(/\sdisabled[=\s/>]/)
  })
})

describe('收发页波特率下拉框（票 03：与终端页同源同构，不再收自由文本）', () => {
  it('serial-baud 是 select 不是文本框；选项数值升序，默认选中 115200', () => {
    const html = renderPage()
    expect(html).not.toContain('<input class="serial-baud"')
    const control = baudControl(html)
    expect(control.startsWith('<select')).toBe(true)
    // 升序与默认值都是独立字面量（与旧版 send_receive.py 的表格对过）。
    const options = [...control.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1])
    expect(options).toEqual([
      '1200',
      '2400',
      '4800',
      '9600',
      '19200',
      '38400',
      '57600',
      '115200',
      '230400',
      '460800',
      '921600',
    ])
    expect(/<option[^>]*selected[^>]*>115200<\/option>/.test(control)).toBe(true)
  })
})
