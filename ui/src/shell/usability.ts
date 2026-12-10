// 可用性推导（票 ui-availability/01，spec 决定 1、3、4）：控件可用性由连接
// 状态与连接种类推导，可用的亮、不可用的灰且真不可点。这是外壳视图推导，
// 不是新状态（ADR 0002）：输入只有外壳已有的 PageState 与连接种类，输出是
// 各控件组的可用判定，收发页与终端页各自消费自己的那部分。置灰 = 真
// disabled（原生语义），点了不弹提示——提示路径随置灰退场。

import type { PageState } from '../generated/PageState'

/** 连接种类：收发页 serial / tcp_client / tcp_server / udp，终端页 serial / ssh。 */
export type ConnType = 'serial' | 'tcp_client' | 'tcp_server' | 'udp' | 'ssh'

/** 各控件组的可用判定：true 可用（亮、可点），false 置灰（真 disabled）。 */
export interface Usability {
  /** 操作区：发送框、发送六项、文件数据源、循环发送、记录、清零。只在已连接可用。 */
  readonly actions: boolean
  /** 连接参数区整体（页面种类连接选择等）与终端页串口/SSH 表单：只在断开/连接中可编辑。 */
  readonly params: boolean
  /** 串口参数组：只属 serial。连接参数区的互斥子区，跟着 params 收口。 */
  readonly serialParams: boolean
  /** 远程主机组（含 UDP 远程历史）：只属 tcp_client 与 udp。 */
  readonly remoteHost: boolean
  /** 监听地址组（本机监听地址+端口）：只属 tcp_server。 */
  readonly listenAddr: boolean
  /** 全种类选项：字符集、自动换行、HEX/ASCII 等，恒可用。 */
  readonly universal: boolean
}

/** 连接状态 × 连接种类 → 各控件组可用性。connecting 等同断开态（过渡态不半可用）。 */
export function usabilityOf(state: PageState, connType: ConnType): Usability {
  const connected = state === 'open'
  const params = !connected
  return {
    actions: connected,
    params,
    serialParams: params && connType === 'serial',
    remoteHost: params && (connType === 'tcp_client' || connType === 'udp'),
    listenAddr: params && connType === 'tcp_server',
    universal: true,
  }
}
