// @vitest-environment jsdom
// 收层日志视图 hook 的钉子（票 arch-deepening-2/02）：page_log 增量的方向
// 折算与 rAF 批量 flush、seq 缺口 → log 快照对账三栏播种、选项开关落
// update_options（锁定纯本地）、间隔落定非法回默认、清空接收、客户端断开、
// 分隔条高度落定（无容器 Math.round；几何夹取留 e2e）。call/notify 全替身，
// 零真连接——SendReceivePage 的 wiring 断言随本票迁到这里（spec 决定 6）。
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { PageLogEvent } from './logFeed'
import { useLogView } from './useLogView'

type Answer = { ok: boolean; error: string | null; result: unknown }

function logEvent(seq: number, text: string): PageLogEvent {
  return { event: 'page_log', page: 1, seq, text }
}

function makeHarness() {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const answers: Answer[] = []
  const patches: Array<Record<string, unknown>> = []
  const notices: Array<{ text: string; tone?: string }> = []
  const savedWrapIntervals: string[] = []
  const splitterSettles: Array<[number | null, number | null]> = []
  const call = async (method: string, params: unknown): Promise<Answer> => {
    calls.push({ method, params: params as Record<string, unknown> })
    return answers.shift() ?? { ok: true, error: null, result: null }
  }
  const updateOptions = async (patch: Record<string, unknown>): Promise<boolean> => {
    patches.push(patch)
    return true
  }
  const notify = (text: string, _durationMs?: number, tone?: 'ok' | 'warn' | 'danger') => {
    notices.push({ text, tone })
  }
  const options = (over: Partial<Parameters<typeof useLogView>[0]> = {}) => ({
    pageId: 'p1',
    pageRef: () => '2',
    call,
    updateOptions,
    notify,
    saveWrapInterval: (value: string) => savedWrapIntervals.push(value),
    onSplitterSettle: (recv: number | null, sendHeight: number | null) =>
      splitterSettles.push([recv, sendHeight]),
    ...over,
  })
  return { calls, answers, patches, notices, savedWrapIntervals, splitterSettles, options }
}

/** 等 hook 攒的增量按 rAF 落进 atoms（flushAppend 排在这帧的前一批回调里）。 */
const flushFrame = async () => {
  await act(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)))
  })
}

/** 挂 hook 并用空快照播种（logFeed 回到接续状态，事件 seq 从 1 接得上）。 */
async function renderSeeded(h: ReturnType<typeof makeHarness>) {
  h.answers.push({ ok: true, error: null, result: { text: '' } })
  const view = renderHook((props) => useLogView(props), { initialProps: h.options() })
  await act(async () => {
    await view.result.current.resync()
  })
  return view
}

describe('useLogView 接续与 flush', () => {
  it('page_log 增量按方向折算进两栏缓冲，rAF 一帧一并落三 atoms', async () => {
    const h = makeHarness()
    const view = await renderSeeded(h)
    act(() => {
      view.result.current.onPageLog(logEvent(1, '[RX]hello\n'))
      view.result.current.onPageLog(logEvent(2, '[10:00:00.001] [TX]at\n'))
    })
    // 批量 flush（ui-polish2/06）：帧没到，显示还是空的。
    expect(view.result.current.receiveText).toBe('')
    await flushFrame()
    expect(view.result.current.receiveText).toBe('[RX]hello\n[10:00:00.001] [TX]at\n')
    expect(view.result.current.rxLog).toBe('[RX]hello\n')
    expect(view.result.current.txLog).toBe('[10:00:00.001] [TX]at\n')
  })

  it('seq 缺口触发对账：log 现查页引用播种三栏，攒着的增量一并盖住', async () => {
    const h = makeHarness()
    const view = await renderSeeded(h)
    act(() => {
      view.result.current.onPageLog(logEvent(1, '[RX]攒着\n'))
      // 缺口（1 之后来 3）：触发对账，触发事件本身进缓冲；resync 一拍内
      // 就会取走快照回答，所以先备好。
      h.answers.push({
        ok: true,
        error: null,
        result: { text: '[RX]快照收\n[10:00:00.002] [TX]快照发\n' },
      })
      view.result.current.onPageLog(logEvent(3, '[RX]缺口\n'))
    })
    await act(async () => {})
    // log 走现查的位置引用（pageRef），不是渲染闭包里的 pageId。
    expect(h.calls.at(-1)).toEqual({ method: 'log', params: { page: '2' } })
    expect(view.result.current.receiveText).toBe('[RX]快照收\n[10:00:00.002] [TX]快照发\n')
    expect(view.result.current.rxLog).toBe('[RX]快照收\n')
    expect(view.result.current.txLog).toBe('[10:00:00.002] [TX]快照发\n')
    // 攒着的增量被种子盖住：flush 后也不会再冒出来。
    await flushFrame()
    expect(view.result.current.receiveText).toBe('[RX]快照收\n[10:00:00.002] [TX]快照发\n')
  })

  it('快照对账失败：安静放弃（轮询如实亮连接态），不弹提示', async () => {
    const h = makeHarness()
    const view = await renderSeeded(h)
    // resync 一拍内取回答：失败回答先备好再发缺口事件。
    h.answers.push({ ok: false, error: '页面没了', result: null })
    act(() => view.result.current.onPageLog(logEvent(2, '[RX]缺口\n')))
    await act(async () => {})
    expect(h.notices).toEqual([])
    expect(view.result.current.receiveText).toBe('')
  })
})

describe('useLogView 选项镜像', () => {
  it('开关各落一个 update_options 键；锁定是纯本地态不落核心', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useLogView(props), { initialProps: h.options() })
    act(() => {
      result.current.toggleSplit(true)
      result.current.toggleHex(true)
      result.current.toggleLogMode(false)
      result.current.togglePaused(true)
      result.current.changeRxCharset('utf-8')
      result.current.toggleWrap(false)
      result.current.toggleLocked(true)
    })
    expect(h.patches).toEqual([
      { rx_tx_split: true },
      { hex: true },
      { log_mode: false },
      { paused: true },
      { rx_charset: 'utf-8' },
      { wrap: false },
    ])
    expect(result.current.split).toBe(true)
    expect(result.current.hex).toBe(true)
    expect(result.current.logMode).toBe(false)
    expect(result.current.paused).toBe(true)
    expect(result.current.rxCharset).toBe('utf-8')
    expect(result.current.wrap).toBe(false)
    expect(result.current.locked).toBe(true)
  })

  it('ready 落核心的 wrap 现读：勾选翻新后 wrapOptionForReady 跟着走', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useLogView(props), { initialProps: h.options() })
    expect(result.current.wrapOptionForReady()).toBe(true)
    act(() => result.current.toggleWrap(false))
    expect(result.current.wrapOptionForReady()).toBe(false)
  })

  it('自动换行间隔落定三路齐落（update_options + 设置写回 + 输入框）；非法回默认', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useLogView(props), { initialProps: h.options() })
    act(() => result.current.setWrapInterval('500'))
    act(() => result.current.settleWrapInterval())
    expect(h.patches).toEqual([{ wrap_interval_ms: 500 }])
    expect(result.current.wrapInterval).toBe('500')
    expect(h.savedWrapIntervals).toEqual(['500'])
    act(() => result.current.setWrapInterval('abc'))
    act(() => result.current.settleWrapInterval())
    expect(h.patches[1]).toEqual({ wrap_interval_ms: 200 })
    expect(result.current.wrapInterval).toBe('200')
    expect(h.savedWrapIntervals).toEqual(['500', '200'])
  })
})

describe('useLogView 清空与客户端栏', () => {
  it('清空接收：单栏混合与两栏一起清并提示', async () => {
    const h = makeHarness()
    h.answers.push({
      ok: true,
      error: null,
      result: { text: '[RX]a\n[10:00:00.000] [TX]b\n' },
    })
    const { result } = renderHook((props) => useLogView(props), { initialProps: h.options() })
    await act(async () => {
      await result.current.resync()
    })
    act(() => result.current.clearReceive())
    expect(result.current.receiveText).toBe('')
    expect(result.current.rxLog).toBe('')
    expect(result.current.txLog).toBe('')
    expect(h.notices).toEqual([{ text: '已清空接收缓冲', tone: 'ok' }])
  })

  it('断客户端：「全部」走 peer 空串、选中单个走地址、失败报错（page 参数照旧）', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useLogView(props), { initialProps: h.options() })
    await act(async () => {
      await result.current.disconnectClient()
    })
    expect(h.calls[0]).toEqual({ method: 'disconnect_client', params: { page: 'p1', peer: '' } })
    expect(h.notices[0]).toEqual({ text: '已断开全部客户端', tone: 'ok' })
    act(() => result.current.setSelectedClient('1.2.3.4:5678'))
    await act(async () => {
      await result.current.disconnectClient()
    })
    expect(h.calls[1]!.params).toEqual({ page: 'p1', peer: '1.2.3.4:5678' })
    expect(h.notices[1]).toEqual({ text: '已断开 1.2.3.4:5678', tone: 'ok' })
    h.answers.push({ ok: false, error: '对端不存在', result: null })
    await act(async () => {
      await result.current.disconnectClient()
    })
    expect(h.notices[2]).toEqual({ text: '对端不存在', tone: 'danger' })
  })
})

describe('useLogView 分隔条', () => {
  it('applyRecvHeight 无容器时按 Math.round 落（几何夹取留 e2e）', () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useLogView(props), { initialProps: h.options() })
    act(() => result.current.applyRecvHeight(120.6))
    expect(result.current.recvHeight).toBe(121)
  })

  it('没拖过就抬手：不触发存档也不炸', () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useLogView(props), { initialProps: h.options() })
    act(() => result.current.onSplitterUp())
    expect(h.splitterSettles).toEqual([])
    expect(result.current.recvHeight).toBe(null)
  })
})
