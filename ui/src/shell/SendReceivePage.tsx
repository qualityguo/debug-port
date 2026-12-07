// 收发页占位组件（票 18）：页面区先按种类挂上组件、把页面信息亮出来。
// 连接区、接收区、发送区是票 20 的。
import type { PageInfo } from '../generated/PageInfo'

/** 连接三态的文案（照核心 PageInfo.state 的三个值）。 */
const STATE_TEXT: Record<string, string> = {
  closed: '已关闭',
  connecting: '连接中',
  open: '已打开',
}

export function SendReceivePage({ page }: { page: PageInfo }) {
  const state = STATE_TEXT[page.state] ?? page.state
  return (
    <div className="send-receive">
      <p className="page-info">
        {page.title}（{page.conn_type}）
        {page.target !== '' && <span>，连着 {page.target}</span>}
        ，{state}
        {page.reason !== null && page.reason !== undefined && <span>：{page.reason}</span>}
        ，接收 {page.rx_count} 字节、发送 {page.tx_count} 字节
      </p>
      <p className="page-info-note">收发页的界面在后面的票里（连接区、接收区、发送区）。</p>
    </div>
  )
}
