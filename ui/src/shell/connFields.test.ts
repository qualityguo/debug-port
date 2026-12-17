// 连接表单共享形态的首帧渲染（票 panel-create-draft/01）：SerialParamRows
// 与 DeviceSelect 从收发页/终端页抽出来、新建草稿第三处共用——这里的断言
// 钉「同一份 JSX」的形状：行式结构、标签文字、类名缝（e2e 靠它们定位）、
// 选项表与默认值。选项与默认值的期望用独立字面量，不引常量，免得「常量等于
// 自己」的恒真断言（SendReceivePage.test.ts 的先例）。deviceOptions 的兜底
// 规则是纯逻辑，直接单测。
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DeviceSelect, SerialParamRows } from './connFields'
import { deviceOptions } from './serialOptions'
import type { SerialConnectForm } from './sendReceive/logic'

const form: SerialConnectForm = {
  baud: '115200',
  dataBits: '8',
  stopBits: '1',
  parity: 'none',
  flowControl: 'none',
}

const renderRows = (value: SerialConnectForm = form, disabled = false): string =>
  renderToString(
    createElement(SerialParamRows, {
      value,
      disabled,
      onChange: () => {},
    }),
  )

describe('串口五参数行（收发页/终端页/新建草稿三处同一份 JSX）', () => {
  it('每字段一行式（term-row，标签 span 在左），控件类名缝逐个在场（conn-device 之外的收发页 e2e 缝 + 新草稿共用）', () => {
    const html = renderRows()
    const marks = [
      'class="serial-baud"',
      'class="serial-data-bits"',
      'class="serial-stop-bits"',
      'class="serial-parity"',
      'class="serial-flow-control"',
    ]
    for (const mark of marks) {
      const at = html.indexOf(mark)
      expect(at, `${mark} 缺了`).toBeGreaterThan(0)
      // 行式：控件往前找最近的 term-row，标签 span 在它里面。
      const rowStart = html.lastIndexOf('class="term-row"', at)
      expect(rowStart, `${mark} 不在行式行里`).toBeGreaterThan(0)
      expect(html.slice(rowStart, at)).toContain('<span>')
    }
    // 标签文字（收发页/终端页逐字段一致的那份）。
    for (const label of ['波特率', '数据位', '停止位', '校验位', '流控']) {
      expect(html).toContain(`<span>${label}</span>`)
    }
  })

  it('选项表与默认选中（独立字面量，照旧版 send_receive.py 的表格对过）', () => {
    const html = renderRows()
    const optionsOf = (cls: string): string[] => {
      const at = html.indexOf(`class="${cls}"`)
      const select = html.slice(html.lastIndexOf('<select', at), html.indexOf('</select>', at))
      return [...select.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1] ?? '')
    }
    expect(optionsOf('serial-baud')).toEqual([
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
    expect(optionsOf('serial-data-bits')).toEqual(['8', '7', '6', '5'])
    expect(optionsOf('serial-stop-bits')).toEqual(['1', '2'])
    expect(optionsOf('serial-parity')).toEqual(['无', '奇', '偶'])
    expect(optionsOf('serial-flow-control')).toEqual(['无', 'RTS-CTS', 'XON-XOFF'])
    // 默认选中随传入的值走（受控）：首帧按 SerialConnectForm 的默认档。
    expect(/<option[^>]*selected[^>]*>115200<\/option>/.test(html)).toBe(true)
    // selected 与 value 属性的次序不在断言里（React 的输出次序是它的自由）。
    const noneTag = html.slice(
      html.lastIndexOf('<option', html.indexOf('>无</option>')),
      html.indexOf('>无</option>') + 1,
    )
    expect(noneTag, '校验默认选中「无」').toContain('selected')
    expect(noneTag).toContain('value="none"')
  })

  it('disabled 如实上控件（收发页/终端页各自折算后传入；草稿恒传 false）', () => {
    const disabled = renderRows(form, true)
    for (const cls of ['serial-baud', 'serial-parity', 'serial-flow-control']) {
      const at = disabled.indexOf(`class="${cls}"`)
      const tag = disabled.slice(disabled.lastIndexOf('<select', at), disabled.indexOf('>', at) + 1)
      expect(tag, cls).toMatch(/\sdisabled[=\s/>]/)
    }
    const enabled = renderRows(form, false)
    expect(enabled).not.toMatch(/<select[^>]*disabled/)
  })
})

describe('设备下拉与选项兜底（deviceOptions）', () => {
  const ports = [
    { port: '/dev/ttyUSB0', description: 'CP2102' },
    { port: '/dev/ttyS0', description: null },
  ]

  it('触发钮文案：空清单亮空态「(未检测到串口设备)」；有清单亮「端口  描述」，无描述只亮路径；value 不在清单亮第一条（原生 select 的显示规则）', () => {
    const html = renderToString(
      createElement(DeviceSelect, {
        className: 'conn-device',
        value: '',
        options: [],
        disabled: false,
        onChange: () => {},
      }),
    )
    expect(html).toContain('>(未检测到串口设备)</span>')
    const withPorts = renderToString(
      createElement(DeviceSelect, {
        className: 'conn-device',
        value: '/dev/ttyUSB0',
        options: ports,
        disabled: false,
        onChange: () => {},
      }),
    )
    expect(withPorts).toContain('>/dev/ttyUSB0  CP2102</span>')
    expect(withPorts).not.toContain('未检测到串口设备')
    // 候选弹层首帧收起（renderToString 不跑 effect，也到不了交互态）。
    expect(withPorts).not.toContain('device-pop')
    const stale = renderToString(
      createElement(DeviceSelect, {
        className: 'conn-device',
        value: '/dev/pts/9',
        options: ports,
        disabled: false,
        onChange: () => {},
      }),
    )
    expect(stale).toContain('>/dev/ttyUSB0  CP2102</span>')
  })

  it('形态：触发钮是 button（e2e 的缝同名换了控制形态），listbox 语义与实例专属锚点在场', () => {
    const html = renderToString(
      createElement(DeviceSelect, {
        className: 'conn-device',
        value: '',
        options: [],
        disabled: true,
        onChange: () => {},
      }),
    )
    const tag = html.slice(html.indexOf('<button'), html.indexOf('>', html.indexOf('<button')) + 1)
    expect(tag, '触发钮是 button').toContain('<button')
    expect(tag).toContain('class="device-trigger conn-device"')
    expect(tag).toMatch(/\sdisabled[=\s/>]/)
    expect(tag).toContain('aria-haspopup="listbox"')
    expect(tag).toContain('aria-expanded="false"')
    expect(tag).toContain('aria-label="设备"')
    expect(html).toMatch(/data-device-anchor="[^"]+"/)
  })

  it('兜底：已选的设备路径总在清单里（扫描够不到的目标不因扫描而消失）', () => {
    expect(deviceOptions(ports, '')).toEqual(ports)
    expect(deviceOptions(ports, '/dev/ttyUSB0')).toEqual(ports)
    const withStale = deviceOptions(ports, '/dev/pts/3')
    expect(withStale[0]).toEqual({ port: '/dev/pts/3', description: null })
    expect(withStale.slice(1)).toEqual(ports)
  })
})
