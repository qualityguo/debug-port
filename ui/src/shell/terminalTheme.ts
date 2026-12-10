// xterm 的主题从界面主题变量折算（票 ui-polish/04）：Terminal 构造要的 theme
// 是一个 JS 对象，接不了 CSS 的 var()——这里把变量现值读进来折成对象。变量
// 在 App.css 的两套主题块里各配一档（themeCss 的机器验管覆盖），取值走
// getComputedStyle（aiEchoSgr 的既有手法），中途切主题由 TerminalPage 监听
// data-theme 重灌一次。
//
// 映射本身抽成纯函数（xtermTheme）：变量名对字段的接缝有 vitest 钉着，
// 接错变量截图之前先红。

import type { ITheme } from '@xterm/xterm'

/** 变量名 → 色值 的读法；纯函数不碰 DOM，读法由调用方给。 */
export type ThemeVarReader = (name: string) => string

/** ANSI 16 色：xterm 字段名与主题变量的接缝名单（ui-polish2/05）。 */
const ANSI_FIELDS: Array<[field: string, variable: string]> = [
  ['black', '--terminal-ansi-black'],
  ['red', '--terminal-ansi-red'],
  ['green', '--terminal-ansi-green'],
  ['yellow', '--terminal-ansi-yellow'],
  ['blue', '--terminal-ansi-blue'],
  ['magenta', '--terminal-ansi-magenta'],
  ['cyan', '--terminal-ansi-cyan'],
  ['white', '--terminal-ansi-white'],
  ['brightBlack', '--terminal-ansi-bright-black'],
  ['brightRed', '--terminal-ansi-bright-red'],
  ['brightGreen', '--terminal-ansi-bright-green'],
  ['brightYellow', '--terminal-ansi-bright-yellow'],
  ['brightBlue', '--terminal-ansi-bright-blue'],
  ['brightMagenta', '--terminal-ansi-bright-magenta'],
  ['brightCyan', '--terminal-ansi-bright-cyan'],
  ['brightWhite', '--terminal-ansi-bright-white'],
]

/** 把读到的变量值折成 Terminal 的 theme：缺的变量不给字段，落回 xterm 默认。 */
export function xtermTheme(read: ThemeVarReader): ITheme {
  const theme: ITheme = {}
  // 这里只接字符串型的字段（ITheme 的索引签名里还容着 string[] 的 ANSI 表，
  // 直接 keyof 赋值过不了 tsc）；字段名单在下面一条条点名。
  const colors = theme as Record<string, string | undefined>
  const put = (field: string, name: string) => {
    const value = read(name).trim()
    if (value !== '') {
      colors[field] = value
    }
  }
  put('foreground', '--terminal-fg')
  put('background', '--terminal-bg')
  put('cursor', '--terminal-cursor')
  // 块状光标底下那格字用背景色画，光标盖上去字还在（反显的观感）。
  put('cursorAccent', '--terminal-bg')
  put('selectionBackground', '--terminal-selection')
  put('scrollbarSliderBackground', '--terminal-scroll-thumb')
  put('scrollbarSliderHoverBackground', '--terminal-scroll-thumb-hover')
  put('scrollbarSliderActiveBackground', '--terminal-scroll-thumb-hover')
  // 给了 overviewRuler.width（滚动条的粗细）之后，xterm 会给标尺区画一圈
  // 边框，默认取前景色——没用装饰器时它就是滚动条旁一条多余的亮线；
  // 接轨道色让它隐进滚动条区。
  put('overviewRulerBorder', '--terminal-scroll-track')
  // ANSI 16 色（ui-polish2/05）：终端彩色输出（16 色 SGR 与 256 色表的前 16 项）
  // 走主题，不再落 xterm 默认调色板。
  for (const [field, variable] of ANSI_FIELDS) {
    put(field, variable)
  }
  return theme
}

/** 界面当下的主题折成 Terminal 的 theme（构造与重灌都用这一份读法）。 */
export function terminalTheme(): ITheme {
  const style = getComputedStyle(document.documentElement)
  return xtermTheme((name) => style.getPropertyValue(name))
}
