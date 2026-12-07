import { describe, expect, it } from 'vitest'
import { applyTheme, resolveTheme, type ThemePreference } from './theme'

// 主题的解析规则（票 23）：进程强制（theme 方法给的那份）说了算；system 才看
// 系统深浅色。落到文档上是根元素上的 data-theme 属性，CSS 只对 dark 覆盖。

describe('resolveTheme', () => {
  it('强制 dark/light 不看系统', () => {
    expect(resolveTheme('dark', false)).toBe('dark')
    expect(resolveTheme('dark', true)).toBe('dark')
    expect(resolveTheme('light', true)).toBe('light')
    expect(resolveTheme('light', false)).toBe('light')
  })

  it('system 跟随系统深浅色', () => {
    expect(resolveTheme('system', true)).toBe('dark')
    expect(resolveTheme('system', false)).toBe('light')
  })

  it('未拿到核心的回答之前按 system 对待', () => {
    const unset: ThemePreference | undefined = undefined
    expect(resolveTheme(unset ?? 'system', false)).toBe('light')
  })
})

describe('applyTheme', () => {
  it('把生效主题落到根元素的 data-theme 上（CSS 只对 dark 覆盖）', () => {
    const root = { dataset: {} as Record<string, string> }
    applyTheme('dark', root as unknown as HTMLElement)
    expect(root.dataset.theme).toBe('dark')
    applyTheme('light', root as unknown as HTMLElement)
    expect(root.dataset.theme).toBe('light')
  })
})
