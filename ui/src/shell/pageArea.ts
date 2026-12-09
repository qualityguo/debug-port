// 页面区骨架的两个挑选规则（票 18）：选哪个页面、按页面种类挂哪种组件。
// 标签的交互语义（新建、关闭确认、拖动、恢复）是票 19 的，这里只有骨架需要的最小规则。

import type { PageInfo } from '../generated/PageInfo'

/**
 * 现在该选中哪个页面：选中的还在就保持，不在了（页面被关、列表还没到）
 * 或从来没选过就落回第一个页面；一个页面都没有就是 null。
 * 认的是稳定 key（票 reorder-stable-identity/02）：拖拽换位后 gui:N 按新
 * 位置重编、key 不改号，选中跟着页面走，不跟着槽位走。
 */
export function resolveSelection(
  pages: ReadonlyArray<PageInfo>,
  selected: number | null,
): number | null {
  if (selected !== null && pages.some((page) => page.key === selected)) {
    return selected
  }
  return pages[0]?.key ?? null
}

/** 页面区按种类挂组件：终端页、收发页各一种，其余种类显示占位说明。
 *  参数是外壳这边的「种类」叫法；wire 上的字段名照旧叫 plugin（只在这里翻译）。 */
export function pageKindOf(kind: string): 'terminal' | 'send_receive' | 'unknown' {
  if (kind === 'terminal') {
    return 'terminal'
  }
  if (kind === 'send_receive') {
    return 'send_receive'
  }
  return 'unknown'
}
