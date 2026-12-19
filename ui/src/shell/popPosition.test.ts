// 弹层水平落点的纯折算（票 panel-create-draft/02；plus-direct-create/01 起
// 只剩页签「⋯」弹层的左对齐——「+」种类菜单 CSS 锚定、面板右对齐随面板退役）：
// 页签「⋯」的弹层挂在本页签正下方（左缘对齐页签上的「⋯」），钳在视口内
// （两侧各留 8px 边距）。弹层不在页签栏的 React 树里（弹层里的按键不能切
// 页签、draggable 页签会抢输入框选字），所以不能用 CSS 锚，落点由外壳量锚点
// 后算出来。期望值是手算的字面量。
import { describe, expect, it } from 'vitest'
import { popupLeft } from './popPosition'

const WIDTH = 340
const VIEWPORT = 1280

describe('popupLeft：弹层的水平落点', () => {
  it('页签「⋯」的弹层：左缘对齐页签，在中间的页签上不偏不倚', () => {
    expect(popupLeft({ left: 120, right: 136 }, WIDTH, VIEWPORT)).toBe(120)
  })

  it('靠右的页签上左缘钳回视口内（右缘留 8px）', () => {
    // 1100 + 340 = 1440 > 1280：钳到 1280 - 340 - 8 = 932。
    expect(popupLeft({ left: 1100, right: 1116 }, WIDTH, VIEWPORT)).toBe(932)
    // 刚好放得下就不动：940 + 340 + 8 = 1288 > 1280 → 钳；932 + 340 + 8 = 1280 → 不动。
    expect(popupLeft({ left: 932, right: 948 }, WIDTH, VIEWPORT)).toBe(932)
  })

  it('视口比弹层还窄：钳到左边距，不给出负的落点', () => {
    expect(popupLeft({ left: 0, right: 16 }, WIDTH, 300)).toBe(8)
  })
})
