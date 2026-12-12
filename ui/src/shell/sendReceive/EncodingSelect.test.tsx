// 编码下拉（review 修复）：rx/tx 两份同构下拉收拢到一处，`hex: boolean` ↔
// `'ascii' | 'hex'` 的双向折算收敛在 EncodingSelect.tsx 一处。vitest 环境是
// node（vite.config.ts），用 react-dom/server 的 renderToString 看渲染输出；
// 交互（选值落 update_options）归 e2e sr.spec。
import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { encodingFromValue, encodingToValue } from './logic'
import { EncodingSelect } from './EncodingSelect'

const html = (hex: boolean): string =>
  renderToString(
    createElement(EncodingSelect, {
      className: 'rx-encoding',
      hex,
      onEncoding: () => {},
    }),
  )

describe('EncodingSelect（review 修复：编码下拉去重 + 折算收敛一处）', () => {
  it('渲染 ASCII/HEX 两个选项，className（e2e 的缝）原样透传', () => {
    const out = html(false)
    expect(out).toContain('class="rx-encoding"')
    const options = [...out.matchAll(/<option[^>]*>([^<]*)<\/option>/g)].map((m) => m[1])
    expect(options).toEqual(['ASCII', 'HEX'])
  })

  it('折算：布尔 ↔ value 双向（false=ASCII、true=HEX），受控 value 跟着 hex 走', () => {
    expect(encodingToValue(false)).toBe('ascii')
    expect(encodingToValue(true)).toBe('hex')
    expect(encodingFromValue('ascii')).toBe(false)
    expect(encodingFromValue('hex')).toBe(true)
    // 受控值落 HTML 的 selected。
    expect(/<option value="ascii" selected/.test(html(false))).toBe(true)
    expect(/<option value="hex" selected/.test(html(true))).toBe(true)
    // 不认识的 value 落 ASCII（宽容缺省）。
    expect(encodingFromValue('utf8')).toBe(false)
  })
})
