// @vitest-environment jsdom
// 审批框 module 的钉子（票 arch-deepening-2/05，spec 决定 4）：开合（新单据
// 自动弹出、「暂不处理」收起后不抢着再开、状态栏唤回、换单据勾选回默认）、
// 整单落定三路（人点框 / 核心超时 / 总闸拨挡——界面只认 approval_resolved，
// 谁答的都一样）、键盘裁决（Enter 批 / Esc 拒，输入控件里不劫持，收起不劫持）、
// 「本次不再询问」的勾选折算（allow-once → allow-class，三路汇一条 resolve）、
// 批准后自动切目标页（守卫：拒绝与目标页已关不切）、免问白名单面板（互斥集
// 'exemptions' 位的开合 + 查/清接线）。
// 连接是假（call 全记账）；钟不假——module 里没有定时器，超时/总闸的落定
// 都在核心，界面只见结果事件。原 approval.spec 的 wiring 场景随本票迁到这里
// 即删（spec 决定 6）。
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import type { CoreConnection } from '../protocol/connection'
import type { PendingApproval } from './approval'
import { useApprovals } from './useApprovals'
import { usePopRegistry } from './usePopRegistry'

type Answer = { ok: boolean; error: string | null; result: unknown }

const unit: PendingApproval = {
  request: 7,
  page: 1,
  text: 'uname -a',
  is_hex: false,
  class: 'uname',
  danger: null,
}

/** 最小的 PageInfo（切页守卫与面板只看 key；其余字段凑齐形状）。 */
const page = (key: number): PageInfo => ({
  id: `gui:${key}`,
  key,
  title: `页 ${key}`,
  plugin: 'terminal',
  connected: true,
  conn_type: 'ssh',
  target: 'board',
  charset: 'UTF-8',
  supported: [],
  state: 'open',
  clients: [],
  rx_count: 0,
  tx_count: 0,
  send_text: '',
  recording: false,
  send_file: false,
})

function makeHarness() {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const answers: Answer[] = []
  const notices: Array<{ text: string; tone?: string }> = []
  const selected: number[] = []
  const fake = {
    call: async (method: string, params: unknown): Promise<Answer> => {
      calls.push({ method, params: params as Record<string, unknown> })
      return answers.shift() ?? { ok: true, error: null, result: null }
    },
  }
  const h = {
    calls,
    answers,
    notices,
    selected,
    pages: [page(1), page(2)],
    connected: true,
    connection: (): CoreConnection | null =>
      h.connected ? (fake as unknown as CoreConnection) : null,
    selectPage: (key: number) => {
      selected.push(key)
    },
    notify: (text: string, _durationMs?: number, tone?: 'ok' | 'warn' | 'danger') => {
      notices.push({ text, tone })
    },
  }
  return h
}

/** 连着真的 usePopRegistry 渲染：免问面板的 'exemptions' 位是互斥集的一员，
 *  让位规则走真件（usePopRegistry.test 另钉规则，这里钉衔接）。 */
function renderApprovals(h: ReturnType<typeof makeHarness>) {
  return renderHook(() => {
    const pops = usePopRegistry()
    const box = useApprovals({
      connection: h.connection,
      pages: h.pages,
      selectPage: h.selectPage,
      notify: h.notify,
      pops,
    })
    return { pops, box }
  })
}

describe('useApprovals 开合（一键化）', () => {
  it('新单据自动弹出；「暂不处理」收起后不抢着再开，状态栏唤回（summon）', () => {
    const h = makeHarness()
    const { result } = renderApprovals(h)
    expect(result.current.box.open).toBe(true)
    act(() => result.current.box.followPending(unit))
    expect(result.current.box.approvals.map((each) => each.request)).toEqual([7])
    expect(result.current.box.open).toBe(true)
    act(() => result.current.box.collapse())
    expect(result.current.box.open).toBe(false)
    // 单据被核心收掉（超时）又来一张，计数没破纪录：收起过的框不抢着再开。
    act(() => result.current.box.followResolved(7))
    act(() => result.current.box.followPending({ ...unit, request: 8 }))
    expect(result.current.box.open).toBe(false)
    // 再来一张（计数破纪录）：自动弹出。
    act(() => result.current.box.followPending({ ...unit, request: 9 }))
    expect(result.current.box.open).toBe(true)
    // 「暂不处理」收起 → 状态栏的待批提示唤回。
    act(() => result.current.box.collapse())
    act(() => result.current.box.summon())
    expect(result.current.box.open).toBe(true)
  })

  it('换单据（front 的单号变了）：「本次不再询问」的勾回默认不勾——每张都是新的决定', () => {
    const h = makeHarness()
    const { result } = renderApprovals(h)
    act(() => {
      result.current.box.followPending(unit)
      result.current.box.followPending({ ...unit, request: 8 })
    })
    act(() => result.current.box.setAgain(true))
    expect(result.current.box.again).toBe(true)
    // front 批完收起，下一张顶上来：勾选回默认。
    act(() => result.current.box.followResolved(7))
    expect(result.current.box.again).toBe(false)
    // front 没变（同一张单）不重置：勾了就还在。
    act(() => result.current.box.setAgain(true))
    expect(result.current.box.again).toBe(true)
  })
})

describe('useApprovals 整单落定三路（界面只认 approval_resolved，谁答的都一样）', () => {
  it('人点框：resolve 发 resolve_approval（勾选折算含在内），结果事件到了单据收起', async () => {
    const h = makeHarness()
    const { result } = renderApprovals(h)
    act(() => result.current.box.followPending(unit))
    await act(async () => {
      result.current.box.resolve(result.current.box.approvals[0]!, 'allow-once')
    })
    expect(h.calls).toEqual([
      { method: 'resolve_approval', params: { request: 7, choice: 'allow-once' } },
    ])
    // 核心的结果事件（谁批的都带着同一单号）收起单据。
    act(() => result.current.box.followResolved(7))
    expect(result.current.box.approvals).toEqual([])
  })

  it('核心超时到点自答：module 没动手，结果事件照样收单', () => {
    const h = makeHarness()
    const { result } = renderApprovals(h)
    act(() => result.current.box.followPending(unit))
    act(() => result.current.box.followResolved(7))
    expect(result.current.box.approvals).toEqual([])
    expect(h.calls).toEqual([])
  })

  it('总闸拨挡（在途单全部作废落拒）：连着的结果事件把整单收干净', () => {
    const h = makeHarness()
    const { result } = renderApprovals(h)
    act(() => {
      result.current.box.followPending(unit)
      result.current.box.followPending({ ...unit, request: 8 })
    })
    act(() => {
      result.current.box.followResolved(7)
      result.current.box.followResolved(8)
    })
    expect(result.current.box.approvals).toEqual([])
  })

  it('裁决没送出去（回答 not ok / 连接不在）：状态栏提示一声、无操作，不炸', async () => {
    const h = makeHarness()
    h.answers.push({ ok: false, error: '单据没了', result: null })
    const { result } = renderApprovals(h)
    act(() => result.current.box.followPending(unit))
    await act(async () => {
      result.current.box.resolve(result.current.box.approvals[0]!, 'allow-once')
    })
    expect(h.calls).toHaveLength(1)
    expect(h.notices).toEqual([{ text: '审批没送出去：单据没了', tone: undefined }])
    // 连接不在：无操作（单据仍存核心，连接回来再批）。
    h.connected = false
    await act(async () => {
      result.current.box.resolve(result.current.box.approvals[0]!, 'deny')
    })
    expect(h.calls).toHaveLength(1)
    expect(h.notices).toHaveLength(1)
  })
})

describe('useApprovals 键盘裁决（一键化；ui-polish3 收敛）', () => {
  it('框开着时 Enter 批、Esc 拒；y/n 不认；输入控件里敲字不劫持；收起后不认', async () => {
    const h = makeHarness()
    const { result } = renderApprovals(h)
    act(() => result.current.box.followPending(unit))
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    })
    expect(h.calls[0]).toEqual({
      method: 'resolve_approval',
      params: { request: 7, choice: 'allow-once' },
    })
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(h.calls[1]).toEqual({
      method: 'resolve_approval',
      params: { request: 7, choice: 'deny' },
    })
    // y/n 不认（双键同义是记忆负担），别的键也不动作。
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y' }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }))
    })
    expect(h.calls).toHaveLength(2)
    // 人在输入控件里敲字：按键不劫持。
    const input = document.createElement('input')
    document.body.appendChild(input)
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    })
    expect(h.calls).toHaveLength(2)
    // 框收起（「暂不处理」）：键盘不再裁决。
    act(() => result.current.box.collapse())
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    })
    expect(h.calls).toHaveLength(2)
  })
})

describe('useApprovals「本次不再询问」的勾选折算（三路汇一条 resolve）', () => {
  it('勾上再点允许：折 allow-class（核心据此记账）；拒绝不受勾影响', async () => {
    const h = makeHarness()
    const { result } = renderApprovals(h)
    act(() => result.current.box.followPending(unit))
    // 勾上（事件先落地一拍渲染，人再勾——生产里的顺序）。
    act(() => result.current.box.setAgain(true))
    await act(async () => {
      result.current.box.resolve(result.current.box.approvals[0]!, 'allow-once')
    })
    expect(h.calls[0]).toEqual({
      method: 'resolve_approval',
      params: { request: 7, choice: 'allow-class' },
    })
    await act(async () => {
      result.current.box.resolve(result.current.box.approvals[0]!, 'deny')
    })
    expect(h.calls[1]).toEqual({
      method: 'resolve_approval',
      params: { request: 7, choice: 'deny' },
    })
    // 键盘 Enter 同一折算（勾了免问的 Enter 就是 allow-class）。
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    })
    expect(h.calls[2]).toEqual({
      method: 'resolve_approval',
      params: { request: 7, choice: 'allow-class' },
    })
  })
})

describe('useApprovals 批准后自动切目标页（approval-follow-page/01）', () => {
  it('允许切到目标页；键盘 Enter 与勾免问三条路一致；拒绝不切', async () => {
    const h = makeHarness()
    const { result } = renderApprovals(h)
    // 鼠标允许：切到单据的目标页（page 2）。
    act(() => result.current.box.followPending({ ...unit, page: 2 }))
    await act(async () => {
      result.current.box.resolve(result.current.box.approvals[0]!, 'allow-once')
    })
    expect(h.selected).toEqual([2])
    // 键盘 Enter：同样切（front 换成下一张后，Enter 批的是 front）。
    act(() => result.current.box.followPending({ ...unit, request: 8, page: 1 }))
    act(() => result.current.box.followResolved(7))
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    })
    expect(h.selected).toEqual([2, 1])
    // 勾「本次不再询问」再点允许：同样切（折算不改切页路）。
    act(() => result.current.box.followResolved(8))
    act(() => result.current.box.followPending({ ...unit, request: 9, page: 2 }))
    act(() => result.current.box.setAgain(true))
    await act(async () => {
      result.current.box.resolve(result.current.box.approvals[0]!, 'allow-once')
    })
    expect(h.selected).toEqual([2, 1, 2])
    // 拒绝是拒绝：不打扰人手头的事，不切。
    await act(async () => {
      result.current.box.resolve(result.current.box.approvals[0]!, 'deny')
    })
    expect(h.selected).toEqual([2, 1, 2])
  })

  it('目标页已被关（key 不在清单里）：批准也不切，界面不跳空', async () => {
    const h = makeHarness()
    const { result } = renderApprovals(h)
    act(() => result.current.box.followPending({ ...unit, page: 3 }))
    h.pages = [page(1), page(2)]
    act(() => result.current.box.followPending({ ...unit, request: 8, page: 2 }))
    await act(async () => {
      result.current.box.resolve(result.current.box.approvals[1]!, 'allow-once')
    })
    expect(h.selected).toEqual([2])
  })
})

describe('useApprovals 免问白名单面板（互斥集 exemptions 位 + 查/清接线）', () => {
  it('开 = 入座互斥集（让位别的成员、也被别的成员让位）；开了查一次清单', async () => {
    const h = makeHarness()
    h.answers.push({ ok: true, error: null, result: { classes: ['df', 'uname'] } })
    const { result } = renderApprovals(h)
    expect(result.current.box.exemptionsOpen).toBe(false)
    act(() => result.current.box.toggleExemptions())
    expect(result.current.box.exemptionsOpen).toBe(true)
    expect(result.current.pops.isOpen({ kind: 'exemptions' })).toBe(true)
    await act(async () => {})
    expect(h.calls[0]).toEqual({ method: 'list_exemptions', params: {} })
    expect(result.current.box.exemptions).toEqual(['df', 'uname'])
    // 互斥：开别的成员（加号菜单），面板让位。
    act(() => result.current.pops.open({ kind: 'add' }))
    expect(result.current.box.exemptionsOpen).toBe(false)
    // 再点开：重查现状（别的壳可能清过）。
    h.answers.push({ ok: true, error: null, result: { classes: ['df'] } })
    act(() => result.current.box.toggleExemptions())
    await act(async () => {})
    expect(result.current.box.exemptions).toEqual(['df'])
  })

  it('清除：单条带 class、全清不带；清完重查；没清掉送状态栏提示', async () => {
    const h = makeHarness()
    const { result } = renderApprovals(h)
    // 单条清除：清成 → 重查回来空。
    h.answers.push({ ok: true, error: null, result: null })
    h.answers.push({ ok: true, error: null, result: { classes: [] } })
    await act(async () => {
      result.current.box.clearExemption('df')
    })
    expect(h.calls).toEqual([
      { method: 'clear_exemptions', params: { class: 'df' } },
      { method: 'list_exemptions', params: {} },
    ])
    expect(result.current.box.exemptions).toEqual([])
    // 全清不带 class（清成同样带一次重查）。
    h.answers.push({ ok: true, error: null, result: null })
    h.answers.push({ ok: true, error: null, result: { classes: [] } })
    await act(async () => {
      result.current.box.clearExemption()
    })
    expect(h.calls[2]).toEqual({ method: 'clear_exemptions', params: {} })
    expect(h.calls[3]).toEqual({ method: 'list_exemptions', params: {} })
    // 没清掉：提示核心原话，不重查。
    h.answers.push({ ok: false, error: '核心没说原因', result: null })
    await act(async () => {
      result.current.box.clearExemption('df')
    })
    expect(h.calls).toHaveLength(5)
    expect(h.notices).toEqual([{ text: '豁免没清掉：核心没说原因', tone: undefined }])
    // 连接不在：无操作。
    h.connected = false
    await act(async () => {
      result.current.box.clearExemption()
    })
    expect(h.calls).toHaveLength(5)
  })
})
