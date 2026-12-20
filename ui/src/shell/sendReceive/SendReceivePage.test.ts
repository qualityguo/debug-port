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
import type { PopRegistry } from '../usePopRegistry'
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

/** 全关的互斥集替身：renderToString 只看首帧，弹层恒收起、开关不动作
 *  （真把手归 App 的 usePopRegistry，票 arch-deepening-2/04）。 */
const pops: PopRegistry = {
  current: null,
  epoch: 0,
  open: () => {},
  close: () => {},
  toggle: () => {},
  isOpen: () => false,
}

function renderPage(overrides?: Partial<PageInfo>): string {
  return renderToString(
    createElement(SendReceivePage, {
      page: { ...page, ...overrides },
      token: 't',
      active: true,
      notify: () => {},
      pops,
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
 *  连接中参数区置灰（票 sr-side-groups/03 追认照 spec 原文）；已连接时表单
 *  照常可改、不折叠成摘要（票 panel-create-draft/02，取代 sr-side-groups/03
 *  的折叠），操作区亮。在这里只看首帧渲染的 disabled 属性（判定本身的矩阵归
 *  usability.test.ts），交互归 e2e config-popup.spec。 */
describe('收发页可用性接线（票 ui-availability/02）', () => {
  it('closed：操作区（发送框/保存图标/发送侧图标与弹层控件/发送按钮）disabled，连接参数区（类型选择/波特率）可编辑', () => {
    const html = renderPage()
    for (const cls of [
      'send-text',
      'term-download',
      'icon-send-file',
      'icon-send-escape',
      'icon-send-newline',
      'icon-autosend',
      'opt-checksum',
      'opt-autosend',
      'opt-autosend-interval',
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

  it('open：已连接时表单照常可改（票 panel-create-draft/02）——不折叠成摘要，参数区可编辑、操作区可编辑；connecting 保持表单态、参数置灰（票 03 追认照 spec 原文）', () => {
    const open = renderPage({ state: 'open', target: '/dev/ttyUSB0' })
    // 不折叠：类型/设备/参数都在，而且可编辑（sr-side-groups/03 的「打开后
    // 收成摘要」在页签「⋯」弹层里退役）。
    for (const cls of ['conn-type', 'conn-device', 'serial-baud']) {
      expect(controlTag(open, cls), `open 态 ${cls} 应在场`).not.toBe('')
      expect(controlTag(open, cls), `open 态 ${cls} 应可编辑`).not.toMatch(/\sdisabled[=\s/>]/)
    }
    expect(open).not.toContain('term-summary')
    for (const cls of [
      'send-text',
      'term-download',
      'icon-send-file',
      'icon-send-escape',
      'icon-send-newline',
      'icon-autosend',
      'opt-checksum',
      'opt-autosend',
      'opt-autosend-interval',
      'send-button',
    ]) {
      expect(controlTag(open, cls), cls).not.toMatch(/\sdisabled[=\s/>]/)
    }
    // 连接中照 spec 原文参数置灰（票 sr-side-groups/03 追认，落进 usabilityOf
    // 矩阵）：表单不折叠，参数组（类型/设备/波特率）真 disabled，操作区置灰，
    // 脚部按钮置灰。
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

/** 连接段（从 section 开头到收尾）整段。 */
const connGroupOf = (html: string): string => {
  const start = html.indexOf('<section class="sr-conn"')
  expect(start, '连接分组 section 缺了').toBeGreaterThan(0)
  return html.slice(start, html.indexOf('</section>', start))
}

/** 连接段脚部（footer）里的按钮：每颗的开始标签，按文档序。 */
const footButtonTags = (html: string): string[] => {
  const group = connGroupOf(html)
  const footerStart = group.indexOf('conn-pop-foot sr-conn-footer')
  expect(footerStart, '连接 footer 缺了').toBeGreaterThan(0)
  const footer = group.slice(footerStart)
  return [...footer.matchAll(/<button[^>]*>[^<]*<\/button>/g)].map((match) => match[0])
}

describe('连接弹层的头部与脚部（票 panel-create-draft/02：状态药丸 + 参数表单 + 脚部按钮）', () => {
  it('头部：状态药丸在前、跟着目标——连过给「类型 · 目标」，没连过给页名；脚部不再有药丸', () => {
    const open = renderPage({ state: 'open', target: '/dev/ttyUSB0' })
    const group = connGroupOf(open)
    const headAt = group.indexOf('class="conn-pop-head"')
    expect(headAt, '头部缺了').toBeGreaterThan(0)
    const head = group.slice(headAt, group.indexOf('</div>', headAt))
    expect(head).toContain('conn-state state-pill state-pill-open')
    expect(head.replace(/<!-- -->/g, '')).toContain('串口 · /dev/ttyUSB0')
    // 头 → 表单 → 脚部，按这个顺序。
    expect(headAt).toBeLessThan(group.indexOf('data-conn-form="serial"'))
    expect(group.indexOf('data-conn-form="serial"')).toBeLessThan(group.indexOf('conn-pop-foot sr-conn-footer'))
    const footerAt = group.indexOf('conn-pop-foot sr-conn-footer')
    expect(group.slice(footerAt)).not.toContain('conn-state')
    // 没连过：灰药丸 + 页名。
    const closed = connGroupOf(renderPage())
    const closedHead = closed.slice(closed.indexOf('class="conn-pop-head"'))
    expect(closedHead.slice(0, closedHead.indexOf('</div>'))).toContain('state-pill-closed')
    expect(closedHead.slice(0, closedHead.indexOf('</div>'))).toContain('收发 1')
  })

  it('未连接：脚部只有「连接」（主按钮）', () => {
    const buttons = footButtonTags(renderPage())
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toMatch(/^<button[^>]*class="conn-toggle btn-primary"/)
    expect(buttons[0]!.slice(buttons[0]!.indexOf('>') + 1)).toBe('连接</button>')
  })

  it('已连接：脚部「断开连接」；首帧表单没改动，不出「按新参数重连」', () => {
    const buttons = footButtonTags(renderPage({ state: 'open', target: '/dev/ttyUSB0' }))
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toMatch(/^<button[^>]*class="conn-toggle btn-secondary"/)
    expect(buttons[0]!.slice(buttons[0]!.indexOf('>') + 1)).toBe('断开连接</button>')
  })

  it('连接中：脚部按钮置灰，文案「连接中」', () => {
    const buttons = footButtonTags(renderPage({ state: 'connecting' }))
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toMatch(/\sdisabled[=\s/>]/)
    expect(buttons[0]!.slice(buttons[0]!.indexOf('>') + 1)).toBe('连接中</button>')
  })
})

describe('表单从核心的目标播种（票 panel-create-draft/02：弹层管的得是这页真正的连接）', () => {
  it('串口页：设备显示核心报的设备路径（不再是扫描清单的第一条或空态）', () => {
    const open = renderPage({ state: 'open', target: '/dev/ttyUSB0' })
    expect(controlTag(open, 'conn-device')).toContain('device-trigger')
    expect(open).toContain('/dev/ttyUSB0</span>')
    expect(open).not.toContain('(未检测到串口设备)</span>')
    // 断开后目标还在（核心记着上次的设备）：表单照旧显示它。
    expect(renderPage({ state: 'closed', target: '/dev/ttyUSB0' })).toContain(
      '/dev/ttyUSB0</span>',
    )
  })

  it('网络三型：主机与端口从目标拆回来——TCP Client 归「远程」，TCP Server / UDP 归「本机」', () => {
    const client = renderPage({ conn_type: 'tcp-client', target: '10.0.0.2:5000' })
    expect(controlTag(client, 'conn-host')).toContain('value="10.0.0.2"')
    expect(controlTag(client, 'conn-port')).toContain('value="5000"')
    const server = renderPage({ conn_type: 'tcp-server', target: '0.0.0.0:25600' })
    // 受控 select 的选项里得有核心报的那个地址（枚举清单够不着也回显得出）。
    expect(server).toContain('<option value="0.0.0.0"')
    expect(controlTag(server, 'conn-port')).toContain('value="25600"')
    const udp = renderPage({ conn_type: 'udp', target: '0.0.0.0:7000' })
    expect(udp).toContain('<option value="0.0.0.0"')
    expect(controlTag(udp, 'conn-port')).toContain('value="7000"')
  })

  it('没连过的页不播种：串口空态文案在场，网络主机空着', () => {
    const serial = renderPage()
    expect(serial).toContain('(未检测到串口设备)</span>')
    const client = renderPage({ conn_type: 'tcp-client' })
    expect(controlTag(client, 'conn-host')).toContain('value=""')
  })
})

/** 骨架（票 sr-relayout/01）：首帧渲染输出里按出现顺序抠出这些记号。 */
const orderOf = (html: string, marks: string[]): number[] =>
  marks.map((mark) => html.indexOf(mark))

/** 类名 token 在渲染输出里首次出现的位置（控件常带多个类，按属性值逐个
 *  token 扫——`class="icon-btn lit"` 里认得出 lit）。找不到返回 -1。 */
const classAt = (html: string, className: string): number => {
  const re = /class="([^"]*)"/g
  let match: RegExpExecArray | null
  while ((match = re.exec(html)) !== null) {
    if (match[1]!.split(/\s+/).includes(className)) {
      return match.index
    }
  }
  return -1
}

describe('收发页连接栏（票 sr-side-groups/02：行式表单、设备下拉、状态/按钮随表单）', () => {
  /** 「连接」一组的整段：从连接分组开头到 aside 收尾。 */
  const connGroup = (html: string): string => {
    const start = html.indexOf('<section class="sr-conn"')
    expect(start, '连接分组 section 缺了').toBeGreaterThan(0)
    return html.slice(start, html.indexOf('</section>', start))
  }

  it('头部 → 类型行 → 串口表单（每个字段一行式：标签 span 在左、控件在后），标签文字与终端页一致', () => {
    const html = renderPage()
    const group = connGroup(html)
    // 没有单独的「连接」分组标题：弹层的头部（药丸 + 目标）就是这一段的题目。
    expect(group).not.toContain('sr-group-title')
    // 头部在最前，随后是类型行（.conn-type，e2e 的缝）。
    expect(group.indexOf('class="conn-pop-head"')).toBeLessThan(group.indexOf('class="conn-type"'))
    // 串口表单：设备 + 五参数各占一行；行式（复用终端页 term-row 类名），
    // 标签在左（span）、控件在后。标签文字照终端页：校验位（不是校验）。
    const formStart = group.indexOf('data-conn-form="serial"')
    expect(formStart, '串口表单缺了').toBeGreaterThan(0)
    // 切到 footer 为止：设备行里有嵌套 div（票 device-pop-cap/01 的
    // device-wrap），按第一个 </div> 切会把五参数行全切掉。
    const form = group.slice(formStart, group.indexOf('conn-pop-foot sr-conn-footer', formStart))
    for (const cls of ['conn-device', 'serial-baud', 'serial-data-bits', 'serial-stop-bits', 'serial-parity', 'serial-flow-control']) {
      // 触发钮挂 device-trigger 皮肤类，e2e 缝类名排后面（票 device-pop-cap/01）。
      const needle = cls === 'conn-device' ? 'class="device-trigger conn-device"' : `class="${cls}"`
      expect(form, cls).toContain(needle)
    }
    for (const cls of ['conn-device', 'serial-baud']) {
      const needle = cls === 'conn-device' ? 'class="device-trigger conn-device"' : `class="${cls}"`
      const rowStart = form.lastIndexOf('class="term-row"', form.indexOf(needle))
      expect(rowStart, `${cls} 不在行式行里`).toBeGreaterThan(0)
    }
    expect(form).toContain('<span>校验位</span>')
    // 竖排字段（conn-field/conn-field-label）被行式替代，不许残留。
    expect(form).not.toContain('conn-field')
  })

  it('设备是自绘候选层（票 device-pop-cap/01）：触发钮形态，首帧扫描未回时空态文案在场、弹层收起，旧自绘候选层不复活', () => {
    const html = renderPage()
    const group = connGroup(html)
    // 旧自绘候选（ui-polish3 票 04 退役）与裸 button 形态都不回来——触发钮
    // 挂 device-trigger 皮肤（票 device-pop-cap/01：与 select 同款选项框）。
    expect(group).not.toContain('device-suggest')
    expect(group).not.toContain('conn-device-wrap')
    expect(group).not.toContain('<select class="conn-device"')
    // conn-device 是触发钮（button），listbox 语义在（限高弹层的开合锚点）。
    const tag = controlTag(html, 'conn-device')
    expect(tag.startsWith('<button')).toBe(true)
    expect(tag).toContain('aria-haspopup="listbox"')
    // 首帧 serialPorts 还是空的：空态文案在场（终端页同款文案）；弹层收起。
    expect(html).toContain('>(未检测到串口设备)</span>')
    expect(html).not.toContain('device-pop')
  })

  it('脚部排在整个表单之后（随表单进流；药丸与文案的三态断言归上面的头部与脚部 describe）', () => {
    const html = renderPage()
    const group = connGroup(html)
    const footerStart = group.indexOf('conn-pop-foot sr-conn-footer')
    expect(footerStart, '连接 footer 缺了').toBeGreaterThan(0)
    // footer 排在表单之后（随表单进流的前提是它在文档序里最后）。
    expect(footerStart).toBeGreaterThan(group.indexOf('data-conn-form="serial"'))
    expect(footButtonTags(html)).toHaveLength(1)
  })

  it('切到网络模式：参数面板换成对应字段的行式表单，footer 仍在', () => {
    const html = renderPage({ conn_type: 'tcp-client' })
    const group = connGroup(html)
    expect(group).toContain('data-conn-form="tcp-client"')
    expect(group.indexOf('data-conn-form="serial"')).toBe(-1)
    expect(group).toContain('class="conn-host"')
    expect(group).toContain('class="conn-port"')
    expect(group).toContain('conn-pop-foot sr-conn-footer')
    // UDP 的远程主机栏挂数据发送顶行最右（票 sr-relayout/03 打散），左栏在
    // UDP 模式下是「本机地址+端口」两行（2026-12 双地址恢复：本机 bind 收，
    // 远程主机只管发往哪儿）；footer（随表单，终端页位置）照旧。
    const udp = connGroup(renderPage({ conn_type: 'udp' }))
    expect(udp).toContain('data-conn-form="udp"')
    expect(udp).toContain('class="conn-listen"')
    expect(udp).toContain('class="conn-port"')
    expect(udp).not.toContain('class="conn-udp-remote"')
    expect(udp).toContain('conn-pop-foot sr-conn-footer')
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
    // 连接控件原样（通路零改动，控件只换位置）。触发钮挂 device-trigger
    // 皮肤类，e2e 缝类名排后面（票 device-pop-cap/01）。
    for (const cls of ['conn-type', 'conn-device', 'serial-baud']) {
      const needle = cls === 'conn-device' ? 'class="device-trigger conn-device"' : `class="${cls}"`
      expect(html, cls).toContain(needle)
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

  it('面板承载只剩连接段：两设置组的过渡承载先后撤出（接收随票 config-popup/03 进数据日志卡头，发送随票 config-popup/05 进数据发送卡头行）', () => {
    const html = renderPage()
    expect(html.indexOf('class="sr-conn"'), '连接段缺了').toBeGreaterThan(0)
    // 两设置组不再有任何承载——既不在面板也不在正文（首帧「⋯」弹层是关的，
    // 弹层里的「接收设置」分组标题不算数）。
    expect(html).not.toContain('sr-opt-receive')
    expect(html).not.toContain('sr-opt-send')
    expect(html).not.toContain('>接收设置</div>')
    expect(html).not.toContain('>发送设置</div>')
  })
})

describe('AI 意图行（票 sr-relayout/01：终端页机制照搬，「保存」图标挂行右端）', () => {
  it('无意图时画空提示（不可点的「🤖 正在做：」空着，2026-12-19 用户口径），「保存」下载图标常驻且不再待在数据日志的选项行里', () => {
    const html = renderPage()
    // 没申报过：意图提示空着画——格式与有意图时同一份（同一个 ai-intent-line
    // 类），只是不带按钮的展开行为（没有历史可展开）。
    expect(html).toContain('class="ai-intent-line ai-intent-line-empty"')
    expect(html).toContain('🤖 正在做：')
    expect(html).not.toContain('<button class="ai-intent-line"')
    // 「保存」入口是下载图标（终端页同款），首帧（closed）置灰。
    expect(controlTag(html, 'term-download')).toMatch(/\sdisabled[=\s/>]/)
    expect(html).not.toContain('opt-record')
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

describe('面板承载收尾（票 config-popup/03/05：两设置组先后撤出，只剩连接段）', () => {
  it('旧的两列网格承载退役（组段与组标题不在首帧输出）；两卡头的图标都是全种类操作（矩阵里没有它们的行），恒可用', () => {
    const html = renderPage()
    // 旧网格承载的组段、组标题、网格皮都不在（⋯弹层关着不渲染，弹层里的
    // 接收设置不在此列；定时弹层常驻但只有「定时发送」字样）。
    expect(html).not.toContain('sr-opt-receive')
    expect(html).not.toContain('sr-opt-send')
    expect(html).not.toContain('sr-opt-grid')
    // 数据日志卡头的四枚（暂停/锁定/日志模式/⋯）是全种类选项/操作（同字符
    // 集/编码的「任何连接下都不置灰」语义），矩阵里没有它们的行；数据发送
    // 卡头的四枚是操作区控件（随连接置灰），归上面的接线 describe 与 e2e。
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

  it('首帧：标题 → 编码下拉 → 字符集下拉 → sr-head-icons 组（暂停/锁定/日志模式/⋯ 四枚，整组靠右），图标默认不亮', () => {
    const html = renderPage()
    const head = logHead(html)
    const marks = [
      '>数据日志<',
      'class="rx-encoding"',
      'class="rx-charset"',
      'class="sr-head-icons"',
      'class="icon-btn icon-paused"',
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

  it('编码/字符集两下拉带文字标签（照数据发送卡头式样：label 文本 + 空格 + 下拉，2026-12-19 用户口径）', () => {
    const html = renderPage()
    const head = logHead(html)
    expect(head).toContain('>编码')
    expect(head).toContain('>字符集')
    // 标签在各自下拉前面（同一 label 里，文本先于控件）。
    const encodingLabel = head.indexOf('>编码')
    expect(encodingLabel).toBeGreaterThan(0)
    expect(head.indexOf('class="rx-encoding"')).toBeGreaterThan(encodingLabel)
    const charsetLabel = head.indexOf('>字符集')
    expect(charsetLabel).toBeGreaterThan(0)
    expect(head.indexOf('class="rx-charset"')).toBeGreaterThan(charsetLabel)
  })

  it('图标挂现有选项的重新安家：旧勾选框类名不残留（暂停/锁定/日志模式换成图标，换行控件进「⋯」弹层——弹层默认关，首帧不在 DOM）', () => {
    const html = renderPage()
    for (const cls of ['opt-paused', 'opt-locked', 'opt-log-mode', 'opt-wrap', 'opt-wrap-interval']) {
      expect(html, cls).not.toContain(`class="${cls}"`)
    }
    // 弹层默认关（一次只开一个、点外/Esc 收——照面板的收起机制）：弹层容器首帧不在。
    expect(html).not.toContain('class="sr-more-pop"')
  })

  it('卡头图标 title 逐颗对表（票 sr-head-icons-checksum：悬浮即见功能说明，钉住防回退）——暂停图标按 2026-12-19 用户口径读「停止/开始接收显示」', () => {
    const html = renderPage()
    const titles: [string, string][] = [
      // 数据日志卡头四枚（暂停图标的措辞是用户口径；真行为是显示与计数一起停，不是断流）。
      ['icon-paused', 'title="停止/开始接收显示"'],
      ['icon-locked', 'title="锁定"'],
      ['icon-log-mode', 'title="日志模式"'],
      ['icon-more', 'title="更多"'],
      // 数据发送卡头四枚。
      ['icon-send-escape', 'title="解析转义（发送前解析 \\n \\t \\x.. 转义）"'],
      ['icon-send-newline', 'title="自动回车"'],
      ['icon-send-file', 'title="文件数据源"'],
      ['icon-autosend', 'title="定时发送"'],
      // AI 意图行右端的保存图标。
      ['term-download', 'title="保存收发数据"'],
    ]
    for (const [cls, title] of titles) {
      expect(controlTag(html, cls), `${cls} 的悬浮提示`).toContain(title)
    }
  })

  it('计数与清零不在数据日志卡头（迁状态栏，归外壳）：日志卡头里不再有这组缝；数据发送卡头的条数计数也退役了（2026-12-19 用户口径），发送字节数只看状态栏', () => {
    const html = renderPage()
    const head = logHead(html)
    for (const cls of ['counters', 'rx-count', 'tx-count', 'clear-counters']) {
      expect(head, cls).not.toContain(`class="${cls}`)
    }
    expect(html).not.toContain('class="send-counters"')
    expect(html).not.toContain('class="send-tx-count"')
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
    const marks = ['>数据日志<', 'class="rx-encoding"', 'class="rx-charset"', 'class="sr-head-icons"', 'class="icon-btn icon-paused"']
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

  it('数据发送顶行（票 config-popup/05 重排 + 票 sr-head-icons-checksum）：标题 → 编码 → 字符集 → 校验和 → 图标组（转义→回车→文件→闹钟）；条数计数退役（2026-12-19 用户口径，右簇只剩图标组+文件名小片）、发送按钮仍不在本行', () => {
    const html = renderPage()
    expect(html).not.toContain('class="opt-send-hex"')
    expect(html).not.toContain('class="opt-send-ascii"')
    const sendStart = html.indexOf('class="send-area')
    const sendEnd = html.indexOf('class="send-row"', sendStart)
    const head = html.slice(sendStart, sendEnd)
    // 位置按类名 token 认（控件常带多个类），文字记号按子串认。
    const at = (mark: string): number =>
      mark.startsWith('class="') ? classAt(head, mark.slice(7, -1)) : head.indexOf(mark)
    const marks = [
      '>数据发送<',
      'class="tx-encoding"',
      'class="tx-charset"',
      '>校验和',
      'class="opt-checksum"',
      'class="send-head-icons"',
      'class="icon-send-escape"',
      'class="icon-send-newline"',
      'class="icon-send-file"',
      'class="icon-autosend"',
    ]
    let last = -1
    for (const mark of marks) {
      const atMark = at(mark)
      expect(atMark, `${mark} 不在数据发送顶行`).toBeGreaterThan(last)
      last = atMark
    }
    // 发送按钮在发送框行（票 sr-side-groups/01 起的语义），不在卡头。
    expect(head, 'send-button').not.toContain('class="send-button')
    // 旧的面板组形态不许残留（票 05 撤出过渡承载）。
    expect(head).not.toContain('opt-send-escape')
    expect(head).not.toContain('opt-send-file')
    expect(head).not.toContain('opt-send-newline')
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

// ---- 票 config-popup/05：数据发送卡头行图标化。转义/回车是常亮图标开关，
//  文件是图标 + 选中后的文件名小片
//  （「×」取消数据源），闹钟图标开「启用定时发送 + 周期」弹层（现有循环
//  发送 + 周期的重新安家；条数计数退役，2026-12-19 用户口径）；校验和搬
//  左簇带文字标签、选项 None/ADD8/XOR8（票 sr-head-icons-checksum）。交互
//  （点亮、弹层开收、定时真发、小片清除）归 e2e sr.spec，这里钉首帧形态。 ----
describe('发送卡头图标（票 config-popup/05）', () => {
  /** 数据发送卡头行整段（卡头到发送框行之前）。 */
  const sendHead = (html: string): string => {
    const start = html.indexOf('class="send-area')
    const end = html.indexOf('class="send-row"', start)
    return html.slice(start, end)
  }

  it('四枚图标默认不亮（aria-pressed=false、无 lit 档）且都是按钮，title 语义在场；闹钟带 aria-expanded=false', () => {
    const head = sendHead(renderPage())
    for (const cls of ['icon-send-escape', 'icon-send-newline', 'icon-send-file', 'icon-autosend']) {
      const tag = controlTag(head, cls)
      expect(tag.startsWith('<button'), `${cls} 应是按钮`).toBe(true)
      expect(tag, `${cls} 默认不亮`).toMatch(/aria-pressed="false"/)
      expect(tag, `${cls} 默认不亮`).not.toContain('icon-btn-lit')
    }
    expect(controlTag(head, 'icon-send-escape')).toContain('解析转义')
    expect(controlTag(head, 'icon-send-newline')).toContain('自动回车')
    expect(controlTag(head, 'icon-send-file')).toContain('文件数据源')
    expect(controlTag(head, 'icon-autosend')).toContain('定时发送')
    expect(controlTag(head, 'icon-autosend')).toMatch(/aria-expanded="false"/)
  })

  it('校验和搬进左簇（票 sr-head-icons-checksum）：可见文本「校验和」（照编码/字符集式样）、无 title、选项表恰为 None/ADD8/XOR8（wire 值 off/sum8/xor 沿用，CRC16/自定义从界面撤下）', () => {
    const head = sendHead(renderPage())
    // 可见文本在场（label 文本 + 空格 + 下拉，同编码/字符集式样）。
    expect(head).toContain('>校验和')
    // 不再带 title（文字已可见，与编码/字符集同口径）。
    expect(controlTag(head, 'opt-checksum')).not.toMatch(/\stitle=/)
    const at = head.indexOf('class="opt-checksum"')
    const select = head.slice(head.lastIndexOf('<select', at), head.indexOf('</select>', at))
    const options = [...select.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1])
    expect(options).toEqual(['None', 'ADD8', 'XOR8'])
    // wire 值沿用：off/sum8/xor（旧存盘设置读回来不炸）。
    const values = [...select.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1])
    expect(values).toEqual(['off', 'sum8', 'xor'])
    // 左簇位置：排在字符集之后、发送卡头右端图标组之前。
    expect(at).toBeGreaterThan(head.indexOf('class="tx-charset"'))
    expect(at).toBeLessThan(head.indexOf('class="send-head-icons"'))
  })

  it('定时发送弹层常驻 DOM、默认收起（hidden）：启用定时发送开关 + 周期框（ms 后缀）在场，沿用 opt-autosend/opt-autosend-interval 缝', () => {
    const head = sendHead(renderPage())
    const popAt = head.indexOf('class="autosend-pop"')
    expect(popAt, '定时发送弹层缺了').toBeGreaterThan(0)
    const popTag = head.slice(head.lastIndexOf('<div', popAt), head.indexOf('>', popAt) + 1)
    expect(popTag, '弹层默认应收起').toContain('hidden')
    const pop = head.slice(popAt)
    expect(pop).toContain('class="opt-autosend"')
    expect(pop).toContain('class="opt-autosend-interval"')
    expect(pop).toContain('启用定时发送')
    expect(pop).toContain('周期')
  })

  it('文件数据源开着时（page.send_file）：图标亮（lit + aria-pressed）+ 文件名小片在场——小片显文件名末段、title 悬停全文，「×」是取消钮', () => {
    const html = renderPage({ send_file: true, selected_path: '/home/user/cmd/list.txt' })
    const head = sendHead(html)
    const fileTag = controlTag(head, 'icon-send-file')
    expect(fileTag).toMatch(/aria-pressed="true"/)
    expect(fileTag).toContain('icon-btn-lit')
    expect(head).toContain('class="file-chip"')
    expect(head).toContain('>list.txt</span>')
    expect(controlTag(head, 'file-chip-name')).toContain('title="/home/user/cmd/list.txt"')
    expect(controlTag(head, 'file-chip-clear')).toContain('取消文件数据源')
  })

  it('数据源没开时：图标不亮、无小片', () => {
    const head = sendHead(renderPage())
    expect(head).not.toContain('class="file-chip"')
    expect(controlTag(head, 'icon-send-file')).toMatch(/aria-pressed="false"/)
  })

  it('TCP Server 客户端栏 / UDP 远程主机栏仍挂顶行（现有挂点不动），排在本组图标之前（栏带 auto 钉右端、图标组的 auto 让给栏——右簇「栏→图标组→文件名小片」一串贴右）', () => {
    for (const connType of ['tcp-server', 'udp'] as const) {
      const html = renderPage({ conn_type: connType })
      const head = sendHead(html)
      const barMark = connType === 'tcp-server' ? 'class="client-bar"' : 'class="sr-target"'
      const barAt = head.indexOf(barMark)
      expect(barAt, `${barMark} 缺了`).toBeGreaterThan(0)
      expect(barAt).toBeGreaterThan(head.indexOf('class="tx-charset"'))
      expect(classAt(head, 'send-head-icons')).toBeGreaterThan(barAt)
    }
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
