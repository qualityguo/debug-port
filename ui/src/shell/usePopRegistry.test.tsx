// @vitest-environment jsdom
// 弹层互斥集的钉子（票 arch-deepening-2/04）：让位规则（开 A 再开 B → A 收，
// 四类成员各至少一条）、开关语义、收当前（Esc/点外的收层落点——接线归
// useOutsideDismiss，调用点照旧，这里钉规则）、互斥纪元记账、切页签收连接
// 弹层、页没了收带 key 的成员。hook 渲染纯断言，不起外壳的 DOM——原
// config-popup.spec 里的互斥行为场景随本票迁到这里（spec 决定 6）。
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { usePopRegistry, type PopSpec } from './usePopRegistry'

// 成员样本：四类各一；带 key 的两种用不同页 key 区分。
const add: PopSpec = { kind: 'add' }
const conn = (key: number): PopSpec => ({ kind: 'conn', key })
const more = (key: number): PopSpec => ({ kind: 'more', key })
const autosend = (key: number): PopSpec => ({ kind: 'autosend', key })
const exemptions: PopSpec = { kind: 'exemptions' }

function renderRegistry(options?: Parameters<typeof usePopRegistry>[0]) {
  return renderHook((props) => usePopRegistry(props), { initialProps: options })
}

describe('usePopRegistry 让位规则（开 A 再开 B → A 收）', () => {
  it('加号菜单开着，开页签「⋯」的连接弹层：加号收、连接开', () => {
    const { result } = renderRegistry()
    act(() => result.current.open(add))
    expect(result.current.isOpen(add)).toBe(true)
    act(() => result.current.open(conn(1)))
    expect(result.current.isOpen(add)).toBe(false)
    expect(result.current.isOpen(conn(1))).toBe(true)
    expect(result.current.current).toEqual({ kind: 'conn', key: 1 })
  })

  it('连接弹层开着，开页面卡头弹层（「⋯」）：连接收、「⋯」开——跨 App 与页面那半边互斥', () => {
    const { result } = renderRegistry()
    act(() => result.current.open(conn(1)))
    act(() => result.current.open(more(1)))
    expect(result.current.isOpen(conn(1))).toBe(false)
    expect(result.current.isOpen(more(1))).toBe(true)
  })

  it('「⋯」开着，开定时发送：⋯收、定时开（同页两枚卡头弹层共用一份互斥，spec 74）', () => {
    const { result } = renderRegistry()
    act(() => result.current.open(more(1)))
    act(() => result.current.open(autosend(1)))
    expect(result.current.isOpen(more(1))).toBe(false)
    expect(result.current.isOpen(autosend(1))).toBe(true)
  })

  it('卡头弹层开着，开免问白名单：卡头收、白名单开（免问面板同规则）', () => {
    const { result } = renderRegistry()
    act(() => result.current.open(autosend(1)))
    act(() => result.current.open(exemptions))
    expect(result.current.isOpen(autosend(1))).toBe(false)
    expect(result.current.isOpen(exemptions)).toBe(true)
  })

  it('免问白名单开着，开加号菜单：白名单收、菜单开', () => {
    const { result } = renderRegistry()
    act(() => result.current.open(exemptions))
    act(() => result.current.open(add))
    expect(result.current.isOpen(exemptions)).toBe(false)
    expect(result.current.isOpen(add)).toBe(true)
  })

  it('同 kind 不同页不是同一枚：A 页的连接弹层开着，B 页的换过去——旧页的收', () => {
    const { result } = renderRegistry()
    act(() => result.current.open(conn(1)))
    act(() => result.current.open(conn(2)))
    expect(result.current.isOpen(conn(1))).toBe(false)
    expect(result.current.isOpen(conn(2))).toBe(true)
    // 卡头弹层同规：1 页的「⋯」开着，2 页的「⋯」换过去。
    act(() => result.current.open(more(2)))
    expect(result.current.isOpen(more(1))).toBe(false)
    expect(result.current.isOpen(more(2))).toBe(true)
  })
})

describe('usePopRegistry 开关与收层', () => {
  it('toggle：再点是开关——开着收、收了再点开；close 收当前（Esc/点外的落点）', () => {
    const { result } = renderRegistry()
    act(() => result.current.toggle(add))
    expect(result.current.isOpen(add)).toBe(true)
    act(() => result.current.toggle(add))
    expect(result.current.current).toBeNull()
    // 别的成员开着时 toggle 另一枚 = 换过去（让位的开关形）。
    act(() => result.current.toggle(conn(1)))
    act(() => result.current.toggle(conn(1)))
    expect(result.current.current).toBeNull()
    act(() => result.current.toggle(conn(1)))
    act(() => result.current.close())
    expect(result.current.current).toBeNull()
    // 全关时收是无操作，不炸也不起纪元。
    act(() => result.current.close())
    expect(result.current.current).toBeNull()
  })
})

describe('usePopRegistry 互斥纪元', () => {
  it('每「开一枚」加一（open 与 toggle 的开那一拍；换着开也加），收不起纪元', () => {
    const { result } = renderRegistry()
    expect(result.current.epoch).toBe(0)
    act(() => result.current.open(add))
    expect(result.current.epoch).toBe(1)
    act(() => result.current.open(conn(1)))
    expect(result.current.epoch).toBe(2)
    act(() => result.current.close())
    expect(result.current.epoch).toBe(2)
    act(() => result.current.toggle(more(1)))
    expect(result.current.epoch).toBe(3)
    act(() => result.current.toggle(more(1)))
    expect(result.current.epoch).toBe(3)
  })
})

describe('usePopRegistry 的外壳守卫（渲染期对齐归 registry）', () => {
  it('切页签（选中变了）：开着的连接弹层收——拖动排序之外的「换了一个选中」才算', () => {
    const { result, rerender } = renderRegistry({ selectedKey: 1, pageKeys: [1, 2] })
    act(() => result.current.open(conn(1)))
    rerender({ selectedKey: 2, pageKeys: [1, 2] })
    expect(result.current.current).toBeNull()
    // 清单重排但选中没变（拖动排序）：不误收。
    act(() => result.current.open(conn(2)))
    rerender({ selectedKey: 2, pageKeys: [2, 1] })
    expect(result.current.isOpen(conn(2))).toBe(true)
  })

  it('切页签：页面卡头弹层不收（页面组件还挂着，弹层跟页面走）', () => {
    const { result, rerender } = renderRegistry({ selectedKey: 1, pageKeys: [1, 2] })
    act(() => result.current.open(more(1)))
    rerender({ selectedKey: 2, pageKeys: [1, 2] })
    expect(result.current.isOpen(more(1))).toBe(true)
  })

  it('弹层开着的那一页没了（× 关页、MCP 远程关页）：连接弹层收', () => {
    const { result, rerender } = renderRegistry({ selectedKey: 1, pageKeys: [1, 2] })
    act(() => result.current.open(conn(2)))
    rerender({ selectedKey: 1, pageKeys: [1] })
    expect(result.current.current).toBeNull()
  })

  it('页没了：页面卡头弹层也收——registry 不留悬空的「开着」', () => {
    const { result, rerender } = renderRegistry({ selectedKey: 1, pageKeys: [1] })
    act(() => result.current.open(autosend(1)))
    rerender({ selectedKey: 1, pageKeys: [] })
    expect(result.current.current).toBeNull()
  })

  it('没给守卫输入（缺省 options）时不做对账：带 key 的成员开着不受影响', () => {
    const { result, rerender } = renderRegistry()
    act(() => result.current.open(conn(1)))
    rerender(undefined)
    expect(result.current.isOpen(conn(1))).toBe(true)
  })
})
