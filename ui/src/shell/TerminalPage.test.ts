// 终端页的可用性接线（票 ui-availability/03）：置灰消费 usabilityOf 的判定——
// 断开/连接中「记录」开关真 disabled、串口/SSH 表单可编辑（配置连接的路不挡）；
// 已连接反过来（表单置灰、记录可用）。在这里只看首帧渲染的 disabled 属性
// （判定本身的矩阵归 usability.test.ts），交互归 e2e terminal.spec。环境是
// node（vite.config.ts），用 react-dom/server 的 renderToString 只看首帧。
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { TerminalPage } from './TerminalPage'

/** 首帧渲染要用的最小页面信息：串口表单的默认态（closed、未连任何东西）。 */
const page: PageInfo = {
  id: 'gui:0',
  key: 1,
  title: '终端 1',
  plugin: 'terminal',
  connected: true,
  conn_type: 'serial',
  target: '',
  charset: 'utf8',
  supported: [],
  state: 'closed',
  reason: null,
  clients: [],
  rx_count: 0,
  tx_count: 0,
  selected_path: null,
  send_text: '',
  send_file: false,
  recording: false,
}

function renderPage(overrides?: Partial<PageInfo>): string {
  return renderToString(
    createElement(TerminalPage, {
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

/** 从渲染输出里抠出带指定文字的 label 里那个控件的开始标签。 */
function rowControlTag(html: string, text: string): string {
  const start = html.indexOf(`>${text}</span>`)
  if (start < 0) {
    return ''
  }
  // 跳过 </span> 自己，找它后面的控件开始标签。
  const afterSpan = html.indexOf('</span>', start) + '</span>'.length
  const tagStart = html.indexOf('<', afterSpan)
  const tagEnd = html.indexOf('>', tagStart)
  return html.slice(tagStart, tagEnd + 1)
}

describe('终端页可用性接线（票 ui-availability/03）', () => {
  it('closed：记录开关 disabled，连接表单（模式/设备/波特率/主机）可编辑', () => {
    const html = renderPage()
    expect(controlTag(html, 'term-record-toggle')).toMatch(/\sdisabled[=\s/>]/)
    for (const cls of ['term-mode', 'term-port']) {
      expect(controlTag(html, cls), cls).not.toMatch(/\sdisabled[=\s/>]/)
    }
    expect(rowControlTag(html, '波特率'), '波特率').not.toMatch(/\sdisabled[=\s/>]/)
    // SSH 表单同一份判定（换到 ssh 模式再看一遍）。
    const ssh = renderPage({ conn_type: 'ssh' })
    expect(rowControlTag(ssh, '主机')).not.toMatch(/\sdisabled[=\s/>]/)
    expect(rowControlTag(ssh, '密码')).not.toMatch(/\sdisabled[=\s/>]/)
  })

  it('open：连接表单 disabled（串口与 SSH），记录开关可点；connecting 同 closed', () => {
    const open = renderPage({ state: 'open' })
    expect(controlTag(open, 'term-record-toggle')).not.toMatch(/\sdisabled[=\s/>]/)
    for (const cls of ['term-mode', 'term-port']) {
      expect(controlTag(open, cls), cls).toMatch(/\sdisabled[=\s/>]/)
    }
    expect(rowControlTag(open, '波特率')).toMatch(/\sdisabled[=\s/>]/)
    const sshOpen = renderPage({ state: 'open', conn_type: 'ssh' })
    expect(rowControlTag(sshOpen, '主机')).toMatch(/\sdisabled[=\s/>]/)
    expect(rowControlTag(sshOpen, '密码')).toMatch(/\sdisabled[=\s/>]/)
    // connecting 等同断开态：记录置灰、表单可编辑（过渡态不半可用）。
    const connecting = renderPage({ state: 'connecting' })
    expect(controlTag(connecting, 'term-record-toggle')).toMatch(/\sdisabled[=\s/>]/)
    expect(controlTag(connecting, 'term-port')).not.toMatch(/\sdisabled[=\s/>]/)
    expect(rowControlTag(connecting, '波特率')).not.toMatch(/\sdisabled[=\s/>]/)
  })

  it('断开遮罩与「未连接」药丸照旧在（票 ui-polish/04 的成果不动）', () => {
    const html = renderPage()
    expect(html).toContain('terminal-offline-pill')
    expect(html).toContain('未连接')
  })
})
