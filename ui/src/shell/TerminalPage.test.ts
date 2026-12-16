// 终端页的可用性接线（票 ui-availability/03）：置灰消费 usabilityOf 的判定——
// 断开/连接中「记录」开关真 disabled、串口/SSH 表单只在断开可编辑（connecting
// 的 params 置灰视觉不可见——表单走摘要分支不渲染，票 sr-side-groups/03 追认）；
// 已连接反过来（表单收起、记录可用）。在这里只看首帧渲染的 disabled 属性
// （判定本身的矩阵归 usability.test.ts），交互归 e2e terminal.spec。环境是
// node（vite.config.ts），用 react-dom/server 的 renderToString 只看首帧。
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { TerminalPage } from './TerminalPage'
import { controlTag } from './testHelpers'

/** 源文本检查缝（同 themeCss.test 的先例）：读源文件做文本断言。 */
const readSrc = (name: string): string =>
  readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', name), 'utf8')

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

  it('open：连接态折叠成摘要（ui-polish2/03），记录开关可点；connecting 同 open', () => {
    const open = renderPage({ state: 'open' })
    // polish2 折叠后打开态没有表单可置灰——「表单灰」被「表单收起」替代；
    // 摘要 + 「修改（先断开）」在，记录开关可用。
    expect(controlTag(open, 'term-mode'), 'open 态表单应收起').toBe('')
    expect(open).toContain('term-state')
    expect(controlTag(open, 'term-open')).not.toBe('')
    expect(controlTag(open, 'term-record-toggle')).not.toMatch(/\sdisabled[=\s/>]/)
    // connecting 也不展开表单，记录开关置灰（过渡态不半可用）。
    const connecting = renderPage({ state: 'connecting' })
    expect(controlTag(connecting, 'term-record-toggle')).toMatch(/\sdisabled[=\s/>]/)
    expect(controlTag(connecting, 'term-port'), 'connecting 态表单同样收起').toBe('')
    // 表单只在配置态渲染，届时连接参数恒可编辑（usability.params 的 disabled
    // 接线保留在 JSX 上作为不变量，配置态永不触发）。
    expect(readSrc('shell/TerminalPage.tsx')).toMatch(      /className="term-mode"[\s\S]{0,200}disabled=\{!usability\.params\}/,
    )
  })
  it('断开遮罩与「未连接」药丸照旧在（票 ui-polish/04 的成果不动）', () => {
    const html = renderPage()
    expect(html).toContain('terminal-offline-pill')
    expect(html).toContain('未连接')
  })

  it('左栏退役（票 config-popup/02）：连接段迁进面板槽，页面正文没有 term-side aside', () => {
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
