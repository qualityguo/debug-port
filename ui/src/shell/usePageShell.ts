// 页面骨架（票 arch-deepening/02，spec 决定 2）：终端页与收发页逐字双写的
// 「接线骨架」收拢到一处——自开 CoreConnection 的生命周期、watchPage 按稳定
// key 认领、onEvent 里 pages_changed→follow 的路由、ai_input/page_log 按帧
// 页号认领。ADR 0002 的约束不变：每页一条连接是每读者状态（流偏移、解码
// 状态），骨架只收接线，不收状态。换位重指的公共部分仍在 usePageFollow
// （评审修复），骨架挂接它、不重写。
//
// 接口保持小：页面差异（终端页的仿真/逐键/行列，收发页的日志视图/发送
// 六项/计数）经回调表达，不进骨架。pages_changed 两页的处置逐字相同
// （follow 广播清单），骨架自吞；带页号的事件在骨架按 key 现算的帧页号
// 认领，只把「自己的」交给 onPageEvent，页内再按 event.event 分流。
// pages 轮询、串口枚举、记录/File 胶水两页貌合神离（一个轮询自留本地
// info、一个吃 App 的 props；一个下拉枚举、一个定时扫描带提示），盘点后
// 留在页面里，不硬塞。
//
// 「第三遍抄写」的最小接线示例（票 02 验收，评审补进文档注释）——一个新
// 页面种类只需挂骨架、给差异回调，其余接线全免：
//
// ```tsx
// function MinimalPage({ page, token }: { page: PageInfo; token: string }) {
//   const connectionRef = useRef<CoreConnection | null>(null)
//   const { follow, pageId } = usePageShell({
//     page,
//     token,
//     connectionRef,
//     onPageEvent: (event) => { /* 只收到本页的 ai_input / page_log 等 */ },
//     ready: (connection) => { /* 连接建好、watchPage 之前的一次性建立 */ },
//   })
//   // 页面体里的调用用 pageId() 现查；清单变化由页面自己喂 follow（或等骨架
//   // 的 pages_changed 快路）。就这么多。
//   return <pre>{pageId()}</pre>
// }
// ```
//
// 已知约束的处置（评审修复）：挂载时 `framePage()` 可能还是 null（清单晚到），
// 原先骨架就此不建连接且无重试。现在连接挂载 effect 依赖 `usePageFollow`
// 的 `claimed` 反应式信号——清单到达、认领发生时 effect 自然重跑，连接补建；
// 换位重指不走这条路（claimed 只跃迁一次，换位仍靠 follow 重指，连接不重建）。
import { useEffect } from 'react'
import type { PageInfo } from '../generated/PageInfo'
import type { CoreEvent } from '../generated/CoreEvent'
import { CoreConnection } from '../protocol/connection'
import { usePageFollow } from './usePageFollow'

export interface PageShellOptions {
  page: PageInfo
  token: string
  /** 连接句柄的存放处：页面与骨架共用一份（页面体里的调用都读它）。 */
  connectionRef: { current: CoreConnection | null }
  /** 挂接开关（终端页的「看过闩」）：false 时不建连接。默认挂着。 */
  enabled?: boolean
  /** 重指后的页面自己的补发，转给 usePageFollow（终端页补 set_term_size）。 */
  refollow?: (connection: CoreConnection, mine: PageInfo) => void
  /** 连接层回调，骨架只转发：页面自己的输出路与清屏路。 */
  onOutput?: (text: string) => void
  onClear?: () => void
  /** 没送出去的键入（连接没就绪真丢了）报给页面，页面送状态栏提示。 */
  onDropped?: (bytes: number) => void
  /** 按 key 认领到本页的事件（ai_input / page_log）；页内自己按种类分流。 */
  onPageEvent?: (event: CoreEvent) => void
  /** 连接建好、watchPage 之前叫一次：页面做自己的一次性建立（终端页造
   *  终端、收发页补 log 快照），返回的收拾函数在连接关掉之前叫。 */
  ready?: (connection: CoreConnection) => void | (() => void)
}

export function usePageShell(options: PageShellOptions): {
  follow: (list: PageInfo[]) => void
  pageId: () => string
  framePage: () => number | null
} {
  const { page, token, connectionRef, enabled = true } = options
  const { follow, pageId, framePage, claimed } = usePageFollow(
    page,
    () => connectionRef.current,
    options.refollow,
  )
  // 重指的两条路，哪条先到都一样（重指幂等）：pages_changed 到达（页面自己
  // 的连接也收这份广播，见下面的连接效果），和清单变化重渲染——App 的事件与
  // 500ms 轮询把新位置带进 props，这里跟着认领（没激活过的页面走这条攒着）。
  useEffect(() => {
    follow([page])
  })

  // 连接的生命周期只收一次，外加 `claimed`（评审修复）：位置本体是 ref，
  // 挂载时清单晚到的话 framePage() 是 null，原先就此不建连接且无重试——
  // 现在清单到达、首次认领发生时 claimed 跃迁，本 effect 自然重跑，连接补建。
  // 依赖里没有 page.id（票 reorder-stable-identity/02）：换位不重建——重建就
  // 丢每读者的状态（终端画面、日志接续）；换位走 follow 重指，claimed 不
  // 跃迁，不在这条路上。
  useEffect(() => {
    if (!enabled) {
      return
    }
    const initialNumber = framePage()
    if (initialNumber === null) {
      return
    }
    const connection = new CoreConnection({ host: window.location.host, token })
    connectionRef.current = connection
    if (options.onOutput !== undefined) {
      connection.onOutput = options.onOutput
    }
    if (options.onClear !== undefined) {
      connection.onClear = options.onClear
    }
    if (options.onDropped !== undefined) {
      connection.onDropped = options.onDropped
    }
    connection.onEvent = (event: CoreEvent) => {
      if (event.event === 'pages_changed') {
        // 换位的快路（票 reorder-stable-identity/02）：页面自己的连接也收
        // 这份广播，比等轮询快——键入的路由立刻跟上。
        follow(event.pages)
        return
      }
      if (!('page' in event) || event.page !== framePage()) {
        return
      }
      options.onPageEvent?.(event)
    }
    const dispose = options.ready?.(connection)
    // 会话的稳定 key 一并交给连接层（票 arch-deepening/05）：流帧一律按 key 认。
    connection.watchPage(initialNumber, page.key)
    return () => {
      dispose?.()
      connectionRef.current = null
      connection.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, token, claimed])

  return { follow, pageId, framePage }
}
