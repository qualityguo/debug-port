// 主题（票 23）：核心进程经 theme 方法给的偏好（system/light/dark）加上系统
// 深浅色，折算成界面生效的那一套。解析规则钉在这里；往文档上落的那半边
// （data-theme 属性）也在——CSS 只对 dark 覆盖，浅色是基准。

import type { Theme } from '../generated/Theme'

/** 外壳拿到的主题偏好：theme 方法的回答，拿到之前按 system 对待。 */
export type ThemePreference = Theme

/** 界面生效的主题：CSS 变量的那两套。 */
export type EffectiveTheme = 'light' | 'dark'

/** 强制（light/dark）说了算；system 才看系统深浅色。 */
export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean,
): EffectiveTheme {
  if (preference === 'dark') {
    return 'dark'
  }
  if (preference === 'light') {
    return 'light'
  }
  return systemPrefersDark ? 'dark' : 'light'
}

/** 把生效主题落到根元素的 data-theme 属性上；顺手把浏览器壳的着色
    （meta theme-color）换成当前底色——色值现读主题块的 --bg，字面量的
    单一来源仍是 App.css 的两个变量块（浅色那档由 index.html 兜底）。 */
export function applyTheme(theme: EffectiveTheme, root: HTMLElement = document.documentElement): void {
  root.dataset.theme = theme
  // 测试环境可能没有 document（纯 node 跑），守一道。
  if (typeof document === 'undefined') {
    return
  }
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (meta !== null) {
    meta.content = getComputedStyle(root).getPropertyValue('--bg').trim()
  }
}
