// 弹层水平落点的纯折算（票 panel-create-draft/02）。
//
// 页签栏的弹层（页签「⋯」的连接弹层、「＋ 新建连接」的新建面板）不挂在页签
// 节点里，也不挂在页签栏的 React 树里：页签是 draggable，弹层挂进去拖动排序
// 会抢输入框里的选字；页签栏的方向键处理和页签的 Enter/Space 选页会吃到弹层
// 里的按键（合成事件顺 React 树冒泡）。所以弹层是外壳里页签栏的兄弟节点，由
// 外壳量锚点（「⋯」钮 / 「＋」钮）后算出落点——垂直方向恒在页签栏正下方
// （外壳量页签栏），水平方向归这里：对齐锚点的一侧，钳在视口内。

/** 锚点的水平位置（视口坐标，getBoundingClientRect 的 left/right）。 */
export interface PopupAnchor {
  left: number
  right: number
}

/** 弹层左缘的视口坐标：align=left 左缘对齐锚点（页签「⋯」），align=right 右缘
 *  对齐锚点（「＋ 新建连接」）；两侧各留 `margin` 的边距，越界就钳回来。 */
export function popupLeft(
  anchor: PopupAnchor,
  popupWidth: number,
  viewportWidth: number,
  align: 'left' | 'right',
  margin = 8,
): number {
  const wanted = align === 'left' ? anchor.left : anchor.right - popupWidth
  const furthest = viewportWidth - popupWidth - margin
  return Math.max(margin, Math.min(wanted, furthest))
}
