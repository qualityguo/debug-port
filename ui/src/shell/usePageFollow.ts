// 换位重指的共享 hook（评审修复：终端页与收发页的重指实现近乎逐字双写，
// 收拢到一处，差异点用参数表达）。身份只认稳定 key（票 reorder-stable-identity/02）：
// follow(list) 按 key 从最新清单认领自己的新位置，同一条连接重指 watchPage——
// 偏移与解码状态连续，字节不丢；会话的稳定 key 一并交给连接层（评审修复），
// 它据此滤掉换位窗口里 key 不符的外帧。重指后各页面自己的补发走 refollow
// （终端页补 set_term_size，行列取终端当下的值；收发页没有）。
//
// 位置只存一份 ref：gui:N 在 pageId 里，流帧页号由它现算（pageNumberOf 的
// 换算）——页号本就是 gui:N 换出来的，存两份是一对要一起翻新的 Data Clump。
import { useRef, useState } from 'react'
import type { PageInfo } from '../generated/PageInfo'
import type { CoreConnection } from '../protocol/connection'
import { pageNumberOf } from '../protocol/pages'
import { pageOfKey } from './pagePos'

export interface PageFollow {
  /** 清单变化时喂进来（pages_changed 事件与清单变化重渲染两条路，重指幂等）。 */
  follow: (list: PageInfo[]) => void
  /** 自己此刻的页面引用（gui:N）：重指认领后的最新值，页参数调用用它。 */
  pageId: () => string
  /** 自己此刻的流帧页号：gui:N 现算，不另存一份。还没认领到就是 null。 */
  framePage: () => number | null
  /**
   * 首次认领到位置的反应式信号（评审修复）：位置本体是 ref（页号现算、不存
   * 两份），ref 变化不触发重渲染——清单晚到时依赖它的 effect 就不会重跑。
   * 这个 state 只走一次 null→有 的跃迁，换位重指不翻新它（换位不重建连接，
   * 靠 follow 重指），专门给连接骨架的挂载 effect 当依赖：清单到达后自然
   * 重跑，连接终于建成。
   */
  claimed: boolean
}

export function usePageFollow(
  page: PageInfo,
  getConnection: () => CoreConnection | null,
  /** 重指后的页面自己的补发（要带页参数的），连接在手上才叫。 */
  refollow?: (connection: CoreConnection, mine: PageInfo) => void,
): PageFollow {
  const pageIdRef = useRef(page.id)
  // 首次认领的反应式镜像（见 PageFollow.claimed）：初始值看起步的 page.id——
  // 清单先到、组件后挂的常态下起步就是 true，连接照旧挂载即建。
  const [claimed, setClaimed] = useState(() => pageNumberOf(page.id) !== null)
  const follow = (list: PageInfo[]) => {
    const mine = pageOfKey(list, page.key)
    if (mine === null || mine.id === pageIdRef.current) {
      return
    }
    const nextNumber = pageNumberOf(mine.id)
    if (nextNumber === null) {
      return
    }
    pageIdRef.current = mine.id
    // 只在首次认领时跃迁（setState 同值 React 直接豁免），换位重指不惊动
    // 依赖它的 effect。
    setClaimed(true)
    const connection = getConnection()
    if (connection !== null) {
      connection.watchPage(nextNumber, page.key)
      refollow?.(connection, mine)
    }
  }
  return {
    follow,
    pageId: () => pageIdRef.current,
    framePage: () => pageNumberOf(pageIdRef.current),
    claimed,
  }
}
