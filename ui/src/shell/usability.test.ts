// 可用性矩阵测试（票 ui-availability/01）：钉在唯一缝 usabilityOf 上，只测
// 判定输出的状态 × 种类全组合矩阵，不测组件内部（先例照 pagePos 六口径）。
// 口径：操作区只在已连接可用；连接参数区在断开与已连接都可编辑、只有连接中
// 置灰（票 panel-create-draft/02：页签「⋯」弹层里已连接时表单照常可改，取代
// 票 sr-side-groups/03 的「open 也置灰」——那时已连接折叠成摘要，表单不渲染）；
// 互斥组按连接种类——串口参数只属 serial、远程主机组属 tcp_client 与 udp
// （UDP 远程历史随远程主机组）、本机地址组属 tcp_server 与 udp（UDP 的本机
// 地址是 bind 收口，2026-12 双地址恢复）；字符集、换行、HEX/ASCII 这类全种类
// 选项恒可用。
import { describe, expect, it } from 'vitest'
import { usabilityOf } from './usability'

const CONN_TYPES = ['serial', 'tcp_client', 'tcp_server', 'udp', 'ssh'] as const

describe('usabilityOf 状态 × 种类矩阵', () => {
  it('操作区只在 open 可用，connecting 等同断开态', () => {
    for (const connType of CONN_TYPES) {
      expect(usabilityOf('closed', connType).actions).toBe(false)
      expect(usabilityOf('connecting', connType).actions).toBe(false)
      expect(usabilityOf('open', connType).actions).toBe(true)
    }
  })

  it('连接参数区 closed 与 open 都可编辑，只有 connecting 置灰（票 panel-create-draft/02：已连接时表单照常可改）', () => {
    for (const connType of CONN_TYPES) {
      expect(usabilityOf('closed', connType).params).toBe(true)
      expect(usabilityOf('connecting', connType).params).toBe(false)
      expect(usabilityOf('open', connType).params).toBe(true)
    }
  })

  it('串口参数组只属 serial，其余种类置灰', () => {
    for (const connType of CONN_TYPES) {
      const expected = connType === 'serial'
      expect(usabilityOf('closed', connType).serialParams).toBe(expected)
    }
  })

  it('远程主机组属 tcp_client 与 udp（UDP 远程历史随远程主机组），其余置灰', () => {
    expect(usabilityOf('closed', 'tcp_client').remoteHost).toBe(true)
    expect(usabilityOf('closed', 'udp').remoteHost).toBe(true)
    expect(usabilityOf('closed', 'serial').remoteHost).toBe(false)
    expect(usabilityOf('closed', 'tcp_server').remoteHost).toBe(false)
    expect(usabilityOf('closed', 'ssh').remoteHost).toBe(false)
  })

  it('本机地址组属 tcp_server 与 udp（UDP 的本机地址是 bind 收口），其余置灰', () => {
    for (const connType of CONN_TYPES) {
      const expected = connType === 'tcp_server' || connType === 'udp'
      expect(usabilityOf('closed', connType).listenAddr).toBe(expected)
    }
  })

  it('UDP 远程主机栏（发送目标）断开与连接中都可填，connecting 置灰（换目标接着发，旧 remote_edit 语义）', () => {
    expect(usabilityOf('closed', 'udp').udpRemote).toBe(true)
    expect(usabilityOf('open', 'udp').udpRemote).toBe(true)
    expect(usabilityOf('connecting', 'udp').udpRemote).toBe(false)
  })

  it('互斥组跟着参数区收口：连接中各互斥组一并置灰', () => {
    // 互斥组是连接参数区的子区：参数区置灰（connecting）时子区没有单独亮着的道理。
    expect(usabilityOf('connecting', 'serial')).toMatchObject({
      params: false,
      serialParams: false,
    })
    expect(usabilityOf('connecting', 'udp')).toMatchObject({
      params: false,
      remoteHost: false,
      listenAddr: false,
    })
    expect(usabilityOf('connecting', 'tcp_server')).toMatchObject({
      params: false,
      listenAddr: false,
    })
  })

  it('已连接时各互斥组同样可编辑（参数区在 open 可编辑，子区跟着放行——按种类的互斥不变）', () => {
    expect(usabilityOf('open', 'serial')).toMatchObject({
      params: true,
      serialParams: true,
      remoteHost: false,
      listenAddr: false,
    })
    expect(usabilityOf('open', 'tcp_client')).toMatchObject({
      params: true,
      remoteHost: true,
      listenAddr: false,
    })
    expect(usabilityOf('open', 'udp')).toMatchObject({
      params: true,
      remoteHost: true,
      listenAddr: true,
    })
    expect(usabilityOf('open', 'tcp_server')).toMatchObject({
      params: true,
      remoteHost: false,
      listenAddr: true,
    })
  })
})
