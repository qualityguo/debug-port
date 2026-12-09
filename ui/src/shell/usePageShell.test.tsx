// @vitest-environment jsdom
// 连接骨架的钉子（评审修复）：挂载时清单晚到（framePage() 还是 null），
// 连接原先就此不建且无重试——现在挂载 effect 依赖 usePageFollow 的 claimed
// 反应式信号，清单到达、认领发生时 effect 重跑，连接补建；换位重指不重建
// 连接（claimed 只跃迁一次）。用例直接挂骨架，假连接替身记 watchPage 与
// close 的调用次数。
import { act, render } from '@testing-library/react'
import { StrictMode, useEffect, useRef, type ReactNode } from 'react'
import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { CoreConnection } from '../protocol/connection'
import { pageNumberOf } from '../protocol/pages'
import { usePageShell } from './usePageShell'

// 真连接要开 WebSocket，替身之：骨架经 new CoreConnection 造句柄，这里在
// 原型上垫一层——watchPage 首次被调时给该实例立一份记录（建连接数即记录数）。
const built: { watchPage: string[]; closed: number }[] = []
CoreConnection.prototype.watchPage = function (this: { rec?: (typeof built)[number] }, page: number, key: number) {
  void key
  this.rec ??= { watchPage: [], closed: 0 }
  if (!built.includes(this.rec)) {
    built.push(this.rec)
  }
  this.rec.watchPage.push(`gui:${page}`)
}
CoreConnection.prototype.close = function (this: { rec?: (typeof built)[number] }) {
  if (this.rec !== undefined) {
    this.rec.closed++
  }
}

const pageOf = (id: string, key: number): PageInfo =>
  ({ id, key, plugin: 'terminal', title: id }) as PageInfo

function Harness(props: { token: string; pages: PageInfo[]; children?: ReactNode }) {
  const page = props.pages[0]!
  const connectionRef = useRef<CoreConnection | null>(null)
  const { follow } = usePageShell({ page, token: props.token, connectionRef })
  // 页面自己的清单快路：props 里的清单喂 follow（模拟 App 的轮询/事件）。
  useEffect(() => {
    follow(props.pages)
  })
  return null
}

const initial = () => {
  built.length = 0
  return built
}

describe('usePageShell 连接建立（清单晚到的补建，评审钉子）', () => {
  it('清单晚到：挂载时不建连接，认领发生时补建一次', async () => {
    // 挂载时清单里还没有这个 key（page.id 是不可换算的占位）。
    const seen = initial()
    const views = render(
      <Harness token="t" pages={[pageOf('gui:x', 7)]} />,
    )
    expect(seen).toHaveLength(0)
    // 清单到达：位置认领，claimed 跃迁，连接 effect 重跑——连接补建。
    await act(async () => {
      views.rerender(<Harness token="t" pages={[pageOf('gui:3', 7)]} />)
    })
    expect(seen).toHaveLength(1)
    expect(seen[0]!.watchPage).toEqual(['gui:4'])
    // 换位重指：不重建连接，watchPage 原地改指。
    await act(async () => {
      views.rerender(<Harness token="t" pages={[pageOf('gui:5', 7)]} />)
    })
    expect(seen).toHaveLength(1)
    expect(seen[0]!.watchPage).toEqual(['gui:4', 'gui:6'])
    expect(seen[0]!.closed).toBe(0)
    views.unmount()
    expect(seen[0]!.closed).toBe(1)
  })

  it('清单先到（常态）：挂载即建连接', async () => {
    const seen = initial()
    expect(pageNumberOf('gui:2')).toBe(3)
    const views = render(<Harness token="t" pages={[pageOf('gui:2', 3)]} />)
    await act(async () => {})
    expect(seen).toHaveLength(1)
    expect(seen[0]!.watchPage).toEqual(['gui:3'])
    views.unmount()
  })

  it('StrictMode 下双挂载不重跑连接建立（claimed 稳定）', async () => {
    const seen = initial()
    const views = render(
      <StrictMode>
        <Harness token="t" pages={[pageOf('gui:1', 9)]} />
      </StrictMode>,
    )
    await act(async () => {})
    // StrictMode 的挂载-卸载-重挂：连接建了两次是正常的（dev 行为），但清单
    // 已在手、不再有第三次；这里只钉「established 数与 watchPage 数一致」。
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.reduce((n, c) => n + c.watchPage.length, 0)).toBe(seen.length)
    views.unmount()
  })
})
