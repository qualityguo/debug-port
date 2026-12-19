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
    // 当前页的连接药丸（2026-12-19 用户口径：常驻左簇第二位，先是内核、再是
    // 页面对应的连接）皮走同一份三态；长目标串截断、悬停全文。
    expect(ruleBody('App.css', '.page-status')).toMatch(/flex\s*:\s*none/)
    expect(ruleBody('App.css', '.page-status')).toMatch(/text-overflow\s*:\s*ellipsis/)
    // 临时提示钉正中固定槽位（绝对定位，来去不挤动左右簇）。
    expect(ruleBody('App.css', '.notice')).toMatch(/position\s*:\s*absolute/)
    expect(ruleBody('App.css', '.notice')).toMatch(/left\s*:\s*50%/)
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
    // 默认态的空提示（2026-12-19 用户口径）：无意图也画「🤖 正在做：」，格式
    // 与有意图时同一份——空档只收掉指针，不改字号字色。
    expect(ruleBody('App.css', '.ai-intent-line')).toMatch(/color\s*:\s*var\(--ai-echo\)/)
    expect(ruleBody('App.css', '.ai-intent-line-empty')).toMatch(/cursor\s*:\s*default/)
    // 两页根内衬同一份（2026-12-19 用户口径：两页意图行对齐，切页签不跳位
    // ——原 .term-page 顶衬 8px vs .send-receive 10px，行位置差 2px）。
    expect(ruleBody('App.css', '.term-page')).toMatch(/padding\s*:\s*10px 12px 12px/)
    expect(ruleBody('App.css', '.send-receive')).toMatch(/padding\s*:\s*10px 12px 12px/)
  })

  it('终端页「保存」面板（2026-12-19 用户口径，记录勾选框退役）：图标钉行右端、面板挂意图行正下方右对齐，皮肤照连接弹层那套；两段并列行（用户反馈收窄）', () => {
    // 图标吃行内余宽钉最右（原「记录」的位置）；按钮本体走 .icon-btn 家族
    // （合同在上面卡头那段钉过），这里钉它在意图行里的位置约定。
    expect(ruleBody('App.css', '.term-download')).toMatch(/margin-left\s*:\s*auto/)
    // 面板：意图行正下方（top:100%+2px）、右缘对齐图标、盖在终端上（z-index）、
    // 菜单底+描边+8px 圆角+阴影+menu-in——与 conn-pop 同一份弹层语言；
    // 宽 18rem（用户反馈 24rem 太长）。
    const pop = ruleBody('App.css', '.record-pop')
    expect(pop).toMatch(/position\s*:\s*absolute/)
    expect(pop).toMatch(/top\s*:\s*calc\(100% \+ 2px\)/)
    expect(pop).toMatch(/right\s*:\s*0\.2rem/)
    expect(pop).toMatch(/width\s*:\s*18rem/)
    expect(pop).toContain('background: var(--bg-menu)')
    expect(pop).toContain('border: 1px solid var(--border)')
    expect(pop).toMatch(/border-radius\s*:\s*8px/)
    expect(pop).toContain('box-shadow: var(--shadow)')
    expect(pop).toMatch(/animation\s*:\s*menu-in/)
    // 「保存当前数据」一段：说明文字与「开始保存」并列一行（文字吃余宽）。
    expect(ruleBody('App.css', '.record-now-row')).toMatch(/display\s*:\s*flex/)
    expect(ruleBody('App.css', '.record-pop-note')).toMatch(/flex\s*:\s*1/)
    // 行式表单：标签固定宽、控件吃余宽（两条行对齐）。
    expect(ruleBody('App.css', '.record-live-row > span')).toMatch(/width\s*:\s*4\.5em/)
    expect(ruleBody('App.css', '.record-live-row input,\n.record-live-row select')).toMatch(
      /flex\s*:\s*1/,
    )
  })

  it('xterm 自带的黑底（.xterm-viewport）盖成主题的终端底色', () => {
    expect(ruleBody('App.css', '.terminal .xterm .xterm-viewport')).toContain(
      'background-color: var(--terminal-bg)',
    )
  })
})

describe('收发分区显示（票 config-popup/04：两栏的层次机器缝——观感归人工）', () => {
  // 分栏的机器缝照本文件先例：钉不变量。小标题要落 muted（层次靠字色轻一档）、
  // 分隔线是主题变量的虚线（票面人工观察项「虚线分隔的层次」的深浅两主题
  // 前提）、计数数字 tabular-nums（发送卡头字节计数的同款防抖宽）。
  it('两栏小标题落 muted、分隔线走主题变量的虚线', () => {
    const body = ruleBody('App.css', '.log-pane-head')
    expect(body).toContain('color: var(--text-muted)')
    expect(body).toMatch(/dashed/)
    expect(body).toContain('var(--border)')
  })

  it('两栏容器是并排 flex；计数数字 tabular-nums（状态栏计数同款防抖宽）', () => {
    expect(ruleBody('App.css', '.log-split')).toContain('display: flex')
    expect(ruleBody('App.css', '.log-pane-head .pane-count')).toContain('tabular-nums')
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

describe('收发页连接栏（票 sr-side-groups/02，票 panel-create-draft/02 改弹层形态）', () => {
  // 机器缝同一条先例：行式、随表单、锁高这三条是布局不变量，
  // 用 CSS 文本钉住；观感本身归人工核对。
  it('弹层脚部的按钮行右对齐（票 02）：footer 不再钉底（margin-top:auto 的禁令照旧），按钮 26px、并列不通栏', () => {
    const body = ruleBody('App.css', '.conn-pop-foot')
    // 不用 margin-top:auto 的弹性空行钉组底——footer 跟着表单走；
    expect(body).not.toMatch(/margin-top\s*:\s*auto/)
    expect(body).toMatch(/justify-content\s*:\s*flex-end/)
    // 药丸住弹层头部（票 02），footer 不再有药丸的样式钩子。
    expect(readSrc('App.css')).not.toContain('.sr-conn-footer .conn-state')
    expect(readSrc('App.css')).not.toContain('.sr-conn-footer .conn-toggle')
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

describe('页签栏与弹层宿主（票 panel-create-draft/02：菜单栏退役，页签栏一排管连接）', () => {
  // 机器缝同一条先例：CSS 文本钉不变量；观感（状态点的可辨度、「⋯」的淡法、
  // 弹层的阴影）归人工，截图随票。
  it('菜单栏的语言随菜单栏退役：.menubar* / .config-anchor / .entry-dot* 不在 App.css 里', () => {
    const css = readSrc('App.css')
    for (const name of ['.menubar', '.menubar-entry', '.config-anchor', '.entry-dot']) {
      expect(css, name).not.toContain(name)
    }
  })

  it('连接点（状态点兼入口，2026-12-19 用户口径「⋯」退役）：悬停/展开给圆底示可点；三态色仍走 .tab-dot 家族', () => {
    expect(ruleBody('App.css', '.tab-conn')).toContain('cursor: pointer')
    expect(ruleBody('App.css', '.tab-conn:hover,\n.tab-conn[aria-expanded=\'true\']')).toContain(
      'var(--hover)',
    )
    // 「⋯」的字色档（faint/muted 两级淡法）跟着图形一起退役：点靠状态色说话。
    expect(readSrc('App.css')).not.toContain('.tab-more')
    expect(ruleBody('App.css', '.tab-dot')).toContain('var(--text-faint)')
    expect(ruleBody('App.css', '.tab-dot-connecting')).toContain('var(--warn)')
    expect(ruleBody('App.css', '.tab-dot-open')).toContain('var(--ok)')
  })

  it('「+」跟在页签后面走（2026-12-19 用户口径）：页签组按内容走、挤了各自收缩，加号不被挤走、页签栏不滚动', () => {
    expect(ruleBody('App.css', '.tab-tabs')).toMatch(/min-width\s*:\s*0/)
    expect(ruleBody('App.css', '.tab-tabs')).toMatch(/flex\s*:\s*0 1 auto/)
    expect(ruleBody('App.css', '.tab')).toMatch(/min-width\s*:\s*0/)
    expect(ruleBody('App.css', '.tab-title')).toMatch(/min-width\s*:\s*0/)
    // 加号壳 flex:none——跟在页签组后不被挤走；相对定位——种类菜单的 CSS 锚
    // （菜单在壳里，锚在加号正下方，plus-direct-create/01 移植旧版）。
    expect(ruleBody('App.css', '.tab-add-wrap')).toMatch(/flex\s*:\s*none/)
    expect(ruleBody('App.css', '.tab-add-wrap')).toMatch(/position\s*:\s*relative/)
  })

  it('「+」种类菜单回归旧版样式：壳通高（照 .tab 那套 2px 底边压到栏底）、菜单锚加号正下方、钳视口、menu-in 微过渡；面板块（.config-panel 组）随草稿退役不在场', () => {
    const add = ruleBody('App.css', '.tab-add')
    // 通高几何归外壳（照 .tab 那套），按钮 height:100% 撑满外壳内容区。
    expect(add).toMatch(/height\s*:\s*100%/)
    expect(add).toMatch(/border-radius\s*:\s*0/)
    const wrap = ruleBody('App.css', '.tab-add-wrap')
    expect(wrap).toMatch(/margin-bottom\s*:\s*-2px/)
    expect(wrap).toMatch(/border-bottom\s*:\s*2px solid transparent/)
    const menu = ruleBody('App.css', '.tab-menu')
    // 锚在加号正下方（top:100%）；左缘对齐加号（left:0——加号跟在页签后面，
    // 大多在视口左半边，往右展开不出窗）；宽度照内容走（壳只有加号那么宽，
    // 绝对定位会被收缩到把菜单项的文字竖排）；视口钳制竖向兜底。
    expect(menu).toMatch(/position\s*:\s*absolute/)
    expect(menu).toMatch(/top\s*:\s*100%/)
    expect(menu).toMatch(/left\s*:\s*0/)
    expect(menu).toMatch(/max-height\s*:\s*calc\(100vh - 100% - 0\.5rem\)/)
    expect(menu).toMatch(/width\s*:\s*max-content/)
    expect(menu).toMatch(/min-width\s*:\s*96px/)
    // 加号被推到视口右缘时翻成往左展开（右缘对齐加号），不出窗。
    const flip = ruleBody('App.css', '.tab-add-wrap[data-menu-flip] .tab-menu')
    expect(flip).toMatch(/left\s*:\s*auto/)
    expect(flip).toMatch(/right\s*:\s*0/)
    // 浮层表面与弹出微过渡照旧版（菜单底、描边、投影、menu-in）。
    expect(menu).toContain('var(--bg-menu)')
    expect(menu).toContain('1px solid var(--border)')
    expect(menu).toContain('var(--shadow)')
    expect(menu).toMatch(/animation\s*:\s*menu-in/)
    expect(menu).toMatch(/z-index\s*:/)
  })

  it('页签「⋯」的弹层与「+」菜单同一张浮层皮：表面走菜单底/描边/投影 + menu-in，钳在视口内', () => {
    const pop = ruleBody('App.css', '.conn-pop')
    expect(pop).toContain('position: absolute')
    expect(pop).toContain('var(--bg-menu)')
    expect(pop).toContain('1px solid var(--border)')
    expect(pop).toContain('var(--shadow)')
    expect(pop).toMatch(/animation\s*:\s*menu-in/)
    expect(pop).toMatch(/z-index\s*:/)
    // max-height 扣的是页签栏 + 间隙 + 状态栏的净空——抽成 --pop-clearance
    // 变量（79px；深浅两块同值由上面的覆盖检查兜住）。
    expect(pop).toMatch(/max-height\s*:\s*calc\(100vh - var\(--pop-clearance\)\)/)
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

  it('草稿随建页直建退役：面板与草稿的样式钩子整组不在场（.config-panel/.config-create/.create-grid/.panel-sep/.config-draft/.panel-title），「+」的种类菜单项归三菜单共用的分组选择器', () => {
    // 面板承载（config-popup/02 的过渡态）与草稿流（panel-create-draft/01）
    // 随 plus-direct-create/01 的「+」直建一起退役；两设置槽的钩子此前已随
    // 各自的卡头归宿退场，这里连根一并钉死。
    const css = readSrc('App.css')
    for (const name of ['.config-panel', '.config-create', '.create-grid', '.panel-sep', '.config-draft', '.panel-title']) {
      expect(css, name).not.toContain(name)
    }
    // 菜单项样式归终端菜单/右键菜单同一条分组选择器（ui-restyle-b §4.12 的
    // 合并原样恢复三处）。
    expect(css).toMatch(/\.tab-menu button,\s*\n\.term-menu > button,\s*\n\.context-menu button\s*\{/)
  })
})

describe('发送卡头图标（票 config-popup/05）', () => {
  // 机器缝同一条先例：CSS 文本钉布局不变量（弹层表面、小片截断、整组靠右），
  // 图标钮本体与常亮档共用票 config-popup/03 落的 .icon-btn/.icon-btn-lit
  // （上面票 03 的 describe 钉过了），观感归人工核对。
  it('定时发送弹层是浮层两级表面：菜单底 --bg-menu、描边 --border、投影 --shadow、menu-in 微过渡', () => {
    const body = ruleBody('App.css', '.autosend-pop')
    expect(body).toContain('var(--bg-menu)')
    expect(body).toContain('1px solid var(--border)')
    expect(body).toContain('var(--shadow)')
    expect(body).toMatch(/animation\s*:\s*menu-in/)
  })

  it('收起态归 hidden 属性管：display:flex 会盖掉 UA 对 [hidden] 的 display:none，[hidden] 档必须补回', () => {
    expect(ruleBody('App.css', '.autosend-pop[hidden]')).toMatch(/display\s*:\s*none/)
  })

  it('文件名小片超长截断（max-width + 省略号）；「×」清除钮是文字档', () => {
    const name = ruleBody('App.css', '.file-chip-name')
    expect(name).toMatch(/max-width\s*:/)
    expect(name).toMatch(/text-overflow\s*:\s*ellipsis/)
    expect(ruleBody('App.css', '.file-chip-clear')).toContain('var(--text-muted)')
  })

  it('图标组整组靠右由 margin-left:auto 承担；客户端栏/远程主机栏在场时 auto 让给栏（栏在前，兄弟选择器摘掉图标组的 auto）', () => {
    expect(ruleBody('App.css', '.sr-head-icons, .send-head-icons')).toMatch(/margin-left\s*:\s*auto/)
    expect(readSrc('App.css')).toMatch(
      /\.send-area \.client-bar ~ \.send-head-icons,\s*\.send-area \.sr-target ~ \.send-head-icons\s*\{[^}]*margin-left\s*:\s*0/,
    )
  })
})

describe('卡头图标、「⋯」弹层与状态栏计数（票 config-popup/03）', () => {
  // 机器缝同一条先例：CSS 文本钉布局与配色不变量；常亮态深浅两主题的对比度
  // 观感归人工（票面人工观察项），这里钉「常亮 = 强调色浅底、色全走主题变量」。
  it('图标按钮 24px 方形；选中常亮走强调色浅底（color-mix 只引主题变量，state-pill 同款手法）', () => {
    const body = ruleBody('App.css', '.icon-btn')
    expect(body).toMatch(/width\s*:\s*24px/)
    expect(body).toMatch(/height\s*:\s*24px/)
    const lit = ruleBody('App.css', '.icon-btn-lit')
    expect(lit).toContain('color: var(--accent)')
    expect(lit).toMatch(/color-mix\(in srgb, var\(--accent\) 14%, transparent\)/)
    // 悬停底与图标底都走主题变量（不发明新色）。
    expect(ruleBody('App.css', '.icon-btn:hover')).toContain('var(--hover)')
  })

  it('首个卡头图标吃掉剩余空间（整组靠右）', () => {
    expect(ruleBody('App.css', '.push-right')).toMatch(/margin-left\s*:\s*auto/)
  })

  it('两卡头右端图标组同款（2026-12-19 对齐：日志头原来白捡行的 0.7rem gap，发送头自带 4px——一排图标两种密度，用户报不一致）：同一条规则、gap 4px、整组靠右', () => {
    const group = ruleBody('App.css', '.sr-head-icons, .send-head-icons')
    expect(group).toMatch(/gap\s*:\s*4px/)
    expect(group).toMatch(/margin-left\s*:\s*auto/)
    expect(group).toMatch(/display\s*:\s*inline-flex/)
  })

  it('悬浮提示画进 DOM（票 sr-head-icons-checksum）：::after 读 title、悬停/聚焦显、弹层开着（aria-expanded="true"）收', () => {
    const tip = ruleBody('App.css', '.icon-btn::after')
    expect(tip).toContain('content: attr(title)')
    expect(tip).toContain('pointer-events: none')
    expect(tip).toContain('var(--bg-menu)')
    // 显隐走 display：隐藏的绝对定位盒子（opacity/visibility 藏法）也参与
    // 可滚动溢出，会把页面撑出滚动条（2026-12-19 用户报的回归）。
    expect(tip).toContain('display: none')
    const reveal = ruleBody('App.css', '.icon-btn[title]:hover::after, .icon-btn[title]:focus-visible::after')
    expect(reveal).toContain('display: block')
    expect(ruleBody('App.css', ".icon-btn[aria-expanded='true']::after")).toContain('display: none')
    // 右端两颗（⋯/闹钟）气泡右对齐图标：居中气泡的半宽探出窗口右缘。
    const rightmost = ruleBody('App.css', '.sr-more-anchor .icon-btn::after, .autosend-anchor .icon-btn::after')
    expect(rightmost).toContain('right: 0')
    expect(rightmost).toContain('transform: none')
  })

  it('「⋯」弹层锚按钮下方、浮层皮肤走面板/右键菜单同款变量', () => {
    const pop = ruleBody('App.css', '.sr-more-pop')
    expect(pop).toContain('position: absolute')
    expect(pop).toContain('var(--bg-menu)')
    expect(pop).toContain('var(--shadow)')
    expect(pop).toMatch(/z-index\s*:/)
  })

  it('卡头的计数/清零规则随迁出退场；状态栏计数档回右簇（右簇推手是 .statusbar-right 容器的 auto 边距——成员全条件渲染，推手不挂成员上，免问白名单那颗与计数组都不带）', () => {
    expect(readSrc('App.css')).not.toContain('.sr-card-head .counters')
    expect(readSrc('App.css')).not.toContain('.sr-card-head .btn-ghost')
    const right = ruleBody('App.css', '.statusbar-right')
    expect(right).toMatch(/display\s*:\s*inline-flex/)
    expect(right).toMatch(/margin-left\s*:\s*auto/)
    const counters = ruleBody('App.css', '.statusbar .counters')
    expect(counters).toMatch(/display\s*:\s*inline-flex/)
    expect(counters).toMatch(/font-variant-numeric\s*:\s*tabular-nums/)
    expect(counters).not.toMatch(/margin-left/)
    expect(ruleBody('App.css', '.exemptions-standalone')).not.toMatch(/margin-left/)
  })
})

describe('设备下拉触发钮（票 device-pop-cap/01）', () => {
  // 机器缝同一条先例：CSS 文本钉不变量。触发钮复刻 select 皮肤，而 button 的
  // UA 样式把文案居中、select 的靠左——text-align 不显式写就是居中的设备
  // 路径（2026-12-17 用户截图复核）。触发钮与候选行都必须显式靠左。
  it('触发钮与候选行的文案靠左（压过 button 的 UA 居中）', () => {
    expect(ruleBody('App.css', '.device-trigger')).toMatch(/text-align\s*:\s*left/)
    expect(ruleBody('App.css', '.device-option')).toMatch(/text-align\s*:\s*left/)
  })
})

describe('发送卡最小高（2026-12-19 用户口径）', () => {
  // 数值来源是 logic.ts 的 SEND_CARD_MIN_PX（100）：卡头 + 一整行可见发送框。
  // 无记忆路径靠这条 CSS；有记忆路径页面给内联 minHeight（同一常量）盖掉它。
  it('.send-area 带 min-height: 100px', () => {
    expect(ruleBody('App.css', '.send-area')).toMatch(/min-height\s*:\s*100px/)
  })
})
