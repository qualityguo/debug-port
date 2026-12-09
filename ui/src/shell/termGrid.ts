// 终端行列的换算（票 21）。视口多少像素、一个字符格子多大，换出几列几行。
// 换算本身是纯的；量格子（字体探针）归界面组件，浏览器才作数。

/** 一份行列数。 */
export interface Grid {
  cols: number
  rows: number
}

/**
 * 视口大小换算行列（旧版 _term_size 的整除）：不够一个格子的零头不算，
 * 格子大小按 1 兜底，行列各有下限 4 列、2 行。
 */
export function gridFromViewport(
  width: number,
  height: number,
  cellWidth: number,
  cellHeight: number,
): Grid {
  const cols = Math.max(4, Math.floor(width / Math.max(1, cellWidth)))
  const rows = Math.max(2, Math.floor(height / Math.max(1, cellHeight)))
  return { cols, rows }
}

/**
 * client 盒尺寸换算行列：减去衬垫得内容盒（票 ui-polish/04 的起算点——衬垫
 * 不算格子），再按 gridFromViewport 整除。内容盒宽或高 ≤10px 返回 null——
 * 「不可量则不动」：量不到尺寸（隐藏槽位量出来是 0、窗口拖得太小）就不重算
 * 行列，调用方保持当前行列、不 resize、不给核心发 set_term_size
 * （issue term-hidden-resize/01 的守卫口径，评审修复恢复）。
 */
export function gridFromContentBox(
  clientWidth: number,
  clientHeight: number,
  padX: number,
  padY: number,
  cellWidth: number,
  cellHeight: number,
): Grid | null {
  const width = clientWidth - padX
  const height = clientHeight - padY
  return width > 10 && height > 10 ? gridFromViewport(width, height, cellWidth, cellHeight) : null
}

/**
 * 一个格子在 CSS 像素里的高度：与 xterm 6 的 DOM 渲染器对表（票 ui-polish/04）。
 * 行高进了 Terminal 的 lineHeight 之后，行距归 xterm 算——它先量自然行高
 * （line-height: normal 的探针），再按设备像素域取整链折算：
 * ceil(自然行高 × dpr) → ×lineHeight → floor → ÷dpr。
 * 我们的字体探针必须折出同一个数，行列换算（gridFromViewport）才和它画的
 * 屏幕一致；公式取自 xterm 6 源码 _updateDimensions。
 */
export function xtermCellHeight(naturalHeight: number, lineHeight: number, dpr: number): number {
  const deviceCharHeight = Math.ceil(naturalHeight * dpr)
  return Math.floor(deviceCharHeight * lineHeight) / dpr
}
