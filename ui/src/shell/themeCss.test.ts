import { dirname, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { missingOverrides, strayColors, topLevelRules } from './themeCss'

// 主题覆盖完整（票 23 的机器验收：主题切换与覆盖完整为止，观感归人工）：
// 配色字面量只许出现在主题变量块里（:root 浅色基准、[data-theme='dark'] 深色
// 覆盖），别处一律用变量——漏一个角落就有一处不换肤；深色块该把浅色块的变量
// 全覆盖一遍，漏一个就是切了主题还留浅色。
//
// 源文件用 fs 读（vitest 的 ?raw 对 css 给的是空串），读空了检查就白做，先拦。

const shellDir = dirname(fileURLToPath(import.meta.url))
const readSrc = (name: string): string => {
  const text = readFileSync(join(shellDir, '..', name), 'utf8')
  expect(text.length, `${name} 读到的是空的，检查不做数`).toBeGreaterThan(0)
  return text
}

/** 取一条顶层规则的规则体：没有这条规则就红（选择器被改 name/删掉都算漂移）。 */
const ruleBody = (name: string, selector: string): string => {
  const rule = topLevelRules(readSrc(name)).find((candidate) => candidate.selector === selector)
  expect(rule, `${name} 里没有 ${selector} 这条规则`).toBeDefined()
  return rule!.body
}

describe('theme coverage of App.css', () => {
  it('keeps every color literal inside the theme variable blocks', () => {
    expect(strayColors(readSrc('App.css'))).toEqual([])
  })

  it('overrides every light variable in the dark block (and nothing else)', () => {
    expect(missingOverrides(readSrc('App.css'))).toEqual({ onlyInLight: [], onlyInDark: [] })
  })
})

describe('theme coverage of index.css', () => {
  it('has no color literals at all (colors live in App.css variable blocks)', () => {
    expect(strayColors(readSrc('index.css'))).toEqual([])
  })
})

describe('tab selection emphasis (票 ui-polish/01)', () => {
  // 选中态的机器缝照本文件的先例：对 App.css 源文本做纯文本检查。观感本身
  // （强调色压不压得住、字重显不显）归人工，截图随票；这里钉的是两条不变量：
  // 选中 tab 必须带主题强调色与加重的字，未选中 tab 的文字必须比 muted 再暗一档。
  it('marks the current tab with the themed accent line and heavier text', () => {
    const body = ruleBody('App.css', '.tab-current')
    expect(body).toContain('var(--accent)')
    expect(body).toMatch(/font-weight\s*:/)
  })

  it('dims the idle tab text a notch below muted', () => {
    expect(ruleBody('App.css', '.tab')).toContain('color: var(--text-faint)')
  })
})

describe('terminal visual polish (票 ui-polish/04)', () => {
  // 终端美化的机器缝，同一条先例：观感归人工（截图随票），这里钉不变量——
  // 连接三态的色点必须各走各的主题变量（一眼可读靠它），断开遮罩必须用
  // 主题化的半透明色，滚动条轨道必须接主题变量，终端的衬垫与工具栏分割线
  // 是票面点名的两处呼吸感。
  it('连接三态的色点各走各的主题变量（未连灰、连接中黄、已连绿）', () => {
    expect(ruleBody('App.css', '.term-state-closed::before')).toContain('var(--text-faint)')
    expect(ruleBody('App.css', '.term-state-connecting::before')).toContain('var(--warn)')
    expect(ruleBody('App.css', '.term-state-open::before')).toContain('var(--ok)')
  })

  it('断开遮罩用主题化的半透明色铺底', () => {
    expect(ruleBody('App.css', '.terminal-offline')).toContain('var(--terminal-offline)')
  })

  it('xterm 的滚动条轨道接主题变量（xterm 6 自绘滚动条的轨道底色）', () => {
    expect(
      ruleBody('App.css', '.terminal .xterm .xterm-scrollable-element > .scrollbar.visible'),
    ).toContain('var(--terminal-scroll-track)')
  })

  it('xterm 容器有 8–12px 的衬垫（票面给 10px）', () => {
    expect(ruleBody('App.css', '.terminal')).toMatch(/padding\s*:\s*10px\b/)
  })

  it('工具栏与终端区之间有细分割线', () => {
    expect(ruleBody('App.css', '.term-bar')).toContain('border-bottom: 1px solid var(--border)')
  })

  it('xterm 自带的黑底（.xterm-viewport）盖成主题的终端底色', () => {
    expect(ruleBody('App.css', '.terminal .xterm .xterm-viewport')).toContain(
      'background-color: var(--terminal-bg)',
    )
  })
})

describe('置灰观感底子（票 ui-availability/01）', () => {
  // 置灰观感全工程统一的机器缝，同一条先例：观感深浅归人工，这里钉不变量——
  // 置灰的色走主题变量 --disabled（浅深两套各一档，覆盖完整性由上面的通用
  // 检查兜住），统一的 disabled 观感底子用原生 :disabled 语义把按钮与输入
  // 一并罩住；既有的局部 disabled 规则不再各写各的色。
  it('统一 disabled 底子罩住按钮与输入类控件，色走主题变量', () => {
    const body = ruleBody('App.css', ':is(button, input, select, textarea):disabled')
    expect(body).toContain('color: var(--disabled)')
    expect(body).toMatch(/cursor\s*:\s*not-allowed/)
  })

  it('既有局部 disabled 规则不再各写各的色（统一走 --disabled）', () => {
    expect(ruleBody('App.css', '.send-button:disabled')).toContain('color: var(--disabled)')
    expect(ruleBody('App.css', '.file-dialog-row button:disabled')).toContain(
      'color: var(--disabled)',
    )
  })
})

describe('等宽栈一致性（票 ui-polish/04：探针、xterm 构造、.terminal 三处对齐）', () => {
  // 等宽栈有两份字面量：TerminalPage 的 FONT_FAMILY（格子探针与 xterm 构造
  // 用它）与 App.css 的 .terminal font-family（终端区的继承底）。两处差一个
  // 字，探针量出的格子就不再是 xterm 画出来的格子，行列换算跟着歪。照本文件
  // 的源文本检查缝钉住：两份栈剥掉引号、逐族一致。观感本身归人工。
  const families = (stack: string): string[] =>
    stack
      .replace(/['"]/g, '')
      .split(',')
      .map((family) => family.trim())

  it('TerminalPage 的 FONT_FAMILY 与 App.css 的 .terminal font-family 一字不差', () => {
    const declared = readSrc('shell/TerminalPage.tsx').match(/^const FONT_FAMILY = '(.+)'$/m)?.[1]
    expect(declared, 'TerminalPage.tsx 里找不到 FONT_FAMILY 字面量').toBeDefined()
    const css = ruleBody('App.css', '.terminal').match(/font-family\s*:\s*([^;]+);/)?.[1]
    expect(css, 'App.css 的 .terminal 里找不到 font-family').toBeDefined()
    expect(families(css!)).toEqual(families(declared!))
  })

  it('期望值独立字面量防恒真：栈就是票面那六族（不含旧栈的 Courier New）', () => {
    const declared = readSrc('shell/TerminalPage.tsx').match(/^const FONT_FAMILY = '(.+)'$/m)?.[1]
    expect(families(declared!)).toEqual([
      'ui-monospace',
      'Cascadia Mono',
      'JetBrains Mono',
      'Consolas',
      'Noto Sans Mono CJK SC',
      'monospace',
    ])
    expect(families(declared!)).not.toContain('Courier New')
  })
})
