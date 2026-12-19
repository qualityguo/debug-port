// 弹层承载的槽位（票 config-popup/02 立的三槽，03/05 后只剩连接段一槽；票
// panel-create-draft/02 起宿主是页签「⋯」的连接弹层——外壳只给弹层开着的
// 那一页传槽）。原住 shell/configPanel（页面设置面板），面板随草稿退役
// （plus-direct-create/01）后折算搬来这里自成一户；本文件没有组件（只有类型
// 与纯折算），快刷新规则本来就不适用。
import { createPortal } from 'react-dom'
import type { ReactNode } from 'react'

/** 弹层承载的槽位。 */
export interface PanelSlots {
  conn: HTMLDivElement | null
}

/** 页面段落的三态折算（票 config-popup/02；评审修复收口：终端页与收发页各抄
 *  一份的三态折算收到这里——按 Feature Envy，它折算的就是 PanelSlots）：
 *  panelSlots 缺省 = 没给槽位（renderToString 的单测环境，React 19 的服务端
 *  渲染不支持 portal，报错原话就是「Render them conditionally」），段落位内
 *  直渲染，测试看得见同一段 JSX；null = 没有宿主（本页的弹层没开着），不
 *  渲染；对象 = 段落 portal 进弹层的 conn 槽。
 */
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
