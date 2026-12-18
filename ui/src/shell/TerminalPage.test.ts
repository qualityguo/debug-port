// 终端页的可用性接线（票 ui-availability/03）：置灰消费 usabilityOf 的判定——
// 断开/连接中「记录」开关真 disabled；串口/SSH 表单在断开与已连接都可编辑、
// 只有连接中置灰（票 panel-create-draft/02：连接段住页签「⋯」弹层，已连接
// 不再折叠成摘要——表单照常可改）；连接中记录开关置灰。在这里只看首帧渲染的
// disabled 属性（判定本身的矩阵归 usability.test.ts），交互归 e2e
// config-popup.spec / terminal.spec。环境是 node（vite.config.ts），用
// react-dom/server 的 renderToString 只看首帧。
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { TerminalPage } from './TerminalPage'
import { controlTag } from './testHelpers'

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

  it('open：已连接时表单照常可改（票 panel-create-draft/02）——不折叠成摘要，记录开关可点；connecting 保持表单态、参数与脚部按钮置灰', () => {
    const open = renderPage({ state: 'open' })
    // 不折叠（sr-side-groups/03 / ui-polish2/03 的「打开后收成摘要」在页签
    // 「⋯」弹层里退役）：模式/设备在场而且可编辑，记录开关可用。
    for (const cls of ['term-mode', 'term-port']) {
      expect(controlTag(open, cls), `open 态 ${cls} 应在场`).not.toBe('')
      expect(controlTag(open, cls), `open 态 ${cls} 应可编辑`).not.toMatch(/\sdisabled[=\s/>]/)
    }
    expect(open).not.toContain('term-summary')
    expect(open).toContain('term-state')
    expect(controlTag(open, 'term-record-toggle')).not.toMatch(/\sdisabled[=\s/>]/)
    // 连接中照旧：表单不收起，参数置灰，脚部按钮置灰，记录开关置灰。
    const connecting = renderPage({ state: 'connecting' })
    expect(controlTag(connecting, 'term-record-toggle')).toMatch(/\sdisabled[=\s/>]/)
    expect(controlTag(connecting, 'term-port'), 'connecting 态表单同样在场').not.toBe('')
    expect(controlTag(connecting, 'term-mode')).toMatch(/\sdisabled[=\s/>]/)
    expect(controlTag(connecting, 'term-open')).toMatch(/\sdisabled[=\s/>]/)
  })

  it('断开遮罩与「未连接」药丸照旧在（票 ui-polish/04 的成果不动）', () => {
    const html = renderPage()
    expect(html).toContain('terminal-offline-pill')
    expect(html).toContain('未连接')
  })

  it('左栏退役（票 config-popup/02）：连接段现住页签「⋯」弹层，页面正文没有 term-side aside', () => {
    const html = renderPage()
    // 左栏 aside 退役（e2e 同款断言钉两页）：term-side 不许回来；连接控件
    // 原样在场（renderToString 不认 portal，单测环境位内直渲染同一段 JSX）。
    expect(html).not.toContain('<aside')
    expect(html).not.toContain('term-side')
    for (const cls of ['term-mode', 'term-port', 'term-open']) {
      expect(controlTag(html, cls), cls).not.toBe('')
    }
  })
})

/** 连接段（从 section 开头到收尾）整段。 */
const connGroupOf = (html: string): string => {
  const start = html.indexOf('<section class="term-conn"')
  expect(start, '连接分组 section 缺了').toBeGreaterThan(0)
  return html.slice(start, html.indexOf('</section>', start))
}

/** 连接段脚部里的按钮文字（按文档序）。 */
const footButtonTexts = (html: string): string[] => {
  const footer = connGroupOf(html).slice(connGroupOf(html).indexOf('term-conn-footer'))
  return [...footer.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((match) => match[1]!)
}

describe('终端页连接弹层的头部与脚部（票 panel-create-draft/02：状态药丸 + 参数表单 + 脚部按钮）', () => {
  it('头部：状态药丸在前、跟着目标——连过给「类型 · 目标」，没连过给页名', () => {
    const open = connGroupOf(renderPage({ state: 'open', target: '/dev/ttyUSB0' }))
    const headAt = open.indexOf('class="conn-pop-head"')
    expect(headAt).toBeGreaterThan(0)
    // 头部到第一行表单（label.term-row）为止（药丸自己是 div，不能按 </div> 切）。
    const head = open.slice(headAt, open.indexOf('<label class="term-row"', headAt))
    expect(head).toContain('term-state state-pill state-pill-open')
    expect(head.replace(/<!-- -->/g, '')).toContain('串口 · /dev/ttyUSB0')
    // 头 → 表单 → 脚部，按这个顺序。
    expect(headAt).toBeLessThan(open.indexOf('class="term-mode"'))
    expect(open.indexOf('class="term-mode"')).toBeLessThan(open.indexOf('term-conn-footer'))
    const closed = connGroupOf(renderPage())
    const closedHead = closed.slice(
      closed.indexOf('class="conn-pop-head"'),
      closed.indexOf('<label class="term-row"'),
    )
    expect(closedHead).toContain('state-pill-closed')
    expect(closedHead).toContain('终端 1')
  })

  it('脚部按钮三态：未连接只有「连接」；已连接「断开连接」（首帧没改动，不出「按新参数重连」）；连接中置灰', () => {
    const closed = renderPage()
    expect(footButtonTexts(closed)).toEqual(['连接'])
    expect(controlTag(closed, 'term-open')).toMatch(/class="term-open btn-primary"/)
    const open = renderPage({ state: 'open', target: '/dev/ttyUSB0' })
    expect(footButtonTexts(open)).toEqual(['断开连接'])
    expect(controlTag(open, 'term-open')).toMatch(/class="term-open btn-secondary"/)
    const connecting = renderPage({ state: 'connecting' })
    expect(footButtonTexts(connecting)).toEqual(['连接中'])
  })
})

describe('表单从核心的目标播种（票 panel-create-draft/02：弹层管的得是这页真正的连接）', () => {
  it('串口页：设备显示核心报的设备路径', () => {
    expect(renderPage({ conn_type: 'serial', target: '/dev/ttyUSB0' })).toContain(
      '/dev/ttyUSB0</span>',
    )
  })

  it('SSH 页：主机/端口/用户从目标拆回来（`ssh://user@host:port`），密码仍是空的', () => {
    const ssh = renderPage({ conn_type: 'ssh', target: 'ssh://dev@10.0.0.5:2222' })
    expect(controlTag(ssh, 'term-mode')).toContain('class="term-mode"')
    expect(rowControlTag(ssh, '主机')).toContain('value="10.0.0.5"')
    expect(rowControlTag(ssh, '端口')).toContain('value="2222"')
    expect(rowControlTag(ssh, '用户')).toContain('value="dev"')
    expect(rowControlTag(ssh, '密码')).toContain('value=""')
  })

  it('没连过的 SSH 目标（空）照旧是默认的 127.0.0.1 / 22 / root', () => {
    const ssh = renderPage({ conn_type: 'ssh' })
    expect(rowControlTag(ssh, '主机')).toContain('value="127.0.0.1"')
    expect(rowControlTag(ssh, '端口')).toContain('value="22"')
    expect(rowControlTag(ssh, '用户')).toContain('value="root"')
  })
})
