import { describe, expect, it } from 'vitest'
import { AiWriteToggle } from './aiWrite'

// 状态栏「AI 写」toggle 的外壳侧状态（票 ai-input-visibility/05）：开关存核心，
// 外壳连上时查一次初值（get_ai_write_allowed），之后只听 ai_write_changed 事件
// （票 04 的约定：值没变的 set 不广播，所以不会被自己的回声打翻）。点击先乐观
// 翻转，set 失败回滚——回滚回到最近一次核心确认过的值（初值、事件或成功回答），
// 在途事件纠正过的话就回到纠正后的值。

describe('AiWriteToggle', () => {
  it('初值到手才算知道现状，之后事件就地更新', () => {
    const toggle = new AiWriteToggle()
    const seen: boolean[] = []
    toggle.onChange = (allowed) => seen.push(allowed)

    // 初值没到手：按钮不该画出来。
    expect(toggle.known).toBe(false)

    toggle.init(false)
    expect(toggle.known).toBe(true)
    expect(toggle.allowed).toBe(false)
    expect(seen).toEqual([false])

    // 事件跟随：别的壳翻的，这边就地变。
    toggle.follow(true)
    expect(toggle.allowed).toBe(true)
    expect(seen).toEqual([false, true])
  })

  it('点击乐观翻转：先变再问，回答以核心确认值落定', async () => {
    const toggle = new AiWriteToggle()
    toggle.init(true)
    const seen: boolean[] = []
    toggle.onChange = (allowed) => seen.push(allowed)

    // 把回答攥在手里：set 的兑现时机由测试定（乐观窗口才看得见）。
    const gate: { release: (allowed: boolean) => void } = { release: () => {} }
    const sent: boolean[] = []
    const flip = toggle.toggle(
      (allowed) =>
        new Promise<boolean>((resolve) => {
          sent.push(allowed)
          gate.release = resolve
        }),
    )
    // set 还在路上，界面已经翻过去了（乐观更新）。
    expect(sent).toEqual([false])
    expect(toggle.allowed).toBe(false)
    expect(seen).toEqual([false])

    gate.release(false)
    await expect(flip).resolves.toBeNull()
    expect(toggle.allowed).toBe(false)
  })

  it('set 失败回滚到翻转前的值，错误文案带回来给状态栏提示', async () => {
    const toggle = new AiWriteToggle()
    toggle.init(true)
    const seen: boolean[] = []
    toggle.onChange = (allowed) => seen.push(allowed)

    const reason = await toggle.toggle(async () => {
      throw new Error('人已在界面屏蔽 AI 输入')
    })
    expect(reason).toBe('人已在界面屏蔽 AI 输入')
    expect(toggle.allowed).toBe(true)
    expect(seen).toEqual([false, true])
  })

  it('在途事件纠正过的失败，回滚到纠正后的值而不是翻转前的老值', async () => {
    const toggle = new AiWriteToggle()
    toggle.init(true)

    const flip = toggle.toggle(
      () =>
        new Promise<boolean>((_resolve, reject) => {
          // set 还在路上，别的壳先把开关定了（事件先到），随后这次 set 失败。
          toggle.follow(false)
          reject(new Error('和核心的连接断了'))
        }),
    )
    await expect(flip).resolves.toBe('和核心的连接断了')
    // 权威值是事件带来的 false，回滚不把它冲回 true。
    expect(toggle.allowed).toBe(false)
  })

  it('初值没到手就点：不发请求，错误文案带回来', async () => {
    const toggle = new AiWriteToggle()
    let called = 0
    const reason = await toggle.toggle(async () => {
      called += 1
      return true
    })
    expect(reason).not.toBeNull()
    expect(called).toBe(0)
  })
})
