// 页面设置面板（票 config-popup/01 骨架，票 02 连接段进场）：菜单栏「页面设置」
// 入口弹出的非模态浮层。开合归外壳本地 state（默认关、不持久化——纯视图态，
// 配置值仍全在核心，ADR 0002）；顶部「新建页面」区是页签行加号与种类菜单退役
// 后建页的唯一入口。
//
// 分隔线之下是内容槽（票 02）：面板只画挂载点，不画控件——连接段（两种页面）
// 与收发页的接收/发送设置段（过渡承载，票 03/05 再打散到卡头行）的真实内容由
// 当前页面经 portal 进来：槽位 DOM 经回调 ref 交给外壳，外壳把它作为 props 传
// 给当前页，页面把左栏退役后的那几段渲染进槽里。分段标题随内容走（页面那段
// 自带分组标题），面板不重复画。
import type { PageInfo } from '../generated/PageInfo'

/** 面板内容槽的绑定（票 02）：槽位 DOM 生成/消失时通知外壳（回调 ref），
 *  外壳转手把元素传给当前页当 portal 容器。 */
export type SlotBinder = (el: HTMLDivElement | null) => void

/** 面板的三个内容槽（票 02）：页面的连接段（两种页面）与收发页的接收/发送
 *  设置段 portal 进对应槽。面板关着或本页不是当前页时槽位是 null，页面不往
 *  面板挂东西。 */
export interface PanelSlots {
  conn: HTMLDivElement | null
  receive: HTMLDivElement | null
  send: HTMLDivElement | null
}

export function ConfigPanel({
  current,
  onCreatePage,
  bindConn,
  bindReceive,
  bindSend,
}: {
  /** 当前选中的页面：面板内容跟着页签切换（槽里挂的就是它的段落）。 */
  current: PageInfo | null
  /** 建页走外壳的 new_page 通路：新页签自动选中、状态栏提示都在外壳这边。 */
  onCreatePage: (kind: 'send_receive' | 'terminal') => void
  bindConn: SlotBinder
  bindReceive: SlotBinder
  bindSend: SlotBinder
}) {
  // 收发页才有接收/发送设置的过渡承载；终端页的左栏只有连接组。
  const isSendReceive = current?.plugin === 'send_receive'
  return (
    // 锚点与收起机制都在外壳（.config-anchor 定位、外点/Esc 收起），这里只画
    // 内容；id 给入口的 aria-controls 用。
    <div className="config-panel" id="config-panel">
      <div className="config-create">
        <div className="panel-title">新建页面</div>
        <div className="create-grid">
          <button className="btn-secondary" onClick={() => onCreatePage('send_receive')}>
            ＋ 收发页
          </button>
          <button className="btn-secondary" onClick={() => onCreatePage('terminal')}>
            ＋ 终端页
          </button>
        </div>
      </div>
      <div className="panel-sep" />
      {current === null ? (
        <p className="config-conn-empty">没有页面。</p>
      ) : (
        <>
          {/* 连接段槽：两种页面的连接表单/摘要都挂这里（页面段自带「连接」
              分组标题与状态药丸、主按钮）。 */}
          <div className="config-conn" data-panel-slot="conn" ref={bindConn} />
          {isSendReceive && (
            <div className="config-opt-slot" data-panel-slot="receive" ref={bindReceive} />
          )}
          {isSendReceive && (
            <div className="config-opt-slot" data-panel-slot="send" ref={bindSend} />
          )}
        </>
      )}
    </div>
  )
}
