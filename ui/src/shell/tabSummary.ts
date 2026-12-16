// 页签连接摘要的文案折算（票 config-popup/02）：连接打开后页签文本 =
// 「类型 · 目标」，未连接维持页名。摘要数据取核心既有连接状态（PageInfo 的
// conn_type/target，本地接口零改动），这里只做「类型 + 目标 → 文案」的折算；
// 连接段里折叠摘要的「类型 · 目标」一行与页签同源同文案（同一个函数）。
// 等宽字体、超长省略号与悬停全文是页签样式的活（.tab-title-conn），不在这层。

/** 连接类型的界面标签：收发页四型（旧版 conn_type_combo 的四格）加终端页的
 *  SSH。不认识的 wire 值照抄——界面不发明类型。 */
export function connTypeLabel(connType: string): string {
  switch (connType) {
    case 'serial':
      return '串口'
    case 'tcp-client':
      return 'TCP Client'
    case 'tcp-server':
      return 'TCP Server'
    case 'udp':
      return 'UDP'
    case 'ssh':
      return 'SSH'
    default:
      return connType
  }
}

/** 页签摘要文本：「类型 · 目标」。只在页面已打开时用（未连接维持页名）。 */
export function tabSummaryText(connType: string, target: string): string {
  return `${connTypeLabel(connType)} · ${target}`
}
