/* eslint-disable react-refresh/only-export-components -- mountInPanel 是页面
   段落往「面板承载」寄存的三态折算（认的就是本文件的 PanelSlots），随组件
   同文件导出；快刷新不适用，同 qtPreview 的豁免先例。 */
// 新建页面面板（票 config-popup/01 骨架，票 03/05 两设置槽先后撤出，票
// panel-create-draft/01 建页改草稿、并按职责分离纠正收窄）：非模态浮层，只管
// 一件事——新建页面并建立连接。开合归外壳本地 state（默认关、不持久化——纯
// 视图态，配置值仍全在核心，ADR 0002）。
//
// 结构：顶部「新建页面」区两枚种类按钮（「收发页」「终端页」，去加号）是
// 常驻的双页 TAB——点谁都不建页，按钮原地不动（按压态亮出选中），分隔线之
// 下的连接栏是该种类的新建草稿，面板打开默认展开收发页那份（票 device-pop-
// cap/01 用户裁决：返回按钮与中性提示撤场）。草稿确认（「新建并连接」）才
// new_page。
//
// 宿主（票 panel-create-draft/02）：面板是页签栏右端「＋ 新建连接」的弹层
// （原菜单栏「页面设置」入口退役）。弹层不在页签栏的 React 树里（弹层里的
// 按键不得切页签），落点由外壳量「＋」钮后经 style 给——这里只画内容。类名
// .config-panel / #config-panel 原样（e2e 的缝）。
//
// 职责分离（panel-create-draft/01 评审纠正）：已存在页面的连接管理（断开、
// 改参数重连）是另一码事，不进这块面板——归各页签「⋯」的弹层，页面段落经
// mountInPanel / PanelSlots 寄存到那边的槽里。
import { createPortal } from 'react-dom'
import type { CSSProperties, ReactNode, Ref } from 'react'

/** 弹层承载的槽位（config-popup/02 立的三槽，03/05 后只剩连接段一槽；票
 *  panel-create-draft/02 起宿主是页签「⋯」的弹层——外壳只给弹层开着的
 *  那一页传槽）。 */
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

export function ConfigPanel({
  draftKind,
  draft,
  onPickKind,
  style,
  panelRef,
}: {
  /** 草稿的种类：两枚种类按钮的按压态看它——按钮常驻不动，选中的那枚亮
   *  出。面板打开默认展开收发页草稿（票 device-pop-cap/01 用户裁决），这里
   *  恒有值。 */
  draftKind: 'send_receive' | 'terminal'
  /** 新建草稿本体（票 panel-create-draft/01）：分隔线之下的连接栏就是它——
   *  由外壳组装（shell/draftCreate，key=种类），这里只画。 */
  draft: ReactNode
  /** 点种类按钮：外壳换草稿（不建页——建页在草稿确认那一拍）。 */
  onPickKind: (kind: 'send_receive' | 'terminal') => void
  /** 落点（票 panel-create-draft/02）：外壳量「＋」钮后给的 top/left（视口
   *  坐标，已钳在视口内），原样落到根节点；不给就没有内联落点（单测首帧）。 */
  style?: CSSProperties
  /** 根节点的 ref：外壳量面板的实际宽度（右缘要对齐「＋」钮，宽度归 CSS）。 */
  panelRef?: Ref<HTMLDivElement>
}) {
  return (
    // 锚点与收起机制都在外壳（落点经 style 给、外点/Esc 收起），这里只画
    // 内容；id 给入口的 aria-controls 用。
    <div className="config-panel" id="config-panel" style={style} ref={panelRef}>
      {/* 「新建页面」区常驻：两枚按钮是双页 TAB——点谁上面都不变（按压态亮
          选中），变化的只有分隔线之下的连接栏；再点一次弹回中性提示。 */}
      <div className="config-create">
        <div className="panel-title">新建页面</div>
        <div className="create-grid">
          <button
            className="btn-secondary"
            aria-pressed={draftKind === 'send_receive'}
            onClick={() => onPickKind('send_receive')}
          >
            收发页
          </button>
          <button
            className="btn-secondary"
            aria-pressed={draftKind === 'terminal'}
            onClick={() => onPickKind('terminal')}
          >
            终端页
          </button>
        </div>
      </div>
      <div className="panel-sep" />
      {/* 新建草稿（票 panel-create-draft/01）：分隔线之下的连接栏就是它——由
          外壳组装（shell/draftCreate，key=种类），这里只画。面板打开默认就是
          展开的草稿（票 device-pop-cap/01 用户裁决：返回按钮与中性提示撤场，
          换种类走 TAB，丢弃走 Esc/点外收面板）。 */}
      {draft}
    </div>
  )
}
