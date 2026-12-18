// 新建页面面板的首帧渲染（票 config-popup/01 骨架、票 panel-create-draft/01
// 建页改草稿 + 职责分离收窄，票 device-pop-cap/01 打开默认展开草稿）：照
// SendReceivePage.test.ts 的 renderToString 先例——vitest 环境是 node，只看
// 首帧的渲染输出，不碰 WebSocket 与交互（面板开合、草稿确认、外点收起这些
// 交互归 e2e config-popup/tab-shell）。
// 面板只管新建（职责分离）：上面两枚种类 TAB 常驻，分隔线之下恒是草稿（由
// 外壳组装传进来，这里以占位节点代理）——打开默认收发页展开，中性提示随
// 返回按钮一起退役；已存在页面的连接段不再进面板——没有 data-panel-slot，
// 也没有任何页面连接控件。
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ConfigPanel } from './configPanel'

function renderPanel(draftKind: 'send_receive' | 'terminal' = 'send_receive'): string {
  return renderToString(
    createElement(ConfigPanel, {
      draftKind,
      // 草稿本体由外壳组装传进来，这里以最小的占位节点代理（面板只画不组装）。
      draft: createElement('div', { 'data-draft': draftKind }),
      onPickKind: () => {},
    }),
  )
}

describe('新建页面面板骨架（票 config-popup/01，panel-create-draft/01 职责分离收窄）', () => {
  it('顶部「新建页面」区在前：标题 + 两枚 TAB；分隔线之下就是草稿（默认收发页展开——票 device-pop-cap/01，中性提示退场）', () => {
    const html = renderPanel()
    const marks = [
      '>新建页面</',
      'class="create-grid"',
      '>收发页<',
      '>终端页<',
      'class="panel-sep"',
      'data-draft="send_receive"',
    ]
    let last = -1
    for (const mark of marks) {
      const at = html.indexOf(mark)
      expect(at, `${mark} 应按文档序出现`).toBeGreaterThan(last)
      last = at
    }
    // 打开默认展开收发页草稿：选中的 TAB 按压态亮出，另一枚抬起。
    expect(html).toContain('aria-pressed="true">收发页<')
    expect(html).toContain('aria-pressed="false">终端页<')
    // 中性提示随返回按钮一起退役（票 device-pop-cap/01）。
    expect(html).not.toContain('在上方选择要新建的页面种类')
  })

  it('建页按钮去加号（票 panel-create-draft/01）：读作页面 TAB，不再读作「加一个」', () => {
    const html = renderPanel()
    expect(html).toContain('>收发页<')
    expect(html).toContain('>终端页<')
    expect(html).not.toContain('＋ 收发页')
    expect(html).not.toContain('＋ 终端页')
  })

  it('面板只管新建（职责分离）：已存在页面的连接段不进面板——没有槽位，也没有页面连接控件', () => {
    const html = renderPanel()
    // config-popup/02 立的 portal 槽随承载撤出（连接管理归票 02 的新入口）。
    expect(html).not.toContain('data-panel-slot')
    // 面板自身不画任何连接控件与分组标题——草稿表单由外壳组装传进来（这里
    // 是占位节点），页面的连接段另有其路。
    for (const cls of ['conn-type', 'conn-device', 'serial-baud', 'conn-toggle', 'conn-state', 'term-mode', 'term-summary', 'state-pill']) {
      expect(html, `${cls} 不该在只管新建的面板里`).not.toContain(`class="${cls}`)
    }
    expect(html).not.toContain('>连接</div>')
  })
})

describe('草稿形态（票 panel-create-draft/01：种类 TAB 常驻，连接栏就是草稿）', () => {
  it('换种类：上面的两枚 TAB 原地不动（选中那枚按压态亮出），分隔线之下换成该种类的草稿', () => {
    const html = renderPanel('terminal')
    const marks = [
      '>新建页面</',
      'class="create-grid"',
      'aria-pressed="false">收发页<',
      'aria-pressed="true">终端页<',
      'class="panel-sep"',
      'data-draft="terminal"',
    ]
    let last = -1
    for (const mark of marks) {
      const at = html.indexOf(mark)
      expect(at, `${mark} 应按文档序出现`).toBeGreaterThan(last)
      last = at
    }
  })

  it('没有页面时草稿照样在场（第一条页面就从草稿建出来）：面板不依赖任何页面状态', () => {
    const html = renderPanel('send_receive')
    expect(html).toContain('aria-pressed="true">收发页<')
    expect(html).toContain('data-draft="send_receive"')
    // 「没有页面」的占位文案退役：面板与页面清单无关。
    expect(html).not.toContain('没有页面')
  })

  it('落点由外壳给（票 panel-create-draft/02：面板是页签「＋」的弹层，不在页签栏的 React 树里，CSS 锚不到入口）：style 原样落到根节点', () => {
    const html = renderToString(
      createElement(ConfigPanel, {
        draftKind: 'send_receive',
        draft: createElement('div', { 'data-draft': 'send_receive' }),
        onPickKind: () => {},
        style: { top: 39, left: 932 },
      }),
    )
    expect(html.startsWith('<div class="config-panel" id="config-panel" style="top:39px;left:932px"')).toBe(
      true,
    )
  })
})
