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
