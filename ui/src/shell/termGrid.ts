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
