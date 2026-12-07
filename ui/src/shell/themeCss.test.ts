import { dirname, join } from 'node:path'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { missingOverrides, strayColors } from './themeCss'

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
