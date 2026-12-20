// @vitest-environment jsdom
// 发送卡 hook 的钉子（票 arch-deepening-2/03）：打字→send_text 节流同步与
// 读回（自家回声不动框、别人写的跟走）、HEX/ASCII/转义/自动回车的 send 帧内
// 容、循环发送的开关与周期落定（非法回默认）、数据源簇（挑/取消/关勾连路径
// 清、核心侧路径被清的勾回弹、send_file 沿对齐）、UDP 目标拦截与历史记忆、
// 连接关闭的丢弃路。call/updateOptions/notify 全替身，零真连接——SendReceivePage
// 的 wiring 断言随本票迁到这里（spec 决定 6）。
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSendCard } from './useSendCard'

type Answer = { ok: boolean; error: string | null; result: unknown }

function makeHarness() {
  const calls: Array<{ method: string; params: Record<string, unknown> }> = []
  const answers: Answer[] = []
  const patches: Array<Record<string, unknown>> = []
  const notices: Array<{ text: string; tone?: string }> = []
  const savedLoopIntervals: string[] = []
  const rememberedRemotes: string[] = []
  const call = async (method: string, params: unknown): Promise<Answer> => {
    calls.push({ method, params: params as Record<string, unknown> })
    return answers.shift() ?? { ok: true, error: null, result: null }
  }
  // 与真页面的 updateOptions 同构：内部走 call，失败如实带回（update_options
  // 的失败预支在 answers 队列里）。
  const updateOptions = async (patch: Record<string, unknown>): Promise<boolean> => {
    patches.push(patch)
    return answers.shift()?.ok ?? true
  }
  const notify = (text: string, _durationMs?: number, tone?: 'ok' | 'warn' | 'danger') => {
    notices.push({ text, tone })
  }
  const options = (over: Partial<Parameters<typeof useSendCard>[0]> = {}) => ({
    pageId: 'p1',
    sendTextFromCore: '',
    sendFileFromCore: false,
    selectedPath: null,
    isUdp: false,
    udpRemote: '1.2.3.4:9000',
    call,
    updateOptions,
    notify,
    saveLoopInterval: (value: string) => savedLoopIntervals.push(value),
    rememberUdpRemote: (remote: string) => rememberedRemotes.push(remote),
    ...over,
  })
  return { calls, answers, patches, notices, savedLoopIntervals, rememberedRemotes, options }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('useSendCard 发送框同步', () => {
  it('打字节流后 send_text 一发进核心；回答翻新观察值，自家回声不动框', async () => {
    const h = makeHarness()
    h.answers.push({ ok: true, error: null, result: { send_text: 'hello' } })
    const { result, rerender } = renderHook((props) => useSendCard(props), {
      initialProps: h.options(),
    })
    act(() => {
      result.current.syncSendBox('hel')
      result.current.syncSendBox('hello')
    })
    expect(h.calls).toHaveLength(0)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(h.calls).toEqual([
      { method: 'update_options', params: { page: 'p1', send_text: 'hello' } },
    ])
    expect(result.current.sendText).toBe('hello')
    // 自家回声（核心报同值）：框不动。
    rerender(h.options({ sendTextFromCore: 'hello' }))
    await act(async () => {})
    expect(result.current.sendText).toBe('hello')
  })

  it('核心的发送框被别人（AI）写了：框跟着走（票 25 的读回）', async () => {
    const h = makeHarness()
    const { result, rerender } = renderHook((props) => useSendCard(props), {
      initialProps: h.options(),
    })
    rerender(h.options({ sendTextFromCore: 'AT+CGMR' }))
    await act(async () => {})
    expect(result.current.sendText).toBe('AT+CGMR')
  })

  it('连接关闭的丢弃路：节流器里的同步不再打向已关的连接', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSendCard(props), { initialProps: h.options() })
    act(() => {
      result.current.syncSendBox('hello')
      result.current.dropPendingSync()
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300)
    })
    expect(h.calls).toEqual([])
  })
})

describe('useSendCard 发送编排', () => {
  it('HEX 勾选：send 带 hex、text null、自动回车随开关，成功报字节数', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSendCard(props), { initialProps: h.options() })
    act(() => {
      result.current.syncSendBox('hi')
      result.current.toggleSendHex(true)
      result.current.toggleSendNewline(true)
    })
    h.answers.push({ ok: true, error: null, result: { sent: 2 } })
    await act(async () => {
      await result.current.doSend()
    })
    expect(h.calls[0]).toEqual({
      method: 'send',
      params: { page: 'p1', text: null, hex: 'hi', append_newline: true },
    })
    expect(h.notices).toEqual([{ text: '已发送 2 字节', tone: 'ok' }])
    expect(result.current.sendHex).toBe(true)
  })

  it('转义关着反斜杠预加倍（核心解析恰好还原）、开着原样交；失败报错不发', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSendCard(props), { initialProps: h.options() })
    act(() => {
      result.current.syncSendBox('C:\\path')
      result.current.toggleSendHex(false)
    })
    await act(async () => {
      await result.current.doSend()
    })
    expect(h.calls[0]!.params).toEqual({
      page: 'p1',
      text: 'C:\\\\path',
      hex: null,
      append_newline: false,
    })
    act(() => result.current.toggleSendEscape(true))
    await act(async () => {
      await result.current.doSend()
    })
    expect(h.calls[1]!.params).toEqual({
      page: 'p1',
      text: 'C:\\path',
      hex: null,
      append_newline: false,
    })
    h.answers.push({ ok: false, error: '页面没了', result: null })
    await act(async () => {
      await result.current.doSend()
    })
    expect(h.notices.at(-1)).toEqual({ text: '页面没了', tone: 'danger' })
  })

  it('校验和与发送字符集各落一个 update_options 键', () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSendCard(props), { initialProps: h.options() })
    act(() => {
      result.current.changeChecksum('sum8')
      result.current.changeTxCharset('utf-8')
    })
    expect(h.patches).toEqual([{ send_checksum: 'sum8' }, { tx_charset: 'utf-8' }])
    expect(result.current.checksum).toBe('sum8')
    expect(result.current.txCharset).toBe('utf-8')
  })

  it('UDP：目标没填 IP:端口拦发送；目标合法发送成功后记忆远程主机', async () => {
    const h = makeHarness()
    const { result, rerender } = renderHook((props) => useSendCard(props), {
      initialProps: h.options({ isUdp: true, udpRemote: '不是目标' }),
    })
    act(() => result.current.syncSendBox('hi'))
    await act(async () => {
      await result.current.doSend()
    })
    expect(h.calls).toEqual([])
    expect(h.notices).toEqual([{ text: '远程主机要填成 IP:端口', tone: 'danger' }])
    rerender(h.options({ isUdp: true, udpRemote: '1.2.3.4:9000' }))
    act(() => result.current.toggleSendHex(false))
    h.answers.push({ ok: true, error: null, result: { sent: 2 } })
    await act(async () => {
      await result.current.doSend()
    })
    expect(h.calls[0]).toEqual({
      method: 'send',
      params: { page: 'p1', text: 'hi', hex: null, append_newline: false },
    })
    expect(h.rememberedRemotes).toEqual(['1.2.3.4:9000'])
  })
})

describe('useSendCard 循环发送', () => {
  it('开关落 autosend；周期落定三路齐落、非法回默认；断开弹回只翻本地', async () => {
    const h = makeHarness()
    const { result } = renderHook((props) => useSendCard(props), { initialProps: h.options() })
    await act(async () => {
      await result.current.toggleAutosend(true)
    })
    expect(h.patches).toEqual([{ autosend: true }])
    expect(result.current.autosend).toBe(true)
    act(() => {
      result.current.setAutosendInterval('abc')
      result.current.settleAutosendInterval()
    })
    expect(h.patches[1]).toEqual({ autosend_interval_ms: 3000 })
    expect(result.current.autosendInterval).toBe('3000')
    expect(h.savedLoopIntervals).toEqual(['3000'])
    // 断开弹回（页面在断开的沿上调）：只翻本地态，不落核心。
    act(() => result.current.autosendOff())
    expect(result.current.autosend).toBe(false)
    expect(h.patches).toHaveLength(2)
  })
})

describe('useSendCard 文件数据源', () => {
  it('挑文件：select_path 后开源；挑不成勾弹回；关勾连路径一起清；取消不动勾', async () => {
    const h = makeHarness()
    h.answers.push({ ok: true, error: null, result: null })
    h.answers.push({ ok: true, error: null, result: null })
    const { result } = renderHook((props) => useSendCard(props), { initialProps: h.options() })
    act(() => result.current.openFileDialog())
    expect(result.current.fileDialog).toBe('source')
    await act(async () => {
      await result.current.pickSourceFile('/tmp/feed.bin')
    })
    expect(result.current.fileDialog).toBe(null)
    expect(result.current.sendFile).toBe(true)
    expect(h.calls[0]).toEqual({
      method: 'select_path',
      params: { page: 'p1', path: '/tmp/feed.bin' },
    })
    expect(h.patches[0]).toEqual({ send_file_source: true })
    // 挑不成（update_options 失败）：勾弹回——界面状态和实际一致。
    h.answers.push({ ok: true, error: null, result: null })
    h.answers.push({ ok: false, error: '页面没了', result: null })
    await act(async () => {
      await result.current.pickSourceFile('/tmp/x.bin')
    })
    expect(result.current.sendFile).toBe(false)
    // 「×」小片：连路径一起清（旧 on_send_file_toggled(False) 的语义）。
    act(() => result.current.toggleSendFile(false))
    expect(h.patches.at(-1)).toEqual({ send_file_path: '', send_file_source: false })
    // 取消对话框：勾不动。
    act(() => {
      result.current.openFileDialog()
      result.current.cancelSourceFile()
    })
    expect(result.current.fileDialog).toBe(null)
  })

  it('核心侧路径被清：勾回弹；send_file 沿上对齐如实（刷新后还开着就亮）', async () => {
    const h = makeHarness()
    const { result, rerender } = renderHook((props) => useSendCard(props), {
      initialProps: h.options({ sendFileFromCore: true, selectedPath: '/tmp/feed.bin' }),
    })
    await act(async () => {})
    expect(result.current.sendFile).toBe(true)
    // 路径从有到无（AI 经接口清了路径）：勾跟着取消（票 15 的双向同步）。
    rerender(h.options({ sendFileFromCore: true, selectedPath: null }))
    await act(async () => {})
    expect(result.current.sendFile).toBe(false)
    // 路径本来就没有不算：不再回弹（沿语义）。
    rerender(h.options({ sendFileFromCore: true, selectedPath: null }))
    await act(async () => {})
    expect(result.current.sendFile).toBe(false)
  })
})
