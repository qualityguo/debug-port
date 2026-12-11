// xterm 主题从主题变量折算（票 ui-polish/04）：Terminal 构造要的 theme 是
// 一个 JS 对象，色值得从 CSS 变量里现取（深浅两套各一档，themeCss 的检查管
// 覆盖）。映射本身是纯的：给一个「变量名 → 色值」的读法，钉住每个字段接的
// 是哪个变量——接错了变量，观感机验（截图）之前这里先红。
import { describe, expect, it } from 'vitest'
import { xtermTheme } from './terminalTheme'

/** 按名字喂假值的读法：漏掉的变量返回空串（getComputedStyle 的口径）。 */
const fakeGet = (vars: Record<string, string>) => (name: string) => vars[name] ?? ''

describe('xtermTheme：主题变量接进 Terminal 的 theme', () => {
  it('前景、背景、光标、选区各接各的变量', () => {
    const theme = xtermTheme(
      fakeGet({
        '--terminal-fg': '#d4d4d4',
        '--terminal-bg': '#141414',
        '--terminal-cursor': '#ffffff',
        '--terminal-selection': 'rgba(255, 255, 255, 0.24)',
        '--terminal-scroll-thumb': 'rgba(255, 255, 255, 0.2)',
        '--terminal-scroll-thumb-hover': 'rgba(255, 255, 255, 0.38)',
        '--terminal-scroll-track': 'rgba(255, 255, 255, 0.05)',
      }),
    )
    expect(theme.foreground).toBe('#d4d4d4')
    expect(theme.background).toBe('#141414')
    expect(theme.cursor).toBe('#ffffff')
    expect(theme.selectionBackground).toBe('rgba(255, 255, 255, 0.24)')
    expect(theme.scrollbarSliderBackground).toBe('rgba(255, 255, 255, 0.2)')
    expect(theme.scrollbarSliderHoverBackground).toBe('rgba(255, 255, 255, 0.38)')
    expect(theme.scrollbarSliderActiveBackground).toBe('rgba(255, 255, 255, 0.38)')
    // 标尺区边框隐进轨道（不用装饰器时默认取前景色，是条多余的亮线）。
    expect(theme.overviewRulerBorder).toBe('rgba(255, 255, 255, 0.05)')
  })

  it('光标底色（cursorAccent）跟背景同一个变量：块状光标下的字还有得读', () => {
    const theme = xtermTheme(fakeGet({ '--terminal-bg': '#000000' }))
    expect(theme.cursorAccent).toBe('#000000')
    expect(theme.cursorAccent).toBe(theme.background)
  })

  it('变量缺了就不给字段，让 xterm 落回自己的默认', () => {
    const theme = xtermTheme(fakeGet({}))
    expect(theme.foreground).toBeUndefined()
    expect(theme.background).toBeUndefined()
    expect(theme.cursor).toBeUndefined()
    expect(theme.selectionBackground).toBeUndefined()
    expect(theme.scrollbarSliderBackground).toBeUndefined()
  })

  // ---- ANSI 16 色（ui-polish2/05）：16 色 SGR 与 256 色表的前 16 项走主题 ----

  it('ANSI 16 色逐字段接对变量（黑到白、亮黑到亮白）', () => {
    const theme = xtermTheme(
      fakeGet({
        '--terminal-ansi-black': '#141414',
        '--terminal-ansi-red': '#f14c4c',
        '--terminal-ansi-green': '#23d18b',
        '--terminal-ansi-yellow': '#f5f543',
        '--terminal-ansi-blue': '#3b8eea',
        '--terminal-ansi-magenta': '#d670d6',
        '--terminal-ansi-cyan': '#29b8db',
        '--terminal-ansi-white': '#e5e5e5',
        '--terminal-ansi-bright-black': '#767676',
        '--terminal-ansi-bright-red': '#f14c4c',
        '--terminal-ansi-bright-green': '#23d18b',
        '--terminal-ansi-bright-yellow': '#f5f543',
        '--terminal-ansi-bright-blue': '#3b8eea',
        '--terminal-ansi-bright-magenta': '#d670d6',
        '--terminal-ansi-bright-cyan': '#29b8db',
        '--terminal-ansi-bright-white': '#ffffff',
      }),
    )
    expect(theme.black).toBe('#141414')
    expect(theme.red).toBe('#f14c4c')
    expect(theme.green).toBe('#23d18b')
    expect(theme.yellow).toBe('#f5f543')
    expect(theme.blue).toBe('#3b8eea')
    expect(theme.magenta).toBe('#d670d6')
    expect(theme.cyan).toBe('#29b8db')
    expect(theme.white).toBe('#e5e5e5')
    expect(theme.brightBlack).toBe('#767676')
    expect(theme.brightRed).toBe('#f14c4c')
    expect(theme.brightGreen).toBe('#23d18b')
    expect(theme.brightYellow).toBe('#f5f543')
    expect(theme.brightBlue).toBe('#3b8eea')
    expect(theme.brightMagenta).toBe('#d670d6')
    expect(theme.brightCyan).toBe('#29b8db')
    expect(theme.brightWhite).toBe('#ffffff')
  })

  it('ANSI 表缺了也不给字段：接缝名单里的 16 个变量缺一个就落回 xterm 默认', () => {
    const theme = xtermTheme(fakeGet({}))
    expect(theme.black).toBeUndefined()
    expect(theme.red).toBeUndefined()
    expect(theme.cyan).toBeUndefined()
    expect(theme.brightWhite).toBeUndefined()
  })
})
