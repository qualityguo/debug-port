// 页面设置面板的首帧渲染（票 config-popup/01 骨架、票 02 连接段进场）：照
// SendReceivePage.test.ts 的 renderToString 先例——vitest 环境是 node，只看
// 首帧的渲染输出，不碰 WebSocket 与交互（面板开合、建页、外点收起、连接段
// 内容跟随这些交互归 e2e config-popup.spec）。
// 票 02 起连接段不再是占位：面板只画「挂载点」（三个内容槽），连接段与收发
// 设置段的真实内容由当前页面 portal 进来（槽位经回调 ref 交给外壳再传页面）
// ——所以首帧输出里是空槽，控件在场与否归页面侧的渲染测试与 e2e。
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
  return renderToString(
    createElement(ConfigPanel, {
      current,
      onCreatePage: () => {},
      bindConn: () => {},
      bindSend: () => {},
    }),
  )
}

describe('页面设置面板骨架（票 config-popup/01）', () => {
  it('顶部「新建页面」区在前：标题 + 两枚按钮；分隔线之下是连接段', () => {
    const html = renderPanel()
    const marks = [
      '>新建页面</',
      'class="create-grid"',
      '＋ 收发页',
      '＋ 终端页',
      'class="panel-sep"',
      'data-panel-slot="conn"',
    ]
    let last = -1
    for (const mark of marks) {
      const at = html.indexOf(mark)
      expect(at, `${mark} 应按文档序出现`).toBeGreaterThan(last)
      last = at
    }
  })

  it('收发页：连接段 + 发送设置两个内容槽（发送设置是票 05 前的过渡承载；接收设置的槽已随票 03 打散进数据日志卡头撤出）；槽是空的，内容由页面 portal 进来', () => {
    const html = renderPanel()
    // 两个挂载点按文档序；分段标题随内容走（页面那段自带分组标题），面板不重复画。
    const marks = [
      'data-panel-slot="conn"',
      'data-panel-slot="send"',
    ]
    let last = -1
    for (const mark of marks) {
      const at = html.indexOf(mark)
      expect(at, `${mark} 应按文档序出现`).toBeGreaterThan(last)
      last = at
    }
    // 接收设置的槽退役（票 config-popup/03）。
    expect(html).not.toContain('data-panel-slot="receive"')
    // 面板自身不画任何连接控件与分组标题——它们由页面段自带（直迁不双写）。
    for (const cls of ['conn-type', 'conn-device', 'serial-baud', 'conn-toggle', 'state-pill', 'opt-wrap', 'opt-autosend']) {
      expect(html, `${cls} 该由页面 portal 进来，面板不双写`).not.toContain(`class="${cls}`)
    }
    expect(html).not.toContain('>连接</div>')
    // 票 01 的占位文案退役：真实内容进场后不再「将出现在这里」。
    expect(html).not.toContain('将出现在这里')
  })

  it('终端页：只有连接段一个槽（左栏连接组直迁；接收设置票 03 已撤、发送设置是收发页专属的过渡承载，终端页都没有）', () => {
    const html = renderPanel(pageOf({ plugin: 'terminal', title: '终端' }))
    expect(html).toContain('data-panel-slot="conn"')
    expect(html).not.toContain('data-panel-slot="receive"')
    expect(html).not.toContain('data-panel-slot="send"')
  })

  it('没有页面时照实说，不冒出页面名', () => {
    const html = renderPanel(null)
    expect(html).toContain('没有页面')
    expect(html).not.toContain('「收发」')
    // 没有页面就没有槽：portal 无处可挂。
    expect(html).not.toContain('data-panel-slot')
  })
})
