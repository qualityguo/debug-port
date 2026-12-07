// 终端行列的换算（票 21）。旧版 _term_size：视口大小按字体格子整除，
// 不够一个格子的零头不算，行列各有下限（4 列、2 行）。格子尺寸由界面量出来
// （字体探针），换算本身是纯的，vitest 钉得住。
import { describe, expect, it } from 'vitest'
import { gridFromViewport } from './termGrid'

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
