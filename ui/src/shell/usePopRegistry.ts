// 弹层互斥集（票 arch-deepening-2/04，spec 决定 3）：外壳与页面两台弹层互斥
// 机之间那条「popupEpoch + onPagePopup」单向口信，收成一台机器——一份「现在
// 哪枚弹层开着」的状态、一条让位规则、一本互斥纪元，全在这个 hook 里（照
// usePageShell 先例：状态 + 让位规则 + epoch 记账一体收进 hook）。
// 成员四种：
// - 'add'         页签栏右端的「+」种类菜单（CSS 锚定在页签栏里）
// - 'conn'        页签「⋯」的连接弹层（带页 key）
// - 'more'        收发页卡头「⋯」（接收设置）弹层（带页 key）
// - 'autosend'    收发页卡头的定时发送弹层（带页 key）
// - 'exemptions'  免问白名单面板（状态栏独立入口；没有外点收层，互斥只在
//                 打开那一拍显式做——open 即让位，别的成员一律收）。开与收
//                 的接线归审批框 module（shell/useApprovals，票 arch-deepening-2/05），
//                 App 不再特判这一位。
// 让位规则一条：`open(spec)` 即让位——开 A 再开 B，A 收。`close()` 收当前
// （Esc/点外的收层接线归 shell/useOutsideDismiss，调用点各自照旧，把它当
// 收层落点）；`toggle(spec)` 是页签入口与卡头图标共用的开关语义（同一枚再点
// 收起，别的枚换过去）。
// 互斥纪元（epoch）：每「开一枚」加一——原先各页面靠它收自己的卡头弹层；
// 现在开合状态全归这台机器，纪元只作记账留档（审批框是模态确认框，不进集；
// 免问面板以 'exemptions' 位入集，照此口径，票 05 起归 useApprovals 接线）。
// 外壳的两条渲染期对齐（票 panel-create-draft/02）也归这台机器：切页签收
// 连接弹层、弹层开着的那一页没了就收（带 key 的成员一起对账）。
// 几何归 shell/popPosition、外点/Esc 收层归 shell/useOutsideDismiss、菜单
// CSS 锚定——都不在这台机器的职责里。
import { useCallback, useState } from 'react'

/** 开着的弹层成员：conn/more/autosend 带页面的稳定 key（同 kind 不同页不是
 *  同一枚）。 */
export type PopSpec =
  | { kind: 'add' }
  | { kind: 'conn'; key: number }
  | { kind: 'more'; key: number }
  | { kind: 'autosend'; key: number }
  | { kind: 'exemptions' }

/** 带页 key 的成员（conn/more/autosend）。 */
type KeyedPop = Extract<PopSpec, { key: number }>

const isKeyed = (pop: PopSpec): pop is KeyedPop => 'key' in pop

/** 同一枚的判别：同 kind，带 key 的还须同页 key。 */
const samePop = (a: PopSpec, b: PopSpec): boolean => {
  if (a.kind !== b.kind) {
    return false
  }
  if (isKeyed(a) && isKeyed(b)) {
    return a.key === b.key
  }
  return !isKeyed(a) && !isKeyed(b)
}

export interface PopRegistryOptions {
  /** 外壳此刻选中的页 key：选中变化时开着的连接弹层跟着收（票 02 的渲染期
   *  对齐——拖动排序、× 关页不受影响，只有「换了一个选中」才算切页签）；
   *  页面卡头弹层不收，页面组件还挂着，弹层跟页面走。 */
  selectedKey?: number | null
  /** 在场的页 key 清单：弹层开着的那一页没了（× 关页、MCP 远程关页），
   *  带 key 的成员跟着收——页面组件一走弹层 DOM 也没了，registry 不留悬空
   *  的「开着」。 */
  pageKeys?: readonly number[]
}

/** 弹层互斥集的把手：App 挂一份，经 props 下发给页面（收发页用它开/收/查
 *  自己的卡头弹层），页面不再自持弹层开合状态。 */
export interface PopRegistry {
  /** 现在开着的成员（null = 全关）。渲染与守卫读它。 */
  current: PopSpec | null
  /** 互斥纪元：每「开一枚」加一（open 与 toggle 的开那一拍；换着开也加），
   *  收不起纪元。 */
  epoch: number
  /** 开这一枚 = 让位：正开着的成员（含免问白名单）一律收。 */
  open: (spec: PopSpec) => void
  /** 收当前（Esc/点外的接线把它当收层落点）；全关时收是无操作。 */
  close: () => void
  /** 开关：同一枚开着就收，否则开（页签「⋯」「+」与卡头图标都是开关）。 */
  toggle: (spec: PopSpec) => void
  /** 这一枚现在开着吗。 */
  isOpen: (spec: PopSpec) => boolean
}

export function usePopRegistry(options: PopRegistryOptions = {}): PopRegistry {
  const { selectedKey, pageKeys } = options
  const [current, setCurrent] = useState<PopSpec | null>(null)
  const [epoch, setEpoch] = useState(0)

  // 切页签收连接弹层（票 panel-create-draft/02 的渲染期对齐，React 认可的
  // 「跟着输入调状态」写法，不走 effect）：只有「换了一个选中」才算切页签。
  const [seenSelected, setSeenSelected] = useState(selectedKey)
  if (seenSelected !== selectedKey) {
    setSeenSelected(selectedKey)
    if (current?.kind === 'conn') {
      setCurrent(null)
    }
  }
  // 弹层开着的那一页没了：带 key 的成员跟着收（连接弹层是票 02 的老语义；
  // 卡头弹层同规——它的 DOM 在页面组件里，页面走了就不能还报「开着」）。
  if (
    current !== null &&
    isKeyed(current) &&
    pageKeys !== undefined &&
    !pageKeys.includes(current.key)
  ) {
    setCurrent(null)
  }

  const open = useCallback((spec: PopSpec) => {
    setEpoch((e) => e + 1)
    setCurrent(spec)
  }, [])
  const close = useCallback(() => setCurrent(null), [])
  const toggle = useCallback(
    (spec: PopSpec) => {
      if (current !== null && samePop(current, spec)) {
        setCurrent(null)
      } else {
        open(spec)
      }
    },
    [current, open],
  )
  const isOpen = (spec: PopSpec): boolean => current !== null && samePop(current, spec)

  return { current, epoch, open, close, toggle, isOpen }
}
