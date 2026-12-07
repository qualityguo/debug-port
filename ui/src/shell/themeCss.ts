// 主题覆盖完整性的查法（票 23）：对 CSS 文本做纯文本检查。
//
// 「没有漏掉不换肤的角落」机器验就是这两条：
// 1. 配色字面量（#hex、rgb()/rgba()/hsla()）只许出现在主题变量块里；
// 2. 深色块把浅色块的变量全覆盖一遍（两边变量名单一致）。
//
// 检查对象是构建前的源文件（`?raw` 导入），不是产物——产物该背压缩与拼接的锅，
// 源文件才是人写错的地方。

export interface StrayColor {
  /** 字面量所在的规则选择器。 */
  selector: string
  /** 漏在变量块外面的配色字面量。 */
  literal: string
}

/** 主题变量块的两种合法选择器：浅色基准与深色覆盖。 */
const THEME_SELECTORS = [':root', "[data-theme='dark']"]

const COLOR_LITERAL = /(#[0-9a-fA-F]{3,8}\b)|(rgba?\([^()]*\))|(hsla?\([^()]*\))/g

/** 去掉块注释，免得注释里的样例被当成正文。 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, '')
}

/** 顶层规则一条条过：返回 [选择器, 规则体] 的清单（这份 CSS 没有嵌套规则）。 */
export function topLevelRules(css: string): Array<{ selector: string; body: string }> {
  const text = stripComments(css)
  const rules: Array<{ selector: string; body: string }> = []
  let depth = 0
  let ruleStart = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '{') {
      depth++
    } else if (text[i] === '}') {
      depth--
      if (depth === 0) {
        const open = text.indexOf('{', ruleStart)
        rules.push({
          selector: text.slice(ruleStart, open).trim(),
          body: text.slice(open + 1, i),
        })
        ruleStart = i + 1
      }
    }
  }
  return rules
}

export function strayColors(css: string): StrayColor[] {
  const strays: StrayColor[] = []
  for (const { selector, body } of topLevelRules(css)) {
    if (THEME_SELECTORS.includes(selector)) {
      continue
    }
    for (const match of body.matchAll(COLOR_LITERAL)) {
      strays.push({ selector, literal: match[0] })
    }
  }
  return strays
}

export function missingOverrides(css: string): { onlyInLight: string[]; onlyInDark: string[] } {
  const names = (body: string) =>
    new Set([...body.matchAll(/--[\w-]+(?=\s*:)/g)].map((match) => match[0]))
  let light = new Set<string>()
  let dark = new Set<string>()
  for (const { selector, body } of topLevelRules(css)) {
    if (selector === ':root') {
      light = names(body)
    }
    if (selector === "[data-theme='dark']") {
      dark = names(body)
    }
  }
  return {
    onlyInLight: [...light].filter((name) => !dark.has(name)),
    onlyInDark: [...dark].filter((name) => !light.has(name)),
  }
}
