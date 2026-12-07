// 终端页表单的纯逻辑（票 21）。旧版权威是 terminal.py：粘贴换行统一转回车、
// SSH 目标的 ssh:// 形状、串口参数的选项与默认值。纯逻辑归 vitest，不进 Playwright。
import { describe, expect, it } from 'vitest'
import {
  BAUD_RATES,
  DATA_BITS,
  DEFAULT_BAUD,
  DEFAULT_DATA_BITS,
  DEFAULT_FLOW_CONTROL,
  DEFAULT_PARITY,
  DEFAULT_STOP_BITS,
  FLOW_CONTROL,
  PARITY,
  STOP_BITS,
  parseSshPort,
  sshTarget,
  unifyNewlines,
} from './terminalForm'

describe('粘贴换行统一转回车（旧版 paste_to_device）', () => {
  it('CRLF 和 LF 都转成回车', () => {
    expect(unifyNewlines('ls\r\npwd')).toBe('ls\rpwd')
    expect(unifyNewlines('ls\npwd')).toBe('ls\rpwd')
  })

  it('单个回车与别的字符原样保留', () => {
    expect(unifyNewlines('a\rb')).toBe('a\rb')
    expect(unifyNewlines('pacman -Syu')).toBe('pacman -Syu')
  })

  it('空串还是空串，连着的换行逐个转', () => {
    expect(unifyNewlines('')).toBe('')
    expect(unifyNewlines('\r\n\r\n')).toBe('\r\r')
  })
})

describe('SSH 端口输入框的文字转数字（旧版 1~65535 校验）', () => {
  it('正常数字与首尾空白都收', () => {
    expect(parseSshPort('22')).toBe(22)
    expect(parseSshPort(' 2222 ')).toBe(2222)
    expect(parseSshPort('65535')).toBe(65535)
  })

  it('空串、非整数、出界都是无效', () => {
    expect(parseSshPort('')).toBeNull()
    expect(parseSshPort('abc')).toBeNull()
    expect(parseSshPort('22.5')).toBeNull()
    expect(parseSshPort('0')).toBeNull()
    expect(parseSshPort('65536')).toBeNull()
    expect(parseSshPort('-1')).toBeNull()
  })
})

describe('SSH 目标的展示形状（旧版 current_device 的 ssh://[user@]host:port）', () => {
  it('带用户与不带用户两个形状', () => {
    expect(sshTarget('192.168.1.9', 22, 'root')).toBe('ssh://root@192.168.1.9:22')
    expect(sshTarget('192.168.1.9', 2222, '')).toBe('ssh://192.168.1.9:2222')
  })

  it('主机空着按 127.0.0.1，两端空白剪掉', () => {
    expect(sshTarget('', 22, '')).toBe('ssh://127.0.0.1:22')
    expect(sshTarget(' board.local ', 22, ' root ')).toBe('ssh://root@board.local:22')
  })
})

describe('串口参数选项照旧版 send_receive.py（与收发页一致）', () => {
  it('波特率数值升序，默认 115200', () => {
    expect(BAUD_RATES).toEqual([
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
    expect(DEFAULT_BAUD).toBe('115200')
  })

  it('数据位、停止位、校验位、流控的选项与默认值', () => {
    expect(DATA_BITS).toEqual(['8', '7', '6', '5'])
    expect(DEFAULT_DATA_BITS).toBe('8')
    expect(STOP_BITS).toEqual(['1', '1.5', '2'])
    expect(DEFAULT_STOP_BITS).toBe('1')
    expect(PARITY).toEqual(['None', 'Even', 'Odd'])
    expect(DEFAULT_PARITY).toBe('None')
    expect(FLOW_CONTROL).toEqual(['无', '硬件 RTS/CTS', '软件 XON/XOFF'])
    expect(DEFAULT_FLOW_CONTROL).toBe('无')
  })
})
