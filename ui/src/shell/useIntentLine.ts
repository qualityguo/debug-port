// AI 意图行的外壳侧状态机（票 arch-deepening-2/01 盘点：两页逐字双写——
// atoms、ai_input 接线、Esc 收层全同形）。ai_input 事件仍由各页的骨架认领
// （usePageShell 的 onPageEvent），页面只把事件转给 follow；浮层 JSX 在
// intentLine.tsx 的 IntentLine。聚合逻辑本体在 intentStatus.ts（纯逻辑，
// 已有测试），这里收的是外壳的组合层。
import { useEffect, useRef, useState } from 'react'
import { IntentStatus, type IntentEntry } from './intentStatus'

/** 意图行的外壳侧状态：快照供渲染、点开合、事件转入口。 */
export interface IntentLineState {
  /** 状态行快照：active null = 画空提示（「🤖 正在做：」空着、不可点）。 */
  view: { active: string | null; entries: readonly IntentEntry[] }
  /** 近期意图历史浮层开没开。 */
  open: boolean
  toggle: () => void
  /** ai_input 事件转进来：带意图才动状态行，缺的保持上一条（IntentStatus
   *  的语义）。 */
  follow: (event: { text: string; intent?: string }) => void
}

export function useIntentLine(): IntentLineState {
  const intent = useRef(new IntentStatus())
  const [view, setView] = useState<{ active: string | null; entries: readonly IntentEntry[] }>({
    active: null,
    entries: [],
  })
  const [open, setOpen] = useState(false)
  const follow = (event: { text: string; intent?: string }) => {
    intent.current.follow(event)
    setView({ active: intent.current.active, entries: intent.current.entries })
  }
  // 意图历史浮层（ui-polish3）：点开合、Esc 兜底收掉；键盘聚焦后回车同样
  // 走按钮的 click（aria-expanded 语义在按钮上）。
  useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open])
  return { view, open, toggle: () => setOpen((value) => !value), follow }
}
