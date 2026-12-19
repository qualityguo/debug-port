// 弹层水平落点的纯折算（票 panel-create-draft/02）。
//
// 页签「⋯」的连接弹层不挂在页签节点里，也不挂在页签栏的 React 树里：页签是
// draggable，弹层挂进去拖动排序会抢输入框里的选字；页签栏的方向键处理和页签
// 的 Enter/Space 选页会吃到弹层里的按键（合成事件顺 React 树冒泡）。所以弹层
// 是外壳里页签栏的兄弟节点，由外壳量锚点（「⋯」钮）后算出落点——垂直方向恒
// 在页签栏正下方（外壳量页签栏），水平方向归这里：左缘对齐锚点，钳在视口内。
// （「+」的种类菜单没有输入件、留在页签栏里 CSS 锚定——plus-direct-create/01
// 起不经过这份折算；原先「＋ 新建连接」面板的右对齐分支随面板退役。）

/** 锚点的水平位置（视口坐标，getBoundingClientRect 的 left/right）。 */
export interface PopupAnchor {
  left: number
  right: number
}

/** 弹层左缘的视口坐标：左缘对齐锚点，两侧各留 `margin` 的边距，越界就钳回来。 */
export function popupLeft(
  anchor: PopupAnchor,
  popupWidth: number,
  viewportWidth: number,
  margin = 8,
): number {
  const furthest = viewportWidth - popupWidth - margin
  return Math.max(margin, Math.min(anchor.left, furthest))
}
