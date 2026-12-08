// 终端页表单的纯逻辑（票 21）。旧版权威是 terminal.py：粘贴换行统一转回车、
// SSH 目标的 ssh:// 形状、SSH 端口校验。纯逻辑归 vitest，不进 Playwright。
// 串口参数选项表的向量在 serialOptions.test.ts（两页共用，评审 A）。
import { describe, expect, it } from 'vitest'
import { parseSshPort, sshTarget, unifyNewlines } from './terminalForm'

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

  it('科学计数与正负号不是端口：数字字面量混进来也算无效（评审 C）', () => {
    expect(parseSshPort('2e2')).toBeNull()
    expect(parseSshPort('+22')).toBeNull()
    expect(parseSshPort('0x16')).toBeNull()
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
