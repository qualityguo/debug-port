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
 *  断开时操作区真 disabled（发送框、记录、循环发送、清零）、连接参数区可编辑；
 *  连接中参数区置灰（票 sr-side-groups/03 追认照 spec 原文）；已连接反过来
 *  （表单收起成摘要、操作区亮）。在这里只看首帧渲染的 disabled 属性
 *  （判定本身的矩阵归 usability.test.ts），交互归 e2e sr.spec。 */
describe('收发页可用性接线（票 ui-availability/02）', () => {
  it('closed：操作区（发送框/记录/循环发送/发送按钮）disabled，连接参数区（类型选择/波特率）可编辑', () => {
    const html = renderPage()
    for (const cls of [
      'send-text',
      'opt-record',
      'opt-autosend',
      'opt-send-file',
      'send-button',
    ]) {
      expect(controlTag(html, cls), cls).toMatch(/\sdisabled[=\s/>]/)
    }
    for (const cls of ['conn-type', 'conn-device', 'serial-baud']) {
      expect(controlTag(html, cls), cls).not.toMatch(/\sdisabled[=\s/>]/)
    }
    // 清零随计数迁状态栏（票 config-popup/03），置灰判定跟过去（归外壳）：
    // 页面渲染输出里不再有这颗按钮，它的 disabled 断言由 e2e 可用性场景接管。
    expect(html).not.toContain('clear-counters')
  })

  it('open：连接态折叠成摘要（票 sr-side-groups/03），操作区可编辑；connecting 保持表单态、参数置灰（票 03 追认照 spec 原文）', () => {
    const open = renderPage({ state: 'open', target: '/dev/ttyUSB0' })
    // 折叠后打开态没有表单可置灰——「表单灰」由「表单收起」替代（终端页
    // ui-polish2/03 的语义）：类型/设备/参数都不在，摘要是「类型 · 目标」一行，
    // 主按钮变「修改（先断开）」，操作区照旧可用。
    for (const cls of ['conn-type', 'conn-device', 'serial-baud']) {
      expect(controlTag(open, cls), `open 态 ${cls} 应收起`).toBe('')
    }
    expect(open).toContain('term-summary-target')
    // renderToString 会在文本节点间插 <!-- --> 记号，剥掉再比对整行摘要。
    expect(open.replace(/<!-- -->/g, '')).toContain('串口 · /dev/ttyUSB0')
    expect(open).toContain('修改（先断开）')
    expect(open).not.toContain('关闭连接')
    for (const cls of [
      'send-text',
      'opt-record',
      'opt-autosend',
      'opt-send-file',
      'send-button',
    ]) {
      expect(controlTag(open, cls), cls).not.toMatch(/\sdisabled[=\s/>]/)
    }
    // 连接中照 spec 原文参数置灰（票 sr-side-groups/03 追认，落进 usabilityOf
    // 矩阵）：表单不折叠，参数组（类型/设备/波特率）真 disabled，操作区置灰；
    // 主按钮置灰——「关闭连接」直关随折叠退场。
    const connecting = renderPage({ state: 'connecting' })
    expect(controlTag(connecting, 'conn-type'), 'connecting 态表单不收起').not.toBe('')
    expect(controlTag(connecting, 'conn-device'), 'connecting 态表单不收起').not.toBe('')
    expect(controlTag(connecting, 'send-text')).toMatch(/\sdisabled[=\s/>]/)
    for (const cls of ['conn-type', 'conn-device', 'serial-baud']) {
      expect(controlTag(connecting, cls), `connecting 态 ${cls} 置灰`).toMatch(
        /\sdisabled[=\s/>]/,
      )
    }
    expect(controlTag(connecting, 'conn-toggle')).toMatch(/\sdisabled[=\s/>]/)
  })
})

/** 骨架（票 sr-relayout/01）：首帧渲染输出里按出现顺序抠出这些记号。 */
const orderOf = (html: string, marks: string[]): number[] =>
  marks.map((mark) => html.indexOf(mark))

describe('收发页连接栏（票 sr-side-groups/02：行式表单、原生设备下拉、状态/按钮随表单）', () => {
  /** 「连接」一组的整段：从连接分组开头到 aside 收尾。 */
  const connGroup = (html: string): string => {
    const start = html.indexOf('<section class="sr-conn"')
    expect(start, '连接分组 section 缺了').toBeGreaterThan(0)
    return html.slice(start, html.indexOf('</section>', start))
  }

  it('「连接」标题 + 类型行 + 串口表单（每个字段一行式：标签 span 在左、控件在后），标签文字与终端页一致', () => {
    const html = renderPage()
    const group = connGroup(html)
    // 分组标题「连接」（终端页 term-group-title 的语义）。
    expect(group, '分组标题缺了').toContain('>连接</div>')
    // 类型行仍是 .conn-type（e2e 的缝）。
    expect(group).toContain('class="conn-type"')
    // 串口表单：设备 + 五参数各占一行；行式（复用终端页 term-row 类名），
    // 标签在左（span）、控件在后。标签文字照终端页：校验位（不是校验）。
    const formStart = group.indexOf('data-conn-form="serial"')
    expect(formStart, '串口表单缺了').toBeGreaterThan(0)
    const form = group.slice(formStart, group.indexOf('</div>', formStart))
    for (const cls of ['conn-device', 'serial-baud', 'serial-data-bits', 'serial-stop-bits', 'serial-parity', 'serial-flow-control']) {
      expect(form, cls).toContain(`class="${cls}"`)
    }
    for (const cls of ['conn-device', 'serial-baud']) {
      const rowStart = form.lastIndexOf('class="term-row"', form.indexOf(`class="${cls}"`))
      expect(rowStart, `${cls} 不在行式行里`).toBeGreaterThan(0)
    }
    expect(form).toContain('<span>校验位</span>')
    // 竖排字段（conn-field/conn-field-label）被行式替代，不许残留。
    expect(form).not.toContain('conn-field')
  })

  it('设备是终端页同款原生下拉：首帧扫描未回时空态选项「(未检测到串口设备)」，自绘候选层退场', () => {
    const html = renderPage()
    const group = connGroup(html)
    // 自绘候选（ui-polish3 票 04）在收发页退役：弹层与锚点都不许在。
    expect(group).not.toContain('device-suggest')
    expect(group).not.toContain('conn-device-wrap')
    // conn-device 现在是 select（e2e 的缝同名换了控制形态）。
    const tag = controlTag(html, 'conn-device')
    expect(tag.startsWith('<select')).toBe(true)
    // 首帧 serialPorts 还是空的：空态选项在场（终端页同款文案）。
    const at = html.indexOf('class="conn-device"')
    const select = html.slice(html.lastIndexOf('<select', at), html.indexOf('</select>', at))
    const options = [...select.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1])
    expect(options).toEqual(['(未检测到串口设备)'])
  })

  it('状态药丸与打开/关闭按钮在 footer 里、排在整个表单之后（随表单，终端页位置）', () => {
    const html = renderPage()
    const group = connGroup(html)
    // footer 在分组里，内部顺序：药丸（conn-state）→ 按钮（conn-toggle）。
    const footerStart = group.indexOf('class="sr-conn-footer"')
    expect(footerStart, '连接 footer 缺了').toBeGreaterThan(0)
    const footer = group.slice(footerStart)
    const pillAt = footer.indexOf('conn-state state-pill')
    const toggleAt = footer.indexOf('class="conn-toggle')
    expect(pillAt).toBeGreaterThan(0)
    expect(toggleAt).toBeGreaterThan(pillAt)
    // footer 排在表单之后（随表单进流的前提是它在文档序里最后）。
    expect(footerStart).toBeGreaterThan(group.indexOf('data-conn-form="serial"'))
    // 药丸文案与按钮文案照旧（e2e sr.spec 的断言依赖）。
    expect(footer).toContain('已关闭')
    expect(footer).toContain('打开连接')
  })

  it('切到网络模式：参数面板换成对应字段的行式表单，footer 仍在', () => {
    const html = renderPage({ conn_type: 'tcp-client' })
    const group = connGroup(html)
    expect(group).toContain('data-conn-form="tcp-client"')
    expect(group.indexOf('data-conn-form="serial"')).toBe(-1)
    expect(group).toContain('class="conn-host"')
    expect(group).toContain('class="conn-port"')
    expect(group).toContain('class="sr-conn-footer"')
    // UDP 的远程主机栏挂数据发送顶行最右（票 sr-relayout/03 打散），左栏在
    // UDP 模式下是「本机地址+端口」两行（2026-12 双地址恢复：本机 bind 收，
    // 远程主机只管发往哪儿）；footer（随表单，终端页位置）照旧。
    const udp = connGroup(renderPage({ conn_type: 'udp' }))
    expect(udp).toContain('data-conn-form="udp"')
    expect(udp).toContain('class="conn-listen"')
    expect(udp).toContain('class="conn-port"')
    expect(udp).not.toContain('class="conn-udp-remote"')
    expect(udp).toContain('class="sr-conn-footer"')
    const udpHtml = renderPage({ conn_type: 'udp' })
    const udpSend = udpHtml.slice(udpHtml.indexOf('class="send-area'))
    expect(udpSend).toContain('class="conn-udp-remote"')
  })
})

describe('左栏退役（票 config-popup/02：连接段与设置组迁进面板，正文占满整行）', () => {
  it('页面正文没有左栏 aside；连接控件原样在场（渲染进面板的槽——renderToString 不认 portal，单测环境位内直渲染同一段 JSX），右面板依次是意图行 → 数据日志卡 → 分隔条 → 数据发送卡', () => {
    const html = renderPage()
    // 左栏 aside 退役（e2e 同款断言钉两页）：sr-side 不许回来。
    expect(html).not.toContain('<aside')
    expect(html).not.toContain('sr-side')
    // 连接控件原样（通路零改动，控件只换位置）。
    for (const cls of ['conn-type', 'conn-device', 'serial-baud']) {
      expect(html, cls).toContain(`class="${cls}"`)
    }
    // 右面板纵向三段：意图行 → 数据日志卡 → 分隔条 → 数据发送卡，按这个顺序。
    const panesStart = html.indexOf('<div class="sr-panes"')
    expect(panesStart, '收发面板缺了').toBeGreaterThan(0)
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

  it('连接段 → 发送设置两段按文档序（面板槽的挂载次序；接收设置已撤出——票 config-popup/03 打散进数据日志卡头）', () => {
    const html = renderPage()
    const sections: Array<[string, string]> = [
      ['连接段', 'class="sr-conn"'],
      ['发送设置组', 'class="sr-opt-group sr-opt-send"'],
    ]
    let last = -1
    for (const [name, mark] of sections) {
      const at = html.indexOf(mark)
      expect(at, `${mark} 缺了`).toBeGreaterThan(0)
      expect(at, `${name} 应在前一段之后`).toBeGreaterThan(last)
      last = at
    }
    // 接收设置组不再有承载（票 config-popup/03：面板的过渡承载移除）。
    expect(html).not.toContain('sr-opt-receive')
    expect(html).not.toContain('>接收设置</div>')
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

// ---- 票 sr-side-groups/01：设置从两张卡片的顶行搬进左栏三组，发送按钮挪到
//  发送框行。缝与上面相同：首帧渲染输出里按记号抠段比对；交互（下拉选值落
//  update_options）归 e2e sr.spec。 ----

/** 渲染输出里有没有「毫秒」字样（间隔/周期框只留数字框，票 sr-relayout/03）。 */
const hasMillisecondText = (html: string): boolean => html.includes('毫秒')

describe('设置组的面板承载（票 config-popup/02：发送设置暂以面板段落承载，票 03 已撤走接收设置）', () => {
  /** 整页渲染输出（直迁后的两段就在文档序前部，直接全文抠）。 */
  const pageHtml = (html: string): string => html

  it('两段次序：连接 → 发送设置（组标题在组首）；接收设置组不在（票 config-popup/03 撤出）', () => {
    const html = renderPage()
    const aside = pageHtml(html)
    const marks = [
      'class="sr-conn"',
      'class="sr-opt-group sr-opt-send"',
    ]
    let last = -1
    for (const mark of marks) {
      const at = aside.indexOf(mark)
      expect(at, `${mark} 不在面板承载的段落里`).toBeGreaterThan(last)
      last = at
    }
    expect(aside).toContain('>发送设置</div>')
    expect(aside).not.toContain('sr-opt-receive')
  })

  it('发送设置组：解析转义+文件数据、自动回车+自动校验下拉（无「自动校验」文本）、循环发送+周期框（无「周期」文本）（文档序=两列网格的摆法）', () => {
    const html = renderPage()
    const aside = pageHtml(html)
    const start = aside.indexOf('class="sr-opt-group sr-opt-send"')
    const group = aside.slice(start)
    const marks = [
      'class="opt-send-escape"',
      'class="opt-send-file"',
      'class="opt-send-newline"',
      'class="opt-checksum"',
      'class="opt-autosend"',
      'class="opt-autosend-interval"',
    ]
    let last = -1
    for (const mark of marks) {
      const at = group.indexOf(mark)
      expect(at, `${mark} 不在发送设置组`).toBeGreaterThan(last)
      last = at
    }
    // 自动校验仍是下拉（spec story 15：不因搬家退化成一个开关），五个选项。
    const at = group.indexOf('class="opt-checksum"')
    const select = group.slice(group.lastIndexOf('<select', at), group.indexOf('</select>', at))
    const options = [...select.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1])
    expect(options).toEqual(['不校验', '累加和', '异或', 'CRC16', '自定义'])
    // 「自动校验」文本已去（2026-12 直接指示）：直接是下拉选项框，语义挪进
    // title（title 属性里的「自动校验」不是可见文本，故按文本节点起缘判）。
    expect(group).not.toContain('>自动校验')
    // 「文件数据源」改「文件数据」（2026-12 直接指示）：旧五字文案不许残留。
    expect(group).toContain('文件数据</label>')
    expect(group).not.toContain('文件数据源')
    // 「周期」文本已去（2026-12 直接指示）：右列只留数字框，单位在 title
    // tooltip（title 里的「周期」不算可见文本，故按文本节点起缘 >周期 判）。
    expect(group).not.toContain('>周期')
  })

  it('置灰规则跟着控件走（usabilityOf 判定原样套到新位置）：断开时发送设置的操作类控件 disabled，卡头图标（全种类操作）恒可用', () => {
    const html = renderPage()
    for (const cls of [
      'opt-send-escape',
      'opt-send-file',
      'opt-send-newline',
      'opt-checksum',
      'opt-autosend',
      'opt-autosend-interval',
    ]) {
      expect(controlTag(html, cls), cls).toMatch(/\sdisabled[=\s/>]/)
    }
    // 卡头的四枚图标（暂停/锁定/日志模式/⋯）是全种类选项（同字符集/编码的
    // 「任何连接下都不置灰」语义），矩阵里没有它们的行。
    for (const cls of ['icon-paused', 'icon-locked', 'icon-log-mode', 'icon-more']) {
      expect(controlTag(html, cls), cls).not.toMatch(/\sdisabled[=\s/>]/)
    }
  })
})

describe('数据日志卡头（票 config-popup/03：图标化 + 计数/清零迁状态栏）', () => {
  /** 数据日志卡的卡头整段（从卡开头到日志文本域之前）。 */
  const logHead = (html: string): string => {
    const start = html.indexOf('class="receive-area')
    const end = html.indexOf('class="receive-text"', start)
    return html.slice(start, end)
  }

  it('首帧：标题 → 编码下拉 → 字符集下拉 → 暂停/锁定/日志模式/⋯ 四枚图标齐全（整组靠右，首个吃剩余空间），图标默认不亮', () => {
    const html = renderPage()
    const head = logHead(html)
    const marks = [
      '>数据日志<',
      'class="rx-encoding"',
      'class="rx-charset"',
      'class="icon-btn push-right icon-paused"',
      'class="icon-btn icon-locked"',
      'class="icon-btn icon-log-mode',
      'class="icon-btn icon-more"',
    ]
    let last = -1
    for (const mark of marks) {
      const at = head.indexOf(mark)
      expect(at, `${mark} 不在数据日志卡头`).toBeGreaterThan(last)
      last = at
    }
    // 图标默认态（票面验收「图标默认不亮」的落点）：暂停未按、锁定未开——
    // 不亮；日志模式默认开（分片一行，照逻辑默认值）所以首帧即亮，aria-pressed
    // 如实报。弹层关着，⋯ 不亮不挂 lit。
    expect(controlTag(html, 'icon-paused')).not.toMatch(/icon-btn-lit/)
    expect(controlTag(html, 'icon-locked')).not.toMatch(/icon-btn-lit/)
    expect(controlTag(html, 'icon-log-mode')).toMatch(/icon-btn-lit/)
    // 开关是按钮不是勾选框，aria-pressed 如实报默认态（外部行为，e2e 点它）。
    expect(controlTag(html, 'icon-paused')).toMatch(/aria-pressed="false"/)
    expect(controlTag(html, 'icon-locked')).toMatch(/aria-pressed="false"/)
    expect(controlTag(html, 'icon-log-mode')).toMatch(/aria-pressed="true"/)
    // ⋯ 是带 aria-expanded 的开关（弹层收起机制照面板）。
    expect(controlTag(html, 'icon-more')).toMatch(/aria-expanded="false"/)
  })

  it('下拉去文字标签，语义挪进 title（「编码」/「字符集」不再作可见文本）', () => {
    const html = renderPage()
    const head = logHead(html)
    expect(controlTag(html, 'rx-encoding')).toMatch(/\stitle="编码"/)
    expect(controlTag(html, 'rx-charset')).toMatch(/\stitle="字符集"/)
    expect(head).not.toContain('>编码')
    expect(head).not.toContain('>字符集')
  })

  it('图标挂现有选项的重新安家：旧勾选框类名不残留（暂停/锁定/日志模式换成图标，换行控件进「⋯」弹层——弹层默认关，首帧不在 DOM）', () => {
    const html = renderPage()
    for (const cls of ['opt-paused', 'opt-locked', 'opt-log-mode', 'opt-wrap', 'opt-wrap-interval']) {
      expect(html, cls).not.toContain(`class="${cls}"`)
    }
    // 弹层默认关（一次只开一个、点外/Esc 收——照面板的收起机制）：弹层容器首帧不在。
    expect(html).not.toContain('class="sr-more-pop"')
  })

  it('计数与清零不在卡头（迁状态栏，归外壳）：页面渲染输出里不再有这组缝', () => {
    const html = renderPage()
    for (const cls of ['counters', 'rx-count', 'tx-count', 'clear-counters']) {
      expect(html, cls).not.toContain(`class="${cls}`)
    }
  })
})

describe('收发分区显示（票 config-popup/04：默认关 = 现状单栏，卡头仍是一个「数据日志」标题）', () => {
  it('首帧（默认关）：单栏混合在场（.receive-text），两栏容器与弹层里的开关都不在 DOM（弹层照票 03 的条件渲染惯例，开了才有）', () => {
    const html = renderPage()
    expect(html).toContain('class="receive-text"')
    expect(html).not.toContain('class="log-split"')
    // 开关住在「⋯」弹层里（票 03 留的位）：弹层默认关，开关不在首帧 DOM。
    expect(html).not.toContain('opt-split')
    // 卡头不拆卡：一个「数据日志」标题。
    expect((html.match(/>数据日志</g) ?? []).length).toBe(1)
  })
})

describe('卡片顶行与发送框行（票 sr-side-groups/01：顶行瘦身、按钮同行；票 config-popup/03 更新数据日志半边）', () => {
  it('数据日志顶行只剩：标题 → 编码 → 字符集 → 右端图标组；计数与接收设置控件都不在本行（票 config-popup/03 的位置断言由上面新 describe 接管，这里钉发送半边不变）', () => {
    const html = renderPage()
    // 编码下拉原样（票 sr-relayout/03 落下的形态）：ASCII/HEX 二选一。
    const encoding = html.indexOf('class="rx-encoding"')
    expect(encoding, '编码下拉缺了').toBeGreaterThan(0)
    const encodingControl = html.slice(html.lastIndexOf('<select', encoding), html.indexOf('</select>', encoding))
    const options = [...encodingControl.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1])
    expect(options).toEqual(['ASCII', 'HEX'])
    // 顶行次序：标题 → 编码 → 字符集 → 暂停图标（右端图标组的头一个）。
    const receiveStart = html.indexOf('class="receive-area')
    const receiveEnd = html.indexOf('class="receive-text"', receiveStart)
    const head = html.slice(receiveStart, receiveEnd)
    const marks = ['>数据日志<', 'class="rx-encoding"', 'class="rx-charset"', 'class="icon-btn push-right icon-paused"']
    let last = -1
    for (const mark of marks) {
      const at = head.indexOf(mark)
      expect(at, `${mark} 不在数据日志顶行`).toBeGreaterThan(last)
      last = at
    }
    // 接收设置已散进卡头图标与「⋯」弹层：顶行不再有勾选框（「记录」也只在意图行）。
    for (const cls of ['opt-wrap', 'opt-wrap-interval', 'opt-log-mode', 'opt-paused', 'opt-locked', 'opt-record']) {
      expect(head, cls).not.toContain(`class="${cls}"`)
    }
    // 间隔/周期框只留数字框：「毫秒」只许出现在 title 提示里，不做可见文字
    // （spec：单位在标题/tooltip 里交代）。
    expect(hasMillisecondText(html.replace(/title="[^"]*"/g, ''))).toBe(false)
  })

  it('数据发送顶行只剩：标题 → 编码 → 字符集；发送设置与发送按钮都不在本行', () => {
    const html = renderPage()
    expect(html).not.toContain('class="opt-send-hex"')
    expect(html).not.toContain('class="opt-send-ascii"')
    const sendStart = html.indexOf('class="send-area')
    const sendEnd = html.indexOf('class="send-row"', sendStart)
    const head = html.slice(sendStart, sendEnd)
    const marks = ['>数据发送<', 'class="tx-encoding"', 'class="tx-charset"']
    let last = -1
    for (const mark of marks) {
      const at = head.indexOf(mark)
      expect(at, `${mark} 不在数据发送顶行`).toBeGreaterThan(last)
      last = at
    }
    for (const cls of [
      'opt-send-escape',
      'opt-send-file',
      'opt-send-newline',
      'opt-checksum',
      'opt-autosend',
      'opt-autosend-interval',
      'send-button',
    ]) {
      expect(head, cls).not.toContain(`class="${cls}"`)
    }
  })

  it('发送框行：发送框与发送按钮同行（按钮排框后、钉行右端）', () => {
    const html = renderPage()
    const sendStart = html.indexOf('class="send-area')
    const sendArea = html.slice(sendStart)
    const rowStart = sendArea.indexOf('class="send-row"')
    expect(rowStart, '发送框行缺了').toBeGreaterThan(0)
    const row = sendArea.slice(rowStart, sendArea.indexOf('</div>', rowStart))
    const textAt = row.indexOf('class="send-text"')
    const buttonAt = row.indexOf('class="send-button')
    expect(textAt, '发送框不在发送框行').toBeGreaterThan(0)
    expect(buttonAt, '发送按钮不在发送框行').toBeGreaterThan(textAt)
  })

  it('TCP Server 的客户端栏、UDP 的远程主机栏挂数据发送顶行最右；UDP 的面板连接段是本机 bind 两行（2026-12 双地址恢复），远程主机不在连接段', () => {
    const inConnSection = (connType: string) => {
      const html = renderPage({ conn_type: connType })
      const connStart = html.indexOf('<section class="sr-conn"')
      const connEnd = html.indexOf('</section>', connStart)
      return { conn: html.slice(connStart, connEnd), html }
    }
    const tcp = inConnSection('tcp-server')
    expect(tcp.conn).not.toContain('class="client-bar"')
    const sendStart = tcp.html.indexOf('class="send-area')
    expect(tcp.html.slice(sendStart)).toContain('class="client-bar"')
    const udp = inConnSection('udp')
    expect(udp.conn).not.toContain('class="conn-udp-remote"')
    expect(udp.conn).toContain('data-conn-form="udp"')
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
