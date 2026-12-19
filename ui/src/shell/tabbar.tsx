// 页签栏（票 panel-create-draft/02；plus-direct-create/01 右端入口改回「+」；
// 2026-12-19 用户口径：「+」不再钉页签栏右端，跟在最后一条页签后面走，
// 没有页签就落在最左）：
// 页签栏 = 页签 + 跟在页签后的「+」。
// 每个页签「[连接点] [标题] [×]」（2026-12-19 用户口径：状态点替代「⋯」——
// 亮的这颗点就是这一页的连接三态，点它开连接弹层，状态与入口同一件东西；
// 「⋯」原贴着 ×，两颗小钮挤右缘误点关页，退役）：
// - 连接点 = 这页自己的连接三态（绿=已连接、黄=连接中、灰=未连接，与状态
//   药丸同源同义）兼弹层入口：点开是挂在本页签正下方的非模态弹层（状态药丸 +
//   参数表单 + 脚部按钮），非当前页也能开、能操作，不切页——所以它的点击与
//   键盘事件都止于自己（页签的点击是选页、Enter/Space 也是选页）；
// - × 留在页签上管关页。
// 页签文本恒页名（2026-12-19 用户口径：连接状态不进标题）——「类型 · 目标」
// 摘要只住悬停全文与连接弹层，不进页签可见文本。
// 「+」= 新建（plus-direct-create/01，旧 tab-add 回归）：点开两项种类菜单
// （收发页/终端页，旧 tab-menu），点选即 new_page、菜单收起——建页与连接分离，
// 首连走该页页签的连接点。菜单标记与键盘行为（Esc/方向键/role=menu）照旧版
// （cc614cc~1 移植）：挂了 menu 角色就要给键盘行为。
//
// 纯展示组件：不碰窗口、不建效果，开关/拖动/落点都由外壳经回调决定（外壳
// 在 node 环境渲染不了——readToken 读 window——页签的渲染断言落在这里）。
// 连接点的弹层本体不在这棵 React 树里（弹层里的按键不得切页签、选页签，
// draggable 页签会抢输入框选字），是外壳里本组件的兄弟节点；「+」的种类菜单
// 没有输入件、只有两项按钮，照旧版留在加号壳里（CSS 锚在加号正下方）。
import type { DragEvent, KeyboardEvent, MouseEvent, Ref } from 'react'
import { useEffect, useRef, useState } from 'react'
import type { PageInfo } from '../generated/PageInfo'
import { tabSummaryText } from './tabSummary'

export interface TabbarProps {
  pages: ReadonlyArray<PageInfo>
  /** 选中的页面（稳定 key）；一个页面都没有是 null。 */
  currentKey: number | null
  /** 哪个页签的连接弹层开着（稳定 key）；都没开是 null。 */
  connOpenKey: number | null
  /** 「+」的种类菜单开着没有。 */
  menuOpen: boolean
  /** 拖动排序的视觉反馈：拖动中的页签、落点页签。 */
  dragKey: number | null
  dropKey: number | null
  /** 点页签 / 键盘选页。 */
  onSelect: (key: number) => void
  /** 方向键换页签（页签栏的键盘语义）：-1 左、+1 右。 */
  onMove: (delta: number) => void
  /** 点连接点：开/收这一页的连接弹层（不切页）。 */
  onToggleConn: (key: number) => void
  /** 点「+」：开/收种类菜单。 */
  onToggleMenu: () => void
  /** 点菜单项：按种类直建新页（new_page、选中、收菜单都归外壳）。 */
  onAddPage: (kind: 'send_receive' | 'terminal') => void
  /** 点 ×：关页（连接没断的先确认——归外壳）。 */
  onClose: (page: PageInfo) => void
  onDragStart: (key: number, index: number) => void
  onDragEnter: (key: number) => void
  onDragEnd: () => void
  onDrop: (from: number, to: number) => void
  /** 页签栏本体（外壳量弹层的垂直落点用）。 */
  barRef?: Ref<HTMLElement>
}

/** 连接点的悬停提示：没连过是「填参数、连接」，连着（或在路上）是「改参数、断开」。 */
const moreTitle = (state: PageInfo['state']): string =>
  state === 'closed' ? '此页的连接：填参数、连接' : '此页的连接：改参数、断开'

export function Tabbar({
  pages,
  currentKey,
  connOpenKey,
  menuOpen,
  dragKey,
  dropKey,
  onSelect,
  onMove,
  onToggleConn,
  onToggleMenu,
  onAddPage,
  onClose,
  onDragStart,
  onDragEnter,
  onDragEnd,
  onDrop,
  barRef,
}: TabbarProps) {
  // 菜单往哪边展开：「+」跟在页签后面，可能被页签推到视口右缘——右缘外的
  // 空隙放不下一条菜单（最窄 96px 加点余量）时翻成往左展开，不出窗。
  // 「+」在最左（没有页签）或页签不多时，默认往右展开。纯视图态：菜单一收
  // 就回到默认方向，下次开时重量。
  const [menuFlip, setMenuFlip] = useState(false)
  const addWrapRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!menuOpen) {
      return
    }
    const wrap = addWrapRef.current
    if (wrap === null) {
      return
    }
    const room = window.innerWidth - wrap.getBoundingClientRect().right
    setMenuFlip(room < 110)
  }, [menuOpen])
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
  // 「+」的种类菜单（旧 tab-menu 移植）：Esc 收起、方向键在两项之间移动
  // （ui-polish2/04）——挂了 menu 角色就要给键盘行为。菜单里的按键全在菜单里
  // 消化（stopPropagation）：页签栏的方向键是换页签，不能被菜单里的键串到。
  const onMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (event.key === 'Escape') {
      onToggleMenu()
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const items = event.currentTarget.querySelectorAll<HTMLElement>('button')
      if (items.length === 0) {
        return
      }
      const activeIndex = Array.prototype.indexOf.call(items, document.activeElement)
      const delta = event.key === 'ArrowDown' ? 1 : -1
      const nextItem = items[(activeIndex + delta + items.length) % items.length]
      nextItem?.focus()
    }
  }
  // 菜单开着时方向键从「+」进菜单（spec story 3 的入口半边）：Down 落第一项、
  // Up 落最后一项；同样拦住，别让页签栏的方向键换页。
  const onAddKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!menuOpen || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    const items = event.currentTarget.parentElement?.querySelectorAll<HTMLElement>('.tab-menu button')
    const item = event.key === 'ArrowDown' ? items?.[0] : items?.[items.length - 1]
    item?.focus()
  }
  return (
    <header className="tabbar" ref={barRef} onKeyDown={onBarKeyDown}>
      {/* 页签一组：页签多时各自收缩（标题省略号），「＋」跟在组后不被挤走；
          页签栏不滚动。 */}
      <div className="tab-tabs" role="tablist">
        {pages.map((page, index) => {
          // 页签文本恒页名（2026-12-19 用户口径：连接状态不进标题——连没连
          // 由连接点的三态色说话）。「类型 · 目标」摘要退到悬停全文（title
          // 属性，超长截断的兜底）与连接弹层；折算仍收口在 shell/tabSummary
          // （纯逻辑，单测钉着）。
          const opened = page.state === 'open'
          const tabTip = opened ? tabSummaryText(page.conn_type, page.target) : page.title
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
              {/* 连接点（2026-12-19 用户口径：状态点替代「⋯」）：亮的这颗点
                  就是这一页的连接三态，点它开连接弹层——状态与入口是同一件
                  东西，页签上少一颗钮。点击与键盘事件都止于自己：页签的点击
                  是选页（非当前页也能开、不切页），页签的 Enter/Space 也是
                  选页且 preventDefault 会取消按钮自己的键盘激活。 */}
              <button
                type="button"
                className="tab-conn"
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
                <span className={`tab-dot tab-dot-${page.state}`} aria-hidden="true" />
              </button>
              {/* 可见文本恒页名；悬停全文：连接打开时是「类型 · 目标」摘要，
                  没连是页名。超长省略号由 .tab-title 的限宽规则接管。 */}
              <span className="tab-title" title={tabTip}>
                {page.title}
              </span>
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
      {/* 「+」= 新建（plus-direct-create/01，旧 tab-add 回归）：跟在页签后面
          走，没有页签就落在最左。种类菜单照旧版留在加号壳里（.tab-add-wrap
          相对定位，菜单 CSS 锚在正下方）——开合状态归外壳（openPop 的互斥
          位），这里只画与转发；往哪边展开由 menuFlip 量出来。 */}
      <div className="tab-add-wrap" ref={addWrapRef} data-menu-flip={menuFlip || undefined}>
        <button
          type="button"
          className="tab-add"
          onClick={onToggleMenu}
          onKeyDown={onAddKeyDown}
          title="新建页面"
          aria-label="新建页面"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
        >
          +
        </button>
        {menuOpen && (
          <div className="tab-menu" role="menu" onKeyDown={onMenuKeyDown}>
            <button type="button" role="menuitem" onClick={() => onAddPage('send_receive')}>
              收发页
            </button>
            <button type="button" role="menuitem" onClick={() => onAddPage('terminal')}>
              终端页
            </button>
          </div>
        )}
      </div>
    </header>
  )
}
