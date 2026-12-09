// 终端行列的换算（票 21）。旧版 _term_size：视口大小按字体格子整除，
// 不够一个格子的零头不算，行列各有下限（4 列、2 行）。格子尺寸由界面量出来
// （字体探针），换算本身是纯的，vitest 钉得住。
import { describe, expect, it } from 'vitest'
import { gridFromViewport, xtermCellHeight } from './termGrid'

describe('视口大小换算行列（旧版 _term_size 的整除）', () => {
  it('整除有余数时零头不算', () => {
    expect(gridFromViewport(800, 480, 8, 16)).toEqual({ cols: 100, rows: 30 })
    expect(gridFromViewport(807, 495, 8, 16)).toEqual({ cols: 100, rows: 30 })
  })

  it('格子大小按 1 兜底，视口再小行列也不为 0', () => {
    expect(gridFromViewport(0, 0, 0, 0)).toEqual({ cols: 4, rows: 2 })
  })

  it('行列各有下限：4 列、2 行（旧版 max(4, ·) 与 max(2, ·)）', () => {
    expect(gridFromViewport(8, 16, 8, 16)).toEqual({ cols: 4, rows: 2 })
  })
})

describe('量格尺与 xterm 6 对表（票 ui-polish/04：行高走 Terminal 的 lineHeight）', () => {
  // xterm 6 的 DOM 渲染器自己量格子再乘行高，行距是它定的；我们的格尺必须
  // 复刻同一套公式，探针与渲染器才不会各说各话（行列同步的场景钉着这条）。
  // 公式（取自 xterm 6 源码 _updateDimensions）：设备像素格子高 =
  // ceil(自然行高 × dpr)，格子高 = floor(设备格子高 × lineHeight)，
  // CSS 格子高 = 设备格子高 / dpr。
  it('行高 1 时还原现状：自然行高原样（含向上取整）', () => {
    expect(xtermCellHeight(16, 1, 1)).toBe(16)
    expect(xtermCellHeight(16.4, 1, 1)).toBe(17)
  })

  it('行高 1.3 时按 xterm 的取整链算：先取整自然行高再乘行高再取整', () => {
    // 14px 等宽字体的自然行高典型在 16 上下；16 × 1.3 = 20.8 → 20。
    expect(xtermCellHeight(16, 1.3, 1)).toBe(20)
    expect(xtermCellHeight(16.4, 1.3, 1)).toBe(22) // ceil(16.4)=17, 17×1.3=22.1 → 22
  })

  it('devicePixelRatio 大于 1 时在设备像素域取整再折回 CSS 像素', () => {
    // ceil(16.4×2)=33，floor(33×1.3)=42，42/2=21。
    expect(xtermCellHeight(16.4, 1.3, 2)).toBe(21)
  })
})
