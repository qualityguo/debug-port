// @vitest-environment jsdom
// 「保存」面板 hook 的钉子（票 arch-deepening-2/01）：开合+播种、外点/Esc
// 收层、空路径被拒、开始/停止保存的调用序列与乐观更新、核心真值沿上对齐、
// save_snapshot 落盘、对话框两路分派、list_dir 通路。call/notify 全替身，
// 零真连接——原两页 e2e 里的 wiring 断言随本票迁到这里（spec 决定 6）。
import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useSavePanel } from './useSavePanel'

type Answer = { ok: boolean; error: string | null; result: unknown }

function makeHarness() {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const answers: Answer[] = []
  const notices: Array<{ text: string; tone?: string }> = []
  const call = async (method: string, params: unknown): Promise<Answer> => {
    calls.push({ method, params: params as Record<string, unknown> })
    return answers.shift() ?? { ok: true, error: null, result: null }
  }
  const notify = (text: string, _durationMs?: number, tone?: 'ok' | 'warn' | 'danger') => {
    notices.push({ text, tone })
  }
  const options = (over: Partial<Parameters<typeof useSavePanel>[0]> = {}) => ({
    pageId: 'p1',
    call,
    notify,
    coreRecording: false,
    selectedPath: undefined,
    snapshotText: () => 'snapshot-text',
    ...over,
  })
  return { calls, answers, notices, options }
}

const outsidePointerDown = () => {
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
}

describe('useSavePanel 开合与播种', () => {
  it('打开时空框播种选中路径；关了再开不顶掉已填的框', () => {
    const h = makeHarness()
    const { result, rerender } = renderHook((props) => useSavePanel(props), {
      initialProps: h.options({ selectedPath: '/tmp/a.txt' }),
    })
    expect(result.current.savePop).toBe(false)
    act(() => result.current.toggleSavePop())
    expect(result.current.savePop).toBe(true)
    expect(result.current.livePath).toBe('/tmp/a.txt')
    // 关了再开：框里已有值，不重播（原两页语义）。
    act(() => result.current.toggleSavePop())
    act(() => result.current.toggleSavePop())
    expect(result.current.livePath).toBe('/tmp/a.txt')
    // 没有选中路径就不播，框保持空。
    rerender(h.options())
    act(() => result.current.toggleSavePop())
    act(() => result.current.toggleSavePop())
    expect(result.current.livePath).toBe('/tmp/a.txt')
  })
})

describe('useSavePanel 收层', () => {
  it('外点收起；锚点内（面板本体/入口图标/文件对话框）按下不收；Esc 收起', () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSavePanel(props), { initialProps: h.options() })
    act(() => result.current.toggleSavePop())
    expect(result.current.savePop).toBe(true)
    // 锚点内按下不收。
    const anchor = document.createElement('div')
    anchor.className = 'record-pop'
    document.body.append(anchor)
    anchor.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(result.current.savePop).toBe(true)
    // 外点收起。
    act(() => outsidePointerDown())
    expect(result.current.savePop).toBe(false)
    // Esc 收起。
    act(() => result.current.toggleSavePop())
    act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
    expect(result.current.savePop).toBe(false)
    anchor.remove()
  })
})

describe('useSavePanel 实时保存', () => {
  it('空路径点开始保存被拒并提示，不发起任何调用', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSavePanel(props), { initialProps: h.options() })
    await act(async () => {
      await result.current.startLive()
    })
    expect(h.notices).toEqual([{ text: '请先选择保存路径', tone: 'danger' }])
    expect(h.calls).toEqual([])
  })

  it('开始保存：先 select_path 再按类型与拆分档 record；成功图标亮并提示记录中', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSavePanel(props), { initialProps: h.options() })
    act(() => {
      result.current.setLivePath('/tmp/a.log')
      result.current.setLiveKind('data')
      result.current.setLiveSplit('Mb10')
    })
    await act(async () => {
      await result.current.startLive()
    })
    expect(h.calls.map((c) => c.method)).toEqual(['select_path', 'record'])
    expect(h.calls[1]!.params).toEqual({ page: 'p1', on: true, kind: 'data', split: 'Mb10' })
    expect(result.current.recording).toBe(true)
    expect(h.notices).toEqual([{ text: '记录中：/tmp/a.log', tone: 'ok' }])
  })

  it('默认类型日志、不拆分：record 带 kind:log、split:null（终端页同款参数）', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSavePanel(props), { initialProps: h.options() })
    act(() => {
      result.current.setLivePath('/tmp/a.log')
    })
    await act(async () => {
      await result.current.startLive()
    })
    expect(h.calls[1]!.params).toEqual({ page: 'p1', on: true, kind: 'log', split: null })
  })

  it('开不成：图标弹回不亮，报错带原因', async () => {
    const h = makeHarness()
    h.answers.push({ ok: true, error: null, result: null })
    h.answers.push({ ok: false, error: '路径不可写', result: null })
    const { result } = renderHook((props) => useSavePanel(props), { initialProps: h.options() })
    act(() => {
      result.current.setLivePath('/tmp/a.log')
    })
    await act(async () => {
      await result.current.startLive()
    })
    expect(result.current.recording).toBe(false)
    expect(h.notices).toEqual([{ text: '路径不可写', tone: 'danger' }])
  })

  it('停止保存：图标先灭，record 关，提示已停止记录', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSavePanel(props), { initialProps: h.options() })
    act(() => {
      result.current.setLivePath('/tmp/a.log')
    })
    await act(async () => {
      await result.current.startLive()
    })
    await act(async () => {
      result.current.stopLive()
    })
    expect(result.current.recording).toBe(false)
    expect(h.calls[2]!.params).toEqual({ page: 'p1', on: false })
    expect(h.notices[1]).toEqual({ text: '已停止记录', tone: 'ok' })
  })

  it('核心真值沿上对齐：外壳刷新后核心还开着记录时图标如实亮着', async () => {
    const h = makeHarness()
    const { result, rerender } = renderHook((props) => useSavePanel(props), {
      initialProps: h.options(),
    })
    expect(result.current.recording).toBe(false)
    rerender(h.options({ coreRecording: true }))
    await act(async () => {})
    expect(result.current.recording).toBe(true)
  })
})

describe('useSavePanel 保存当前数据与对话框', () => {
  it('saveNow：关对话框、带页面文本落盘，成功提示已保存', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSavePanel(props), { initialProps: h.options() })
    act(() => {
      result.current.openSaveDialog('now')
    })
    expect(result.current.saveDialog).toBe('now')
    await act(async () => {
      await result.current.saveNow('/tmp/b.txt')
    })
    expect(result.current.saveDialog).toBe(null)
    expect(h.calls[0]!.method).toBe('save_snapshot')
    expect(h.calls[0]!.params).toEqual({ page: 'p1', path: '/tmp/b.txt', text: 'snapshot-text' })
    expect(h.notices).toEqual([{ text: '已保存：/tmp/b.txt', tone: 'ok' }])
  })

  it('saveNow 失败报错带原因；pickLivePath 只填框不开记录；对话框两路分派', async () => {
    const h = makeHarness()
    h.answers.push({ ok: false, error: '磁盘满了', result: null })
    const { result } = renderHook((props) => useSavePanel(props), { initialProps: h.options() })
    await act(async () => {
      await result.current.saveNow('/tmp/b.txt')
    })
    expect(h.notices).toEqual([{ text: '磁盘满了', tone: 'danger' }])
    // 'live' 那一路：挑完只填路径框，record 一次都不发。
    act(() => {
      result.current.openSaveDialog('live')
    })
    await act(async () => {
      result.current.pickLivePath('/tmp/c.log')
    })
    expect(result.current.saveDialog).toBe(null)
    expect(result.current.livePath).toBe('/tmp/c.log')
    expect(h.calls).toHaveLength(1)
    act(() => {
      result.current.closeSaveDialog()
    })
    expect(result.current.saveDialog).toBe(null)
  })

  it('list_dir 通路：成功透传结果，失败抛带原因的错', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSavePanel(props), {
      initialProps: h.options(),
    })
    h.answers.push({ ok: true, error: null, result: { path: '/tmp', entries: [] } })
    await act(async () => {
      await expect(result.current.listDir()).resolves.toEqual({ path: '/tmp', entries: [] })
      expect(h.calls[0]!.params).toEqual({ path: null })
    })
    h.answers.push({ ok: false, error: '没权限', result: null })
    await act(async () => {
      await expect(result.current.listDir('/tmp')).rejects.toThrow('没权限')
    })
  })
})
