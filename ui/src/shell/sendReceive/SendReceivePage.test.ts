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
import { controlTag } from '../testHelpers'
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

/** 骨架（票 sr-relayout/01）：首帧渲染输出里按出现顺序抠出这些记号。 */
const orderOf = (html: string, marks: string[]): number[] =>
  marks.map((mark) => html.indexOf(mark))

describe('收发页骨架（票 sr-relayout/01：左连接栏 aside + 右三段面板）', () => {
  it('左栏 aside 装着连接控件，右面板依次是意图行 → 数据日志卡 → 分隔条 → 数据发送卡', () => {
    const html = renderPage()
    // 左栏：aside 里装着类型下拉与串口参数（连接控件原样搬进栏内，票 02 再细化）。
    const sideStart = html.indexOf('<aside class="sr-side"')
    expect(sideStart, '左连接栏 aside 缺了').toBeGreaterThan(0)
    const panesStart = html.indexOf('<div class="sr-panes"')
    expect(panesStart, '右收发面板缺了').toBeGreaterThan(sideStart)
    // 连接控件在左栏里（aside 到 panes 之间）。
    const side = html.slice(sideStart, panesStart)
    for (const cls of ['conn-type', 'conn-device', 'serial-baud']) {
      expect(side, cls).toContain(`class="${cls}"`)
    }
    // 右面板纵向三段：意图行 → 数据日志卡 → 分隔条 → 数据发送卡，按这个顺序。
    const marks = [
      'class="ai-intent"',
      'class="receive-area',
      'class="splitter',
      'class="send-area',
    ]
    const positions = orderOf(html.slice(panesStart), marks)
    for (let i = 0; i < positions.length; i++) {
      expect(positions[i]).toBeGreaterThan(0)
      const prev = i > 0 ? positions[i - 1] : undefined
      if (prev !== undefined) {
        expect(positions[i], `次序错：${marks[i]} 应在 ${marks[i - 1]} 之后`).toBeGreaterThan(prev)
      }
    }
  })
})

describe('AI 意图行（票 sr-relayout/01：终端页机制照搬，「记录」挂行右端）', () => {
  it('无意图时不画意图按钮，「记录」勾选框常驻且不再待在数据日志的选项行里', () => {
    const html = renderPage()
    // 没申报过：意图按钮不画（终端页同语义），整行只剩「记录」。
    expect(html).not.toContain('class="ai-intent-line"')
    expect(controlTag(html, 'opt-record')).toMatch(/\sdisabled[=\s/>]/)
    // 「记录」搬出接收区：receive-area 的选项行里不再有 opt-record。
    const receiveStart = html.indexOf('class="receive-area')
    const receiveEnd = html.indexOf('class="splitter', receiveStart)
    const receiveArea = html.slice(receiveStart, receiveEnd)
    expect(receiveArea).not.toContain('class="opt-record"')
  })
})

// ---- 票 sr-relayout/03：设置打散到两张卡片的顶行。缝与上面相同：首帧渲染
//  输出里按记号抠段比对；交互（下拉选值落 update_options）归 e2e sr.spec。 ----

/** 渲染输出里有没有「毫秒」字样（间隔/周期框只留数字框，票 sr-relayout/03）。 */
const hasMillisecondText = (html: string): boolean => html.includes('毫秒')

describe('卡片顶行（票 sr-relayout/03：设置打散）', () => {
  it('数据日志顶行：标题紧挨编码下拉（替代 HEX 勾选框）与字符集，接收设置在其后，计数挂行右端', () => {
    const html = renderPage()
    // 编码从单选/勾选改成下拉：opt-hex 勾选框退役，rx-encoding 下拉就位
    // （ASCII/HEX 二选一语义不变，字面量独立于实现）。
    expect(html).not.toContain('class="opt-hex"')
    const encoding = html.indexOf('class="rx-encoding"')
    expect(encoding, '编码下拉缺了').toBeGreaterThan(0)
    const encodingControl = html.slice(html.lastIndexOf('<select', encoding), html.indexOf('</select>', encoding))
    const options = [...encodingControl.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1])
    expect(options).toEqual(['ASCII', 'HEX'])
    // 顶行次序：标题 → 编码 → 字符集 → 自动换行+间隔 → 日志模式 → 暂停 → 锁定 → 计数。
    const receiveStart = html.indexOf('class="receive-area')
    const receiveEnd = html.indexOf('class="receive-text"', receiveStart)
    const head = html.slice(receiveStart, receiveEnd)
    const marks = [
      '>数据日志<',
      'class="rx-encoding"',
      'class="rx-charset"',
      'class="opt-wrap"',
      'class="opt-wrap-interval"',
      'class="opt-log-mode"',
      'class="opt-paused"',
      'class="opt-locked"',
      'class="counters"',
    ]
    let last = -1
    for (const mark of marks) {
      const at = head.indexOf(mark)
      expect(at, `${mark} 不在数据日志顶行`).toBeGreaterThan(last)
      last = at
    }
    // 「记录」只在意图行：接收顶行不再有（票 01 已搬，打散后再钉一遍）。
    expect(head).not.toContain('class="opt-record"')
    // 间隔/周期框只留数字框：「毫秒」只许出现在 title 提示里，不做可见文字
    // （spec：单位在标题/tooltip 里交代）。
    expect(hasMillisecondText(html.replace(/title="[^"]*"/g, ''))).toBe(false)
  })

  it('自动换行默认勾选（界面初始 state 落，核心 wrap 键原样）', () => {
    const html = renderPage()
    expect(controlTag(html, 'opt-wrap')).toMatch(/checked/)
  })

  it('数据发送顶行：标题紧挨编码/字符集下拉，发送设置在后；循环发送与周期一组，周期框不带毫秒', () => {
    const html = renderPage()
    expect(html).not.toContain('class="opt-send-hex"')
    expect(html).not.toContain('class="opt-send-ascii"')
    const encoding = html.indexOf('class="tx-encoding"')
    expect(encoding, '发送编码下拉缺了').toBeGreaterThan(0)
    const sendStart = html.indexOf('class="send-area')
    const sendEnd = html.indexOf('class="send-text"', sendStart)
    const head = html.slice(sendStart, sendEnd)
    const marks = [
      '>数据发送<',
      'class="tx-encoding"',
      'class="tx-charset"',
      'class="opt-send-escape"',
      'class="opt-send-file"',
      'class="opt-send-newline"',
      'class="opt-checksum"',
      'class="opt-autosend"',
      'class="opt-autosend-interval"',
    ]
    let last = -1
    for (const mark of marks) {
      const at = head.indexOf(mark)
      expect(at, `${mark} 不在数据发送顶行`).toBeGreaterThan(last)
      last = at
    }
    // 从属分组（ui-polish2/03）仍在：循环发送+周期一组。
    expect(head).toContain('class="opt-group"')
  })

  it('TCP Server 的客户端栏、UDP 的远程主机栏挂数据发送顶行最右，不在左连接栏', () => {
    const side = (connType: string) => {
      const html = renderPage({ conn_type: connType })
      const sideStart = html.indexOf('<aside class="sr-side"')
      const panesStart = html.indexOf('<div class="sr-panes"')
      return { side: html.slice(sideStart, panesStart), html }
    }
    const tcp = side('tcp-server')
    expect(tcp.side).not.toContain('class="client-bar"')
    const sendStart = tcp.html.indexOf('class="send-area')
    expect(tcp.html.slice(sendStart)).toContain('class="client-bar"')
    const udp = side('udp')
    expect(udp.side).not.toContain('class="conn-udp-remote"')
    const udpSendStart = udp.html.indexOf('class="send-area')
    expect(udp.html.slice(udpSendStart)).toContain('class="conn-udp-remote"')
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
