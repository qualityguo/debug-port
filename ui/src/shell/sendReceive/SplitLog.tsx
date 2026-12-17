// 收发分区显示的两栏卡体（票 config-popup/04）：数据日志并排拆「收」「发」
// 两栏，各带小标题与计数（计数取页面信息的 rx_count/tx_count——与状态栏计数
// 同源同数字）；卡头仍是一个「数据日志」标题，不拆成两张卡。栏内文本域与
// 整栏同皮肤（.receive-text），栏内布局挂 .log-pane-text；滚动、暂停、清零、
// 右键菜单的行为语义与整栏一致（接线在 SendReceivePage，交互归 e2e——
// renderToString 不含事件处理器，首帧标记里只有结构与取值）。
import type { MouseEvent, Ref } from 'react'

interface Props {
  /** 「收」栏的内容（外壳按方向折算滤出来的那一份）。 */
  rxText: string
  /** 「发」栏的内容。 */
  txText: string
  /** 收计数（页面信息的 rx_count，状态栏同源）。 */
  rxCount: number
  /** 发计数（页面信息的 tx_count，状态栏同源）。 */
  txCount: number
  /** 「收」栏文本域的 ref（自动滚底用，接线在页面组件）。 */
  rxRef: Ref<HTMLTextAreaElement>
  /** 「发」栏文本域的 ref。 */
  txRef: Ref<HTMLTextAreaElement>
  /** 两栏日志的右键菜单：清空落收缓冲（照整栏语义，两栏与单栏混合一起清——
      SendReceivePage 的 menu，clearRxBuf 恒 true）、全选选中点中的那一栏。 */
  onLogMenu: (event: MouseEvent<HTMLTextAreaElement>) => void
}

export function SplitLog({ rxText, txText, rxCount, txCount, rxRef, txRef, onLogMenu }: Props) {
  return (
    <div className="log-split" aria-label="收发分区">
      <div className="log-pane">
        <div className="log-pane-head">
          收<span className="pane-count">{rxCount}</span>
        </div>
        <textarea
          ref={rxRef}
          className="receive-text log-pane-text"
          readOnly
          value={rxText}
          onContextMenu={onLogMenu}
        />
      </div>
      <div className="log-pane">
        <div className="log-pane-head">
          发<span className="pane-count">{txCount}</span>
        </div>
        <textarea
          ref={txRef}
          className="receive-text log-pane-text"
          readOnly
          value={txText}
          onContextMenu={onLogMenu}
        />
      </div>
    </div>
  )
}
