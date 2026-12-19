// 核心目标串 → 连接表单播种（票 panel-create-draft/02）：页签「⋯」弹层要给
// 已存在页面的连接段播种——收发页的表单态挂载时是空的（设备 ''，从不读
// page.target），一个声称在管这页连接的弹层不能显示别的设备。期望值全是独立
// 字面量（ PageInfo.target 的 wire 形状：串口设备路径 / `主机:端口` /
// `ssh://[user@]host:port`），SSH 那条再用 terminalForm.sshTarget 的正向
// 折算做往返。
import { describe, expect, it } from 'vitest'
import { seedFromTarget, seedSerialParams } from './connTarget'
import { sshTarget } from './terminalForm'
import type { PageInfo } from '../generated/PageInfo'

describe('seedFromTarget：核心目标串折算成连接表单的播种', () => {
  it('串口：目标就是设备路径', () => {
    expect(seedFromTarget('serial', '/dev/ttyUSB0')).toEqual({ device: '/dev/ttyUSB0' })
  })

  it('收发页网络三型：`主机:端口` 按最后一个冒号拆（splitRemote 同一条规则）', () => {
    expect(seedFromTarget('tcp-client', '10.0.0.2:5000')).toEqual({
      host: '10.0.0.2',
      port: '5000',
    })
    expect(seedFromTarget('tcp-server', '0.0.0.0:25600')).toEqual({
      host: '0.0.0.0',
      port: '25600',
    })
    expect(seedFromTarget('udp', '[::]:7000')).toEqual({ host: '[::]', port: '7000' })
  })

  it('SSH：`ssh://[user@]host:port` 拆回主机/端口/用户（terminalForm.sshTarget 的逆）', () => {
    expect(seedFromTarget('ssh', 'ssh://root@192.168.1.20:2222')).toEqual({
      host: '192.168.1.20',
      port: '2222',
      user: 'root',
    })
    expect(seedFromTarget('ssh', 'ssh://192.168.1.20:22')).toEqual({
      host: '192.168.1.20',
      port: '22',
      user: '',
    })
  })

  it('SSH 往返：sshTarget 拼出来的目标串拆得回原样的主机/端口/用户', () => {
    for (const [host, port, user] of [
      ['10.0.0.9', 22, 'root'],
      ['board.local', 2222, 'dev'],
      ['10.0.0.9', 1, ''],
    ] as const) {
      expect(seedFromTarget('ssh', sshTarget(host, port, user))).toEqual({
        host,
        port: String(port),
        user,
      })
    }
  })

  it('空目标（还没连过）或拆不开的目标不播种（null）', () => {
    expect(seedFromTarget('serial', '')).toBeNull()
    expect(seedFromTarget('tcp-client', '')).toBeNull()
    expect(seedFromTarget('ssh', '')).toBeNull()
    // 没有端口 / 端口越界 / 不是 ssh:// 形状。
    expect(seedFromTarget('tcp-client', 'not-a-target')).toBeNull()
    expect(seedFromTarget('tcp-client', '10.0.0.2:0')).toBeNull()
    expect(seedFromTarget('tcp-client', '10.0.0.2:70000')).toBeNull()
    expect(seedFromTarget('ssh', 'ssh://root@host')).toBeNull()
    expect(seedFromTarget('ssh', 'root@192.168.1.20:22')).toBeNull()
    // 不认识的类型不发明形状。
    expect(seedFromTarget('can', '/dev/ttyUSB0')).toBeNull()
  })
})

describe('seedSerialParams：页面信息的串口五参数折算成表单值（票 panel-create-draft/06）', () => {
  it('串口页：五样按表单形状折算（数值转字符串，标签原样）', () => {
    const page = {
      serial_params: { baud: 9600, data_bits: 7, stop_bits: 2, parity: 'even', flow_control: 'rtscts' },
    } as PageInfo
    expect(seedSerialParams(page)).toEqual({
      baud: '9600',
      dataBits: '7',
      stopBits: '2',
      parity: 'even',
      flowControl: 'rtscts',
    })
  })

  it('网络与 SSH 页没有串口参数：null（表单保持默认）', () => {
    expect(seedSerialParams({} as PageInfo)).toBeNull()
    expect(seedSerialParams({ serial_params: null } as PageInfo)).toBeNull()
  })
})
