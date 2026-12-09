// 位置现查现用（票 reorder-stable-identity/02）：外壳的组件只认稳定 key，
// 位置引用（gui:N 与流帧页号）每次从最新页面清单里查——换位、增删之后位置
// 都以当下清单为准，组件里任何地方不存位置号。gui:N 与页号的换算在
// protocol/pages.ts，这里只管「key 此刻落在哪」。

import type { PageInfo } from '../generated/PageInfo'

/**
 * 稳定 key 此刻落在哪个页面：清单里按 key 认领。key 不在清单里（页面被关、
 * 清单还没到）就是 null。换位、前后增删之后，同一位 key 认回同一个会话，
 * `PageInfo.id`（gui:N）跟着新位置走。
 */
export function pageOfKey(pages: ReadonlyArray<PageInfo>, key: number): PageInfo | null {
  return pages.find((page) => page.key === key) ?? null
}
