// 可用性矩阵测试（票 ui-availability/01）：钉在唯一缝 usabilityOf 上，只测
// 判定输出的状态 × 种类全组合矩阵，不测组件内部（先例照 pagePos 六口径）。
// 口径：操作区只在已连接可用；连接参数区只在断开/连接中可编辑（connecting
// 等同断开态）；互斥组按连接种类——串口参数只属 serial、远程主机组属
// tcp_client 与 udp（UDP 远程历史随远程主机组）、监听地址组只属 tcp_server；
// 字符集、换行、HEX/ASCII 这类全种类选项恒可用。
import { describe, expect, it } from 'vitest'
import type { PageState } from '../generated/PageState'
import { usabilityOf } from './usability'

const STATES: PageState[] = ['closed', 'connecting', 'open']
const CONN_TYPES = ['serial', 'tcp_client', 'tcp_server', 'udp', 'ssh'] as const

describe('usabilityOf 状态 × 种类矩阵', () => {
  it('操作区只在 open 可用，connecting 等同断开态', () => {
    for (const connType of CONN_TYPES) {
      expect(usabilityOf('closed', connType).actions).toBe(false)
      expect(usabilityOf('connecting', connType).actions).toBe(false)
      expect(usabilityOf('open', connType).actions).toBe(true)
    }
  })

  it('连接参数区只在 closed / connecting 可编辑，open 置灰', () => {
    for (const connType of CONN_TYPES) {
      expect(usabilityOf('closed', connType).params).toBe(true)
      expect(usabilityOf('connecting', connType).params).toBe(true)
      expect(usabilityOf('open', connType).params).toBe(false)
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

  it('监听地址组只属 tcp_server，其余置灰', () => {
    for (const connType of CONN_TYPES) {
      const expected = connType === 'tcp_server'
      expect(usabilityOf('closed', connType).listenAddr).toBe(expected)
    }
  })

  it('全种类选项（字符集、换行、HEX/ASCII）恒可用，任何组合不置灰', () => {
    for (const state of STATES) {
      for (const connType of CONN_TYPES) {
        expect(usabilityOf(state, connType).universal).toBe(true)
      }
    }
  })

  it('互斥组跟着连接状态收口：连接后参数区各互斥组一并置灰', () => {
    // 互斥组是连接参数区的子区：参数区置灰（open）时子区没有单独亮着的道理。
    expect(usabilityOf('open', 'serial')).toMatchObject({
      params: false,
      serialParams: false,
    })
    expect(usabilityOf('open', 'udp')).toMatchObject({
      params: false,
      remoteHost: false,
    })
    expect(usabilityOf('open', 'tcp_server')).toMatchObject({
      params: false,
      listenAddr: false,
    })
  })
})
