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

function renderPage(): string {
  return renderToString(
    createElement(SendReceivePage, { page, token: 't', active: true, notify: () => {} }),
  )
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
