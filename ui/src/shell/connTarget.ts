// 核心目标串 → 连接表单的播种（票 panel-create-draft/02）。页签「⋯」的弹层
// 给已存在页面的连接段安了家：弹层声称在管这一页的连接，表单就至少得显示
// 核心报的那个目标（PageInfo.target），不能让「断开/按新参数重连」对着一份
// 空白或别人的表单。这里是纯折算：目标串按连接种类拆成表单字段，拆不开给
// null（调用方保持表单原样）。何时采纳（挂载时、核心报的目标变化的沿上）
// 归页面组件。
//
// wire 形状（crates/dbg-app page.rs 的 info()/current_device()）：
// - serial：串口设备路径；
// - tcp-client / tcp-server / udp：`主机:端口`（拆法与 UDP 远程主机同一条
//   规则 splitRemote——按最后一个冒号，IPv6 字面量也拆得开）；
// - ssh：`ssh://[user@]host:port`（terminalForm.sshTarget 的逆）。

import { splitRemote } from './sendReceive/logic'
import type { SerialConnectForm } from './sendReceive/logic'
import type { PageInfo } from '../generated/PageInfo'

/** 目标串拆出来的表单字段：哪几样有值就看连接种类（串口只有 device，SSH 多
 *  一个 user）。 */
export interface ConnTargetSeed {
  device?: string
  host?: string
  port?: string
  user?: string
}

/** `ssh://[user@]host:port` 拆回三样；形状不对或端口非法给 null。 */
function parseSshTarget(target: string): ConnTargetSeed | null {
  if (!target.startsWith('ssh://')) {
    return null
  }
  const body = target.slice('ssh://'.length)
  const at = body.indexOf('@')
  const user = at >= 0 ? body.slice(0, at) : ''
  const net = splitRemote(at >= 0 ? body.slice(at + 1) : body)
  if (net === null) {
    return null
  }
  return { host: net.host, port: String(net.port), user }
}

/** 核心报的目标串折算成表单播种；空目标（还没连过）、不认识的类型、拆不开
 *  的形状一律 null。 */
export function seedFromTarget(connType: string, target: string): ConnTargetSeed | null {
  if (target === '') {
    return null
  }
  if (connType === 'serial') {
    return { device: target }
  }
  if (connType === 'tcp-client' || connType === 'tcp-server' || connType === 'udp') {
    const net = splitRemote(target)
    return net === null ? null : { host: net.host, port: String(net.port) }
  }
  if (connType === 'ssh') {
    return parseSshTarget(target)
  }
  return null
}

/**
 * 页面信息里的串口五参数（票 panel-create-draft/06）折算成表单值。串口模式
 * 的页面才带（网络与 SSH 页面是 null），非串口页调用方保持表单默认——表单
 * 从此如实反映核心那头连着的参数，不再对着默认值说谎。
 */
export function seedSerialParams(page: PageInfo): SerialConnectForm | null {
  const params = page.serial_params
  if (!params) {
    return null
  }
  return {
    baud: String(params.baud),
    dataBits: String(params.data_bits),
    stopBits: String(params.stop_bits),
    parity: params.parity,
    flowControl: params.flow_control,
  }
}
