// 标签壳的设置写回（票 19）：外壳把当下的页面清单折成 tabs 三键写回
// `set_settings`。恢复归核心（ADR 0002，核心启动时按 keys/titles 重建页面），
// 外壳只负责把变化写回设置——新建、关闭、排序、选中变化都要经得起刷新与重启。

import type { PageInfo } from '../generated/PageInfo'
import type { Tabs } from '../generated/Tabs'

/** 选中项夹回界内：清单变了（页面被关、还没到）别把越界的序号写进设置。 */
function clampIndex(index: number, count: number): number {
  if (count === 0) {
    return 0
  }
  return Math.min(Math.max(index, 0), count - 1)
}

/**
 * 当下的页面折成 tabs：`keys` 一格一个页面（页面的种类 key，同一种类可开
 * 多个），`titles` 原样抄（它们是核心自动命名的结果），`current` 是选中项
 * 的位置。`selectedIndex` 传 -1（没有选中）也行，落成 0。
 */
export function tabsFor(pages: ReadonlyArray<PageInfo>, selectedIndex: number): Tabs {
  return {
    keys: pages.map((page) => page.plugin),
    titles: pages.map((page) => page.title),
    current: clampIndex(selectedIndex, pages.length),
  }
}

/**
 * 重启后的初始选中：存下的 `tabs.current` 落到现在的清单上。核心已经把页面
 * 按原来的次序重建好了，位置直接对得上；越界（清单变短了）落第 0 页。
 */
export function initialSelectedIndex(pages: ReadonlyArray<PageInfo>, tabs: Tabs): number {
  return clampIndex(tabs.current, pages.length)
}
