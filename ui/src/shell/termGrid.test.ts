// 终端行列的换算（票 21）。旧版 _term_size：视口大小按字体格子整除，
// 不够一个格子的零头不算，行列各有下限（4 列、2 行）。格子尺寸由界面量出来
// （字体探针），换算本身是纯的，vitest 钉得住。
import { describe, expect, it } from 'vitest'
import { gridFromContentBox, gridFromViewport, xtermCellHeight } from './termGrid'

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

describe('内容盒起算与「不可量则不动」守卫（评审修复）', () => {
  // 行列的起算点是内容盒（衬垫不算格子，票 ui-polish/04）；评审发现票 04 把
  // 旧守卫的 ≤10px 早退臂换成了「兜底 80×24 并照发 set_term_size」，越了
  // term-hidden-resize/01 验收第 2 条的线（宽或高 ≤10px 不重算行列：保持
  // 切走前的行列、不上报）。这里钉恢复后的口径：量不出内容尺寸返回 null，
  // 调用方不 resize、不上报、行列保持；量得出才按内容盒整除。
  it('内容盒宽或高 ≤10px 返回 null：不可量则不动', () => {
    expect(gridFromContentBox(0, 0, 20, 20, 8, 20)).toBeNull() // 隐藏槽位量出来是 0
    expect(gridFromContentBox(30, 60, 20, 20, 8, 20)).toBeNull() // 宽正好 10：不可量
    expect(gridFromContentBox(60, 30, 20, 20, 8, 20)).toBeNull() // 高正好 10：不可量
    expect(gridFromContentBox(11, 60, 20, 20, 8, 20)).toBeNull() // client 11：衬垫吃剩 -9
    expect(gridFromContentBox(25, 60, 20, 20, 8, 20)).toBeNull() // client 25：内容只剩 5
    expect(gridFromContentBox(60, 25, 20, 20, 8, 20)).toBeNull() // 高只剩 5
  })

  it('量得出就照算：按减去衬垫的内容盒整除（clientWidth 11–30 段的回归向量）', () => {
    // clientWidth 31 是 20px 横衬垫下第一个量得出的宽：内容 11 → 整除得 1 列，
    // 落到下限 4；旧守卫在这段（client > 10）放行，内容盒守卫接着拦/放。
    expect(gridFromContentBox(31, 60, 20, 20, 8, 20)).toEqual({ cols: 4, rows: 2 })
    // 正常窗口：内容 480×320 → 60 列 16 行。
    expect(gridFromContentBox(500, 340, 20, 20, 8, 20)).toEqual({ cols: 60, rows: 16 })
  })
})
