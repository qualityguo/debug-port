// 收发分区显示的两栏卡体（票 config-popup/04）：vitest 环境是 node
// （vite.config.ts），照 EncodingSelect 的 renderToString 先例直接渲染组件看
// 输出——小标题（收/发）、计数（与状态栏计数同源的页信息数字）、文本域的
// 只读与取值都在首帧标记里；开关接入与暂停/清零/滚动的行为归 e2e。
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { createRef } from 'react'
import { SplitLog } from './SplitLog'

const html = (rxText: string, txText: string, rxCount = 0, txCount = 0): string =>
  renderToString(
    createElement(SplitLog, {
      rxText,
      txText,
      rxCount,
      txCount,
      rxRef: createRef<HTMLTextAreaElement>(),
      txRef: createRef<HTMLTextAreaElement>(),
      onLogMenu: () => {},
    }),
  )

describe('SplitLog（票 config-popup/04：数据日志卡体拆「收」「发」两栏）', () => {
  it('两栏并排（.log-split > .log-pane x2），小标题先「收」后「发」', () => {
    const out = html('', '')
    expect(out).toContain('class="log-split"')
    const panes = out.match(/class="log-pane"/g) ?? []
    expect(panes.length).toBe(2)
    const splitStart = out.indexOf('class="log-split"')
    const rxAt = out.indexOf('>收<', splitStart)
    const txAt = out.indexOf('>发<', splitStart)
    expect(rxAt).toBeGreaterThan(0)
    expect(txAt).toBeGreaterThan(rxAt)
  })

  it('计数与状态栏计数同源（页信息的 rx_count/tx_count 原样进小标题）', () => {
    const out = html('', '', 12, 34)
    const counts = [...out.matchAll(/class="pane-count"[^>]*>(\d+)</g)].map((m) => m[1])
    expect(counts).toEqual(['12', '34'])
  })

  it('两栏文本域只读、取值各自进来（.receive-text 同皮肤 + .log-pane-text 挂栏内布局）', () => {
    const out = html('rx-logs', 'tx-logs')
    const areas = [...out.matchAll(/<textarea[^>]*>/g)].map((m) => m[0])
    expect(areas.length).toBe(2)
    for (const tag of areas) {
      expect(tag, '只读（renderToString 出 readOnly=""）').toMatch(/read[oO]nly/)
      expect(tag).toContain('class="receive-text log-pane-text"')
    }
    // renderToString 把 textarea 的取值渲染成子文本。
    expect(out).toContain('>rx-logs</textarea>')
    expect(out).toContain('>tx-logs</textarea>')
  })
})
