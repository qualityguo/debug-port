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
  const ruleBody = (name: string, selector: string): string => {
    const rule = topLevelRules(readSrc(name)).find((candidate) => candidate.selector === selector)
    expect(rule, `${name} 里没有 ${selector} 这条规则`).toBeDefined()
    return rule!.body
  }

  it('marks the current tab with the themed accent line and heavier text', () => {
    const body = ruleBody('App.css', '.tab-current')
    expect(body).toContain('var(--accent)')
    expect(body).toMatch(/font-weight\s*:/)
  })

  it('dims the idle tab text a notch below muted', () => {
    expect(ruleBody('App.css', '.tab')).toContain('color: var(--text-faint)')
  })
})
