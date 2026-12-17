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

describe('tab selection emphasis (票 ui-polish/01，字色与强调线锚点经 ui-restyle-b/01 改判)', () => {
  // 选中态的机器缝照本文件的先例：对 App.css 源文本做纯文本检查。观感本身
  // （强调色压不压得住、字重显不显）归人工，截图随票；这里钉的是两条不变量：
  // 选中 tab 必须带主题强调线色与加重的字，未选中 tab 的文字必须落在可读的
  // muted 档（原「比 muted 再暗一档」实测 --text-faint 在页底上只有 1.96:1，
  // 读不出来，2026-12 改判，见 docs/界面改版方案-B.md §2.2/§5.1）。
  it('marks the current tab with the themed accent line and heavier text', () => {
    const body = ruleBody('App.css', '.tab-current')
    // 强调线走 accent-line：accent 在深色页签栏上只有 2.46:1，不达 3:1
    // （填充仍走 --accent，只有「线」换支线，见 §2.7/§5.2）。
    expect(body).toContain('var(--accent-line)')
    expect(body).toMatch(/font-weight\s*:/)
  })

  it('keeps idle tab text readable at muted (faint 实测 1.96:1 不达标，2026-12 改判)', () => {
    expect(ruleBody('App.css', '.tab')).toContain('color: var(--text-muted)')
  })
})

describe('terminal visual polish (票 ui-polish/04)', () => {
  // 终端美化的机器缝，同一条先例：观感归人工（截图随票），这里钉不变量——
  // 连接三态的色点必须各走各的主题变量（一眼可读靠它），断开遮罩必须用
  // 主题化的半透明色，滚动条轨道必须接主题变量，终端的衬垫与工具栏分割线
  // 是票面点名的两处呼吸感。
  it('连接三态的色点各走各的主题变量（未连灰、连接中黄、已连绿）', () => {
    expect(ruleBody('App.css', '.state-pill-closed::before')).toContain('var(--text-faint)')
    expect(ruleBody('App.css', '.state-pill-connecting::before')).toContain('var(--warn)')
    expect(ruleBody('App.css', '.state-pill-open::before')).toContain('var(--ok)')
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

  it('工具栏与终端区之间有细分割线（票 ui-polish3/01：意图行兼工具条，term-bar 已撤）', () => {
    expect(ruleBody('App.css', '.ai-intent')).toContain('border-bottom: 1px solid var(--border)')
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
  // 一并罩住；既有的局部 disabled 规则不再各写各的色。polish2 把发送按钮
  // 归队 .btn-secondary 后，按钮三款的屏蔽态色也收敛到同一变量。
  it('统一 disabled 底子罩住按钮与输入类控件，色走主题变量', () => {
    const body = ruleBody('App.css', ':is(button, input, select, textarea):disabled')
    expect(body).toContain('color: var(--disabled)')
    expect(body).toMatch(/cursor\s*:\s*not-allowed/)
  })

  it('既有局部 disabled 规则不再各写各的色（统一走 --disabled）', () => {
    expect(ruleBody('App.css', '.btn-secondary:disabled')).toContain('color: var(--disabled)')
    expect(ruleBody('App.css', '.file-dialog-row button:disabled')).toContain(
      'color: var(--disabled)',
    )
  })
})

describe('等宽栈单一来源（ui-polish2/01：--font-mono 变量，四处引用一份定义）', () => {
  // 单一来源是 App.css 主题块的 --font-mono：终端区、收发页两处文本域、文件
  // 对话框路径引它，TerminalPage 的格子探针与 xterm 构造经 getComputedStyle
  // 读它。栈差一个字，探针量出的格子就不再是 xterm 画出来的格子，行列换算
  // 跟着歪。照本文件的源文本检查缝钉住：变量值就是票面那六族、深浅同值、
  // 引用处不许再写字面量栈。观感本身归人工。
  const families = (stack: string): string[] =>
    stack
      .replace(/['"]/g, '')
      .split(',')
      .map((family) => family.trim())

  const varValue = (body: string): string =>
    body.match(/--font-mono\s*:\s*([^;]+);/)?.[1] ?? ''

  it(':root 与深色块的 --font-mono 同值，且就是票面那六族（不含旧栈的 Courier New）', () => {
    const light = varValue(ruleBody('App.css', ':root'))
    const dark = varValue(ruleBody('App.css', "[data-theme='dark']"))
    expect(families(light)).toEqual([
      'ui-monospace',
      'Cascadia Mono',
      'JetBrains Mono',
      'Consolas',
      'Noto Sans Mono CJK SC',
      'monospace',
    ])
    expect(families(dark)).toEqual(families(light))
    expect(light).not.toContain('Courier New')
  })

  it('四处引用都走变量：.terminal、.receive-text、.send-text、.file-dialog-path', () => {
    for (const selector of ['.terminal', '.receive-text', '.send-text', '.file-dialog-path']) {
      expect(ruleBody('App.css', selector)).toContain('var(--font-mono)')
    }
    expect(readSrc('shell/TerminalPage.tsx')).toContain("getPropertyValue('--font-mono')")
    // 旧的两份字面量栈不许回来。
    expect(readSrc('App.css')).not.toContain('Courier New')
  })
})

describe('收发页连接栏（票 sr-side-groups/02）', () => {
  // 机器缝同一条先例：行式、随表单、锁高这三条是布局不变量，
  // 用 CSS 文本钉住；观感本身归人工核对。
  it('状态药丸与「打开/修改（先断开）」随表单进流（终端页同位置，2026-12 直接指示撤钉底）', () => {
    const body = ruleBody('App.css', '.sr-conn-footer')
    // 不再用 margin-top:auto 的弹性空行钉组底——footer 跟着表单/摘要走；
    expect(body).not.toMatch(/margin-top\s*:\s*auto/)
    // 药丸不再居中（终端页 .term-state 同款左对齐），居中规则已删。
    expect(readSrc('App.css')).not.toContain('.sr-conn-footer .conn-state')
  })

  it('连接组锁高随左栏退役（票 config-popup/02）：面板高度随内容，min-height 锁与 --sr-conn-min-h 变量都删', () => {
    // 锁的目的是「左栏里切类型、连接断开时下方两组不跳」；承载进了面板，
    // 面板高度随内容自由变化（票面原文），锁随之退役。
    expect(ruleBody('App.css', '.sr-conn')).not.toMatch(/min-height/)
    expect(readSrc('App.css')).not.toContain('--sr-conn-min-h')
  })

  it('参数表单行式（标签在左 3.2em、控件占满余宽，终端页 term-row 同构）', () => {
    // 收发页的行直接复用 .term-row（评审修复删了 .sr-row），这条不变量两页共守。
    expect(ruleBody('App.css', '.conn-form')).toMatch(/flex-direction\s*:\s*column/)
    expect(ruleBody('App.css', '.term-row > span')).toMatch(/width\s*:\s*3\.2em/)
    expect(readSrc('App.css')).toMatch(/\.term-row > select,\s*\.term-row > input\s*\{[^}]*flex\s*:\s*1/)
  })
})

describe('左栏退役与面板段（票 config-popup/02）', () => {
  // 机器缝同一条先例：CSS 文本钉不变量。左栏 aside 整体退役（两页正文占满
  // 整行），设置组暂以面板段落承载（过渡态）——组间一条细线的语言跟着搬进
  // 面板，空槽不占位。
  it('侧栏外框规则随左栏退役：.sr-side 与 .term-side 都不在 App.css 里', () => {
    expect(readSrc('App.css')).not.toContain('.sr-side')
    expect(readSrc('App.css')).not.toContain('.term-side')
  })

  it('面板段落：接收/发送设置槽带组间细线，空槽不占位（:empty 藏起）', () => {
    const slot = ruleBody('App.css', '.config-panel > .config-opt-slot')
    expect(slot).toMatch(/border-top\s*:\s*1px solid var\(--border\)/)
    // 终端页没有接收/发送设置槽；槽空着（还没被 portal）时不能留空壳。
    expect(readSrc('App.css')).toMatch(
      /\.config-panel > \.config-conn:empty,\s*\.config-panel > \.config-opt-slot:empty\s*\{[^}]*display\s*:\s*none/,
    )
  })

  it('发送设置槽随票 05 撤出：面板不再有 data-panel-slot="send" 的样式钩子', () => {
    expect(readSrc('App.css')).not.toContain('data-panel-slot="send"')
  })
})

describe('发送卡头图标（票 config-popup/05）', () => {
  // 机器缝同一条先例：CSS 文本钉不变量（24px 方形、悬停底、常亮 = 强调色浅底、
  // 颜色一律主题变量），观感（深浅主题的对比度、折行表现）归人工核对。
  it('图标按钮统一 24px 方形，悬停底走 --hover', () => {
    const body = ruleBody('App.css', '.icon-btn')
    expect(body).toMatch(/width\s*:\s*24px/)
    expect(body).toMatch(/height\s*:\s*24px/)
    expect(ruleBody('App.css', '.icon-btn:hover:not(:disabled)')).toContain('var(--hover)')
  })

  it('选中常亮 = 强调色浅底（--accent-weak）+ 强调色图形（--accent）；浅深两块都有 --accent-weak', () => {
    const lit = ruleBody('App.css', '.icon-btn.lit')
    expect(lit).toContain('var(--accent-weak)')
    expect(lit).toContain('var(--accent)')
    expect(ruleBody('App.css', ':root')).toMatch(/--accent-weak\s*:/)
    expect(ruleBody('App.css', "[data-theme='dark']")).toMatch(/--accent-weak\s*:/)
  })

  it('置灰图标不吃悬停底（disabled 先于 hover 的可用性矩阵观感）', () => {
    expect(ruleBody('App.css', '.icon-btn:disabled')).toContain('cursor: not-allowed')
  })

  it('定时发送弹层是浮层两级表面：菜单底 --bg-menu、描边 --border、投影 --shadow、menu-in 微过渡', () => {
    const body = ruleBody('App.css', '.autosend-pop')
    expect(body).toContain('var(--bg-menu)')
    expect(body).toContain('1px solid var(--border)')
    expect(body).toContain('var(--shadow)')
    expect(body).toMatch(/animation\s*:\s*menu-in/)
  })

  it('文件名小片超长截断（max-width + 省略号）；「×」清除钮是文字档', () => {
    const name = ruleBody('App.css', '.file-chip-name')
    expect(name).toMatch(/max-width\s*:/)
    expect(name).toMatch(/text-overflow\s*:\s*ellipsis/)
    expect(ruleBody('App.css', '.file-chip-clear')).toContain('var(--text-muted)')
  })

  it('图标组整组靠右由 margin-left:auto 承担；客户端栏/远程主机栏在场时 auto 让给栏（栏在前，兄弟选择器摘掉图标组的 auto）', () => {
    expect(ruleBody('App.css', '.send-head-icons')).toMatch(/margin-left\s*:\s*auto/)
    expect(readSrc('App.css')).toMatch(
      /\.send-area \.client-bar ~ \.send-head-icons,\s*\.send-area \.sr-target ~ \.send-head-icons\s*\{[^}]*margin-left\s*:\s*0/,
    )
  })
})
