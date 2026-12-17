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
  /** 连接参数区整体（页面种类连接选择等）与终端页串口/SSH 表单：断开与已连接
   *  都可编辑，只有连接中置灰（票 sr-side-groups/03 追认的 connecting 置灰照旧；
   *  「open 也置灰」随票 panel-create-draft/02 退役——页签「⋯」弹层里已连接
   *  时表单照常可改，不再折叠成摘要）。 */
  readonly params: boolean
  /** 串口参数组：只属 serial。连接参数区的互斥子区，跟着 params 收口。 */
  readonly serialParams: boolean
  /** 远程主机组（TCP Client 的远端，含 UDP 远程历史输入框的归属）：只属
   *  tcp_client 与 udp。 */
  readonly remoteHost: boolean
  /** 本机地址组（本机地址+端口）：只属 tcp_server 与 udp（UDP 的本机地址是
   *  bind 收口；远程主机栏只管发往哪儿，归 remoteHost 组）。 */
  readonly listenAddr: boolean
  /** UDP 远程主机栏（发送目标）：断开可先填、连接中可改（换目标接着发，
   *  旧 remote_edit 语义），connecting 置灰。 */
  readonly udpRemote: boolean
}

// 不变量：全种类选项（字符集、自动换行、HEX/ASCII 等）恒可用，不随连接状态
// 与种类变化——矩阵里没有它们的行，组件也不为它们挂 disabled。

/** 连接状态 × 连接种类 → 各控件组可用性。操作区只认已连接（过渡态不半可用）；
 *  参数区在断开与已连接可编辑，只有连接中置灰（票 sr-side-groups/03 追认照
 *  spec 原文；已连接可改是票 panel-create-draft/02 的「已连接时表单照常可改」）。 */
export function usabilityOf(state: PageState, connType: ConnType): Usability {
  const connected = state === 'open'
  const closed = state === 'closed'
  const editable = state !== 'connecting'
  return {
    actions: connected,
    params: editable,
    serialParams: editable && connType === 'serial',
    remoteHost: editable && (connType === 'tcp_client' || connType === 'udp'),
    listenAddr: editable && (connType === 'tcp_server' || connType === 'udp'),
    udpRemote: closed || connected,
  }
}
