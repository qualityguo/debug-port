// 页签栏（票 panel-create-draft/02）：页签栏 = 页签 + 右端新建入口。
//
// 票 config-popup/01 立的薄菜单栏退役——一整行只放一个「页面设置」按钮，小屏上
// 不划算；唯一的入口并进页签栏右端，改名「＋ 新建连接」，按钮还在右上角、
// 矮一行，页面区多出那一行。每个页签「[状态点] [标题] [⋯] [×]」：
// - 状态点是这页自己的连接三态（绿=已连接、黄=连接中、灰=未连接），与状态
//   药丸同源同义——原入口上那一颗只跟当前页，现在每页各一颗；
// - 「⋯」= 这一页的连接：点开是挂在本页签正下方的非模态弹层（状态药丸 +
//   参数表单 + 脚部按钮），非当前页也能开、能操作，不切页——所以它的点击与
//   键盘事件都止于自己（页签的点击是选页、Enter/Space 也是选页）；
// - × 留在页签上管关页。
//
// 纯展示组件：不碰窗口、不建效果，开关/拖动/落点都由外壳经回调决定（外壳
// 在 node 环境渲染不了——readToken 读 window——页签的渲染断言落在这里）。
// 弹层本体不在这棵 React 树里（弹层里的按键不得切页签、选页签，draggable
// 页签会抢输入框选字），是外壳里本组件的兄弟节点。
import type { DragEvent, KeyboardEvent, MouseEvent, Ref } from 'react'
import type { PageInfo } from '../generated/PageInfo'
import { tabSummaryText } from './tabSummary'

export interface TabbarProps {
  pages: ReadonlyArray<PageInfo>
  /** 选中的页面（稳定 key）；一个页面都没有是 null。 */
  currentKey: number | null
  /** 哪个页签的「⋯」弹层开着（稳定 key）；都没开是 null。 */
  connOpenKey: number | null
  /** 「＋ 新建连接」的弹层开着没有。 */
  newOpen: boolean
  /** 拖动排序的视觉反馈：拖动中的页签、落点页签。 */
  dragKey: number | null
  dropKey: number | null
  /** 点页签 / 键盘选页。 */
  onSelect: (key: number) => void
  /** 方向键换页签（页签栏的键盘语义）：-1 左、+1 右。 */
  onMove: (delta: number) => void
  /** 点「⋯」：开/收这一页的连接弹层（不切页）。 */
  onToggleConn: (key: number) => void
  /** 点「＋ 新建连接」：开/收新建面板。 */
  onToggleNew: () => void
  /** 点 ×：关页（连接没断的先确认——归外壳）。 */
  onClose: (page: PageInfo) => void
  onDragStart: (key: number, index: number) => void
  onDragEnter: (key: number) => void
  onDragEnd: () => void
  onDrop: (from: number, to: number) => void
  /** 页签栏本体（外壳量弹层的垂直落点用）。 */
  barRef?: Ref<HTMLElement>
}

/** 「⋯」的悬停提示：没连过是「填参数、连接」，连着（或在路上）是「改参数、断开」。 */
const moreTitle = (state: PageInfo['state']): string =>
  state === 'closed' ? '此页的连接：填参数、连接' : '此页的连接：改参数、断开'

export function Tabbar({
  pages,
  currentKey,
  connOpenKey,
  newOpen,
  dragKey,
  dropKey,
  onSelect,
  onMove,
  onToggleConn,
  onToggleNew,
  onClose,
  onDragStart,
  onDragEnter,
  onDragEnd,
  onDrop,
  barRef,
}: TabbarProps) {
  const onBarKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    // 方向键换页签（ui-polish2/04）：双手不离键盘能换页。弹层不在本树里，
    // 弹层里的方向键到不了这里。
    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      onMove(-1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      onMove(1)
    }
  }
  return (
    <header className="tabbar" ref={barRef} onKeyDown={onBarKeyDown}>
      {/* 页签一组：页签多时各自收缩（标题省略号），右端的「＋」不被挤走；
          页签栏不滚动。 */}
      <div className="tab-tabs" role="tablist">
        {pages.map((page, index) => {
          // 页签连接摘要（config-popup/02）：连接打开后文本 =「类型 · 目标」，
          // 未连接维持页名；折算收口在 shell/tabSummary（纯逻辑，单测钉着）。
          const opened = page.state === 'open'
          const tabText = opened ? tabSummaryText(page.conn_type, page.target) : page.title
          const classes = ['tab']
          if (page.key === currentKey) {
            classes.push('tab-current')
          }
          if (page.key === dragKey) {
            classes.push('tab-drag-source')
          }
          if (page.key === dropKey && page.key !== dragKey) {
            classes.push('tab-drop-target')
          }
          return (
            // 标签是个容器（旧版 setTabsClosable + setMovable 的实物）：点它选页，
            // 点 × 关页——两件事别叠在一起，× 自己停住冒泡；拖动排序也在这块上。
            <div
              key={page.key}
              className={classes.join(' ')}
              role="tab"
              aria-selected={page.key === currentKey}
              /* 可聚焦进 Tab 序列，Enter/Space 选页（web-design-guidelines 审查）：
               role=tab 的键盘语义由页签栏的 onKeyDown 方向键补全。 */
              tabIndex={0}
              onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault()
                  onSelect(page.key)
                }
              }}
              onClick={() => onSelect(page.key)}
              draggable
              onDragStart={(event: DragEvent<HTMLDivElement>) => {
                event.dataTransfer.setData('text/plain', String(index))
                event.dataTransfer.effectAllowed = 'move'
                onDragStart(page.key, index)
              }}
              onDragOver={(event) => event.preventDefault()}
              onDragEnter={() => onDragEnter(page.key)}
              onDragEnd={onDragEnd}
              onDrop={(event: DragEvent<HTMLDivElement>) => {
                event.preventDefault()
                const from = Number(event.dataTransfer.getData('text/plain'))
                if (Number.isInteger(from)) {
                  onDrop(from, index)
                }
              }}
            >
              {/* 状态点：取这一页的连接三态（与状态药丸同源同义），纯图形。 */}
              <span className={`tab-dot tab-dot-${page.state}`} aria-hidden="true" />
              {/* 等宽与省略号走 .tab-title-conn（连接态才有）：超长摘要截断，
                  悬停 title 给全文（既有 .tab-title 的限宽规则接管）。 */}
              <span
                className={`tab-title${opened ? ' tab-title-conn' : ''}`}
                title={tabText}
              >
                {tabText}
              </span>
              {/* 「⋯」= 这一页的连接。点击与键盘事件都止于自己：页签的点击是
                  选页（非当前页也能开、不切页），页签的 Enter/Space 也是选页且
                  preventDefault 会取消按钮自己的键盘激活。 */}
              <button
                type="button"
                className="tab-more"
                aria-label="此页的连接"
                aria-haspopup="dialog"
                aria-expanded={connOpenKey === page.key}
                aria-controls="conn-pop"
                title={moreTitle(page.state)}
                onClick={(event: MouseEvent<HTMLButtonElement>) => {
                  event.stopPropagation()
                  onToggleConn(page.key)
                }}
                onKeyDown={(event: KeyboardEvent<HTMLButtonElement>) => {
                  // 只拦 Enter/Space：那是页签的「选页」键（preventDefault 还会
                  // 取消按钮自己的键盘激活）。Esc 别拦——弹层的 Esc 收起靠
                  // document 级监听，拦在钮上就到不了；方向键照旧冒泡（与 ×
                  // 上的一致，页签栏的方向键语义不断）。
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.stopPropagation()
                  }
                }}
              >
                ⋯
              </button>
              <button
                className="tab-close"
                aria-label={`关闭 ${page.title}`}
                onClick={(event) => {
                  event.stopPropagation()
                  onClose(page)
                }}
              >
                ×
              </button>
            </div>
          )
        })}
      </div>
      {/* 右端：唯一的新建入口（原菜单栏的「页面设置」，改名）。弹层是外壳里
          的兄弟节点，这里只放按钮（外壳量它的位置给弹层落点）。 */}
      <div className="tab-new-wrap">
        <button
          type="button"
          className="tab-new"
          aria-expanded={newOpen}
          aria-controls="config-panel"
          title="新建一个页面并连接"
          onClick={onToggleNew}
        >
          ＋ 新建连接
        </button>
      </div>
    </header>
  )
}
