/* eslint-disable react-refresh/only-export-components -- mountInPanel 是面板
   承载的三态折算（认的就是本文件的 PanelSlots，评审修复收口在此），随组件
   同文件导出；快刷新不适用，同 qtPreview 的豁免先例。 */
// 页面设置面板（票 config-popup/01 骨架，票 02 连接段进场，票 03/05 两设置
// 槽先后撤出）：菜单栏「页面设置」入口弹出的非模态浮层。开合归外壳本地
// state（默认关、不持久化——纯视图态，配置值仍全在核心，ADR 0002）；顶部
// 「新建页面」区是页签行加号与种类菜单退役后建页的唯一入口。
//
// 分隔线之下是内容槽（票 02）：面板只画挂载点，不画控件——只剩连接段（两种
// 页面）的真实内容由当前页面经 portal 进来（接收设置段的过渡承载随票 03 撤
// 出：自动换行 + 周期进数据日志卡头的「⋯」弹层、暂停/锁定/日志模式成卡头
// 图标；发送设置段的过渡承载随票 05 撤出：解析转义/自动回车/自动校验/文件/
// 定时发送住数据发送卡头行）：槽位 DOM 经回调 ref 交给外壳，外壳把它作为
// props 传给当前页。分段标题随内容走（页面那段自带分组标题），面板不重复画。
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'
import type { PageInfo } from '../generated/PageInfo'

/** 面板内容槽的绑定（票 02）：槽位 DOM 生成/消失时通知外壳（回调 ref），
 *  外壳转手把元素传给当前页当 portal 容器。 */
export type SlotBinder = (el: HTMLDivElement | null) => void

/** 面板的内容槽（票 02 三槽，票 03/05 后只剩连接段一槽）：两种页面的连接段
 *  portal 进槽。面板关着或本页不是当前页时槽位是 null，页面不往面板挂东西。 */
export interface PanelSlots {
  conn: HTMLDivElement | null
}

/** 面板承载的三态折算（票 config-popup/02；评审修复收口：终端页与收发页各抄
 *  一份的三态折算收到这里——按 Feature Envy，它折算的就是 PanelSlots）：
 *  panelSlots 缺省 = 没给槽位（renderToString 的单测环境，React 19 的服务端
 *  渲染不支持 portal，报错原话就是「Render them conditionally」），段落位内
 *  直渲染，测试看得见同一段 JSX；null = 本页不是当前页（面板挂的是别页的
 *  段落），不渲染，两页的段落不叠进面板的同一个槽；对象 = 段落 portal 进
 *  面板的 conn 槽（槽位 DOM 由外壳经回调 ref 收进来再传给当前页）。 */
export function mountInPanel(
  panelSlots: PanelSlots | null | undefined,
  section: ReactNode,
): ReactNode {
  if (panelSlots === undefined) {
    return section
  }
  if (panelSlots === null) {
    return null
  }
  const slot = panelSlots.conn
  return slot !== null && createPortal(section, slot)
}

export function ConfigPanel({
  current,
  onCreatePage,
  bindConn,
}: {
  /** 当前选中的页面：面板内容跟着页签切换（槽里挂的就是它的段落）。 */
  current: PageInfo | null
  /** 建页走外壳的 new_page 通路：新页签自动选中、状态栏提示都在外壳这边。 */
  onCreatePage: (kind: 'send_receive' | 'terminal') => void
  bindConn: SlotBinder
}) {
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
              分组标题与状态药丸、主按钮）。两设置段已先后归卡头行（票 03/05），
              面板高度随连接段内容走。 */}
          <div className="config-conn" data-panel-slot="conn" ref={bindConn} />
        </>
      )}
    </div>
  )
}
