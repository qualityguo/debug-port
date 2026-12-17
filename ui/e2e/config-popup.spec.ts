// 票 config-popup/01 的场景。菜单栏与「页面设置」面板的骨架行为（spec
// Testing Decisions：新行为汇总一个场景文件；既有 e2e 只更新位置类断言）：
// 菜单栏在最顶、入口开关面板、Esc/外点收起、面板内点击不误关、面板开着切
// 页签内容跟随、建页出页签并选中、页签行无「+」、状态点跟随当前页连接三态。
// 票 02 追加：连接段进面板的真实表单场景——面板里串口连接收发页收到帧日志/
// 终端回显、连接后面板折叠摘要、页签变「类型 · 目标」、「修改（先断开）」换
// 目标页签跟着变、两页面正文无左栏。
// 票 03 追加：数据日志卡头图标化——暂停两态（⏸/▶）、锁定/日志模式常亮开关、
// 「⋯」弹层（自动换行 + 周期，开收照面板机制）、收发计数/清零迁状态栏（终端
// 页整组隐藏）。
// 票 04 追加：收发分区显示——「⋯」里的开关接 rx_tx_split，开 = 数据日志并排
// 拆「收」「发」两栏（各带小标题与计数，计数与状态栏同源）、关 = 单栏恢复；
// 清零两栏与状态栏计数同清；暂停两栏都停。
// 票 06 追加（收口票）：盘点 spec 43 条 user story 的覆盖后补真缺口——面板开着
// 数据照常到（story 43 非模态的硬要求：收发页走键盘发送、终端页吃假调试机的报时流
// 两条）、刷新后面板默认关（story 15 的「不持久化」半边）。UDP / TCP Server 的
// 面板连接路径已在 sr.spec（连接区四类型、TCP Server 端到端），不重建。

import { expect, type Page } from '@playwright/test'
import net from 'node:net'
import { test } from './harness'
import { connectSerial, openPanel } from './harness'

/** 等弹出微过渡播完再量几何（ui-polish2/04 的 100ms menu-in，tab-shell 先例）。 */
const settleAnimations = (page: Page) =>
  page.evaluate(() =>
    Promise.all(Array.from(document.getAnimations()).map((a) => a.finished.catch(() => {}))),
  )

/** 终端画面的文本（terminal.spec 同款取法）。 */
const termRows = async (page: Page): Promise<string> =>
  (await page.locator('.xterm-rows').textContent()) ?? ''

test.describe('菜单栏在最顶，入口钉右端', () => {
  test('菜单栏整条压在页签栏之上，「页面设置」入口在菜单栏右端', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    const menubar = await page.locator('.menubar').boundingBox()
    const tabbar = await page.locator('.tabbar').boundingBox()
    const entry = await page.locator('.menubar-entry').boundingBox()
    expect(menubar).not.toBeNull()
    expect(tabbar).not.toBeNull()
    expect(entry).not.toBeNull()
    // 菜单栏在最顶：它的底就是页签栏的顶（中间只许 1px 描边误差）。
    expect(menubar!.y + menubar!.height).toBeLessThanOrEqual(tabbar!.y + 1)
    // 入口钉右端：按钮右缘距视口右缘只剩菜单栏的水平内衬（8px）。
    const viewport = page.viewportSize()
    expect(viewport).not.toBeNull()
    expect(viewport!.width - (entry!.x + entry!.width)).toBeLessThanOrEqual(10)
    // 状态点在场：与文字同源同义的连接状态入口（两态断言在下面的场景）。
    await expect(page.locator('.menubar-entry .entry-dot')).toBeVisible()
  })
})

test.describe('入口开面板，Esc/外点收起，面板内不误关', () => {
  test('点入口面板开（锚入口下方右对齐、整块在视口内）；Esc 收起；面板外 pointerdown 收起；面板内点击不误关', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 默认关；开关不持久化是纯视图态（本地 state），这里只验默认关与开合。
    await expect(page.locator('.config-panel')).toHaveCount(0)

    // 点入口面板开：锚在入口下方、右对齐，钳在视口内。
    await openPanel(page)
    const panel = page.locator('.config-panel')
    await expect(panel).toBeVisible()
    await settleAnimations(page)
    const entry = await page.locator('.menubar-entry').boundingBox()
    const box = await panel.boundingBox()
    expect(entry).not.toBeNull()
    expect(box).not.toBeNull()
    const viewport = page.viewportSize()
    expect(viewport).not.toBeNull()
    // 锚在入口下方：面板顶不低于入口底。
    expect(box!.y).toBeGreaterThanOrEqual(entry!.y + entry!.height - 1)
    // 右对齐：面板右缘与入口右缘对齐（±2px）。
    expect(Math.abs(box!.x + box!.width - (entry!.x + entry!.width))).toBeLessThanOrEqual(2)
    // 整块落在视口内：矮窗时超高归面板内部滚动，不探出窗口底。
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width)

    // 面板内点击不误关：外点收起的判定认容器，面板内（连接表单的输入、下拉
    // 也是同理，票 02）一律不算外点。分组标题不是交互件，点它不关面板。
    await panel.locator('.panel-title').first().click()
    await expect(panel).toBeVisible()

    // Esc 收起。
    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    // 再开：面板外 pointerdown（状态栏）收起。
    await openPanel(page)
    await expect(panel).toBeVisible()
    await page.locator('.statusbar').click()
    await expect(panel).toHaveCount(0)
  })

  test('面板默认关、刷新后也默认关：开关不持久化（story 15），刷新后入口照常能开', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 开着刷新：回来默认关——面板开关是外壳本地的纯视图态，不落任何存储。
    await openPanel(page)
    await expect(page.locator('.config-panel')).toBeVisible()
    await page.reload()
    await expect(page.locator('.config-panel')).toHaveCount(0)

    // 不持久化 ≠ 开不了：刷新后的外壳点入口照常能开。
    await openPanel(page)
    await expect(page.locator('.config-panel')).toBeVisible()
  })
})

test.describe('面板开着时切页签，内容跟着切', () => {
  test('面板开着切页签：面板不关，连接段跟着换到新页面的表单（story 13）', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    await openPanel(page)
    const panel = page.locator('.config-panel')
    await expect(panel).toBeVisible()
    // 当前页是收发页（未连接，配置态）：面板里是收发页的类型下拉四格表单。
    await expect(panel.locator('.conn-type')).toBeVisible()

    // 切到终端页：外点收起豁免页签行——面板开着，内容跟着换（不用反复开关）：
    // 收发页的类型下拉退场，终端页的串口/SSH 模式下拉进场。
    await page.locator('.tabbar .tab', { hasText: '终端' }).click()
    await expect(panel).toBeVisible()
    await expect(panel.locator('.term-mode')).toBeVisible()
    await expect(panel.locator('.conn-type')).toHaveCount(0)
  })
})

test.describe('面板建页出页签并选中；页签行无「+」', () => {
  test('＋收发页出新页签并自动选中，序号接着核心命名走；建完面板收起', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 加号种类菜单已退役：页签行只剩页签本体。
    await expect(page.locator('.tabbar .tab-add')).toHaveCount(0)
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发', '终端'])

    // ＋ 收发页：新页签「收发 2」出现并自动选中。
    await openPanel(page)
    await page.locator('.config-panel').getByRole('button', { name: '＋ 收发页' }).click()
    const created = page.locator('.tabbar .tab', { hasText: '收发 2' })
    await expect(created).toBeVisible()
    await expect(created).toHaveClass(/tab-current/)
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发', '终端', '收发 2'])

    // 建完即用：面板随手收起（预览基准 v3 的行为）。
    await expect(page.locator('.config-panel')).toHaveCount(0)
  })
})

test.describe('入口状态点跟随当前页的连接三态', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('已连接页状态点绿，切到未连接页翻灰（药丸同源同义）', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // SSH 启动页一上来就连（调试机是假件）：当前页已打开，状态点是绿的。
    const dot = page.locator('.entry-dot')
    await expect(dot).toHaveClass(/entry-dot-open/, { timeout: 15_000 })
    const dotColor = () => dot.evaluate((el) => getComputedStyle(el).backgroundColor)
    // 浅色基准的主题值：--ok #1a7f37。点带 50ms 的换色微过渡，poll 等它落定。
    await expect.poll(dotColor).toBe('rgb(26, 127, 55)')
    const openColor = await dotColor()

    // 面板建一条新终端页（不连）：自动选中后状态点跟着当前页翻灰。
    await openPanel(page)
    await page.locator('.config-panel').getByRole('button', { name: '＋ 终端页' }).click()
    await expect(page.locator('.tabbar .tab', { hasText: '终端 2' })).toHaveClass(/tab-current/)
    await expect(dot).toHaveClass(/entry-dot-closed/)
    // 浅色基准的主题值：--text-faint #8b939e；两态颜色确实不同。
    await expect.poll(dotColor).toBe('rgb(139, 147, 158)')
    expect(await dotColor()).not.toBe(openColor)
  })
})

test.describe('面板连接段：收发页串口连接（票 config-popup/02）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('面板里串口连接：帧日志进页、面板折叠成摘要、页签变「串口 · 目标」；两页正文无左栏、占满整行', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    // 两页正文无左栏（aside 退役）：sr-side/term-side 都不在 DOM，收发正文
    // 占满整行（左栏原宽 ~208px + 间距还给了内容）。
    await expect(page.locator('.sr-side')).toHaveCount(0)
    await expect(page.locator('.term-side')).toHaveCount(0)
    const viewport = page.viewportSize()
    expect(viewport).not.toBeNull()
    const panes = await page.locator('.sr-panes').boundingBox()
    expect(panes, '收发正文量不到').not.toBeNull()
    expect(panes!.width).toBeGreaterThan(viewport!.width - 60)

    // 面板里连串口：默认表单就是串口，选调试机、点「打开连接」。
    await openPanel(page)
    const panel = page.locator('#config-panel')
    await panel.locator(`.conn-device option[value="${board.path}"]`).waitFor({ state: 'attached' })
    await panel.locator('.conn-device').selectOption(board.path)
    await panel.locator('.conn-toggle').click()
    await expect(panel.locator('.conn-state')).toContainText('已打开', { timeout: 10_000 })

    // 面板折叠成摘要（类型 · 目标 + 「修改（先断开）」），表单收起。
    await expect(panel.locator('.term-summary')).toContainText(`串口 · ${board.path}`)
    await expect(panel.locator('.conn-toggle')).toHaveText('修改（先断开）')
    await expect(panel.locator('.conn-type')).toHaveCount(0)

    // 页签变摘要（等宽类挂上、title 给全文）；未连接的页签维持页名。
    const tab = page.locator('.tabbar .tab', { hasText: '串口 ·' })
    await expect(tab).toBeVisible()
    await expect(tab.locator('.tab-title')).toContainText(`串口 · ${board.path}`)
    await expect(tab.locator('.tab-title')).toHaveClass(/tab-title-conn/)
    const mono = await tab
      .locator('.tab-title')
      .evaluate((el) => getComputedStyle(el).fontFamily)
    expect(mono).toContain('ui-monospace')
    await expect(tab.locator('.tab-title')).toHaveAttribute('title', `串口 · ${board.path}`)

    // 帧日志照常进页面（通路零改动）：发送的字经 PTY 回声调试机回来。
    await page.locator('.send-text').fill('panel-conn')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[TX][GBK]panel-conn')
  })
})

test.describe('面板连接段：「修改（先断开）」换目标（票 config-popup/02）', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('连接后面板折叠摘要、页签变摘要；「修改（先断开）」断开并展开表单，换目标重连页签跟着换', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 两台本机回声服务当目标 A、B（真的挂着听：TCP Client 连得上才算开）。
    const servers: net.Server[] = []
    const listen = async (): Promise<string> => {
      const server = net.createServer((socket) => socket.resume())
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      servers.push(server)
      return String((server.address() as net.AddressInfo).port)
    }
    const portA = await listen()
    const portB = await listen()

    await openPanel(page)
    const panel = page.locator('#config-panel')
    await panel.locator('.conn-type').selectOption('tcp-client')
    await panel.locator('.conn-host').fill('127.0.0.1')
    await panel.locator('.conn-port').fill(portA)
    await panel.locator('.conn-toggle').click()
    await expect(panel.locator('.conn-state')).toContainText('已打开', { timeout: 10_000 })
    // 连接后：面板折叠摘要、页签变摘要。
    await expect(panel.locator('.term-summary')).toContainText(`TCP Client · 127.0.0.1:${portA}`)
    const tab = page.locator('.tabbar .tab', { hasText: 'TCP Client ·' })
    await expect(tab).toContainText(`TCP Client · 127.0.0.1:${portA}`)

    // 「修改（先断开）」：断开并展开表单（页签回页名），换目标重连。
    await panel.locator('.conn-toggle').click()
    await expect(panel.locator('.conn-state')).toContainText('已关闭', { timeout: 10_000 })
    await expect(panel.locator('.term-summary')).toHaveCount(0)
    await expect(panel.locator('.conn-type')).toBeVisible()
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发'])

    await panel.locator('.conn-port').fill(portB)
    await panel.locator('.conn-toggle').click()
    await expect(panel.locator('.conn-state')).toContainText('已打开', { timeout: 10_000 })
    // 换目标后页签摘要跟着换。
    await expect(page.locator('.tabbar .tab', { hasText: 'TCP Client ·' })).toContainText(
      `TCP Client · 127.0.0.1:${portB}`,
    )
    for (const server of servers) {
      server.close()
    }
  })
})

test.describe('数据日志卡头图标与「⋯」弹层（票 config-popup/03）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('暂停两态：点击日志停显、图标 ▶ 常亮；再点恢复且回 ⏸ 灰（挂现有「暂停显示」选项，通路零改动）', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // 显示中：⏸ 灰（不亮，aria-pressed 如实）。
    const pause = page.locator('.icon-paused')
    await expect(pause).not.toHaveClass(/icon-btn-lit/)
    await expect(pause).toHaveAttribute('aria-pressed', 'false')
    await expect(pause).toHaveAttribute('title', '暂停显示')

    // 点暂停：▶ 常亮；暂停期间的回显不上屏（核心侧丢弃路照旧）。
    await pause.click()
    await expect(pause).toHaveClass(/icon-btn-lit/)
    await expect(pause).toHaveAttribute('aria-pressed', 'true')
    const frozen = await page.locator('.receive-text').inputValue()
    await page.locator('.send-text').fill('while-paused')
    await page.locator('.send-button').click()
    await page.waitForTimeout(700)
    expect(await page.locator('.receive-text').inputValue()).toBe(frozen)

    // 再点：恢复显示（图标回灰），新的一帧上屏。
    await pause.click()
    await expect(pause).not.toHaveClass(/icon-btn-lit/)
    await page.locator('.send-text').fill('after-pause')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]after-pause')
  })

  test('锁定与日志模式：点击点亮、再点熄灭（常亮开关，aria-pressed 跟随；日志模式亮 = 分片一行）', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // 默认：锁定没开（灰），日志模式默认开（分片一行 → 常亮）。
    const lock = page.locator('.icon-locked')
    const mode = page.locator('.icon-log-mode')
    await expect(lock).not.toHaveClass(/icon-btn-lit/)
    await expect(mode).toHaveClass(/icon-btn-lit/)

    // 点一下各自翻转：锁定点亮（aria-pressed true），日志模式熄灭（帧一行，
    // aria-pressed false）。
    await lock.click()
    await mode.click()
    await expect(lock).toHaveClass(/icon-btn-lit/)
    await expect(mode).not.toHaveClass(/icon-btn-lit/)
    await expect(lock).toHaveAttribute('aria-pressed', 'true')
    await expect(mode).toHaveAttribute('aria-pressed', 'false')

    // 再点翻回：锁定熄灭、日志模式回亮（分片一行）。
    await lock.click()
    await mode.click()
    await expect(lock).not.toHaveClass(/icon-btn-lit/)
    await expect(mode).toHaveClass(/icon-btn-lit/)
    await expect(mode).toHaveAttribute('aria-pressed', 'true')
  })

  test('「⋯」弹层与定时发送弹层互斥（开其一关另一，spec 74）、Esc/点外收、弹层内点击不误关；自动换行开关生效（默认勾选，周期框落间隔）', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    const more = page.locator('.icon-more')
    const pop = page.locator('.sr-more-pop')
    await more.click()
    await expect(pop).toBeVisible()
    // 自动换行默认勾选（界面初始 state 落）；周期框在（迁自接收设置组）。
    await expect(pop.locator('.opt-wrap')).toBeChecked()
    await expect(pop.locator('.opt-wrap-interval')).toHaveValue('200')
    // 弹层里的点击不误关（面板同款语义）：开关勾选框，弹层还在。
    await pop.locator('.opt-wrap').uncheck()
    await expect(pop).toBeVisible()
    await expect(pop.locator('.opt-wrap')).not.toBeChecked()

    // Esc 收（照面板的收起机制）。
    await page.keyboard.press('Escape')
    await expect(pop).toHaveCount(0)
    // 点外收：再开，点卡头标题（锚点之外）收起。
    await more.click()
    await expect(pop).toBeVisible()
    await page.locator('.receive-area .sr-card-title').click()
    await expect(pop).toHaveCount(0)
    // ⋯ 按钮自己再点一下是开关（收起），不是「开着又开」。
    await more.click()
    await expect(pop).toBeVisible()
    await more.click()
    await expect(pop).toHaveCount(0)

    // 弹层互斥（spec 74 的显式落地，评审修复）：⋯ 开着点闹钟——⋯ 收、定时开；
    // 定时开着点 ⋯——定时收、⋯ 开。两枚卡头弹层共用一份开合状态。
    await more.click()
    await expect(pop).toBeVisible()
    await page.locator('.icon-autosend').click()
    await expect(pop).toHaveCount(0)
    const alarmPop = page.locator('.autosend-pop')
    await expect(alarmPop).toBeVisible()
    await more.click()
    await expect(alarmPop).toBeHidden()
    await expect(pop).toBeVisible()

    // 自动换行开关生效（日志模式关才换行）：勾上 + 间隔 10ms，发一句，
    // 静默超间隔补换行。
    await page.locator('.icon-log-mode').click()
    await more.click()
    await pop.locator('.opt-wrap').check()
    await pop.locator('.opt-wrap-interval').fill('10')
    await pop.locator('.opt-wrap-interval').blur()
    await page.locator('.send-text').fill('wrap-me')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toMatch(/wrap-me\n/)
  })
})

test.describe('状态栏收发计数（票 config-popup/03）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('状态栏紧跟核心连接药丸显「收 N · 发 M」+ 清零：计数随收发增长、清零归零；卡头不再有计数', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // 位置：计数组紧跟状态药丸（在临时提示槽之前）。
    const counters = page.locator('.statusbar .counters')
    const pillBox = await page.locator('.statusbar .status').boundingBox()
    const countersBox = await counters.boundingBox()
    expect(pillBox).not.toBeNull()
    expect(countersBox).not.toBeNull()
    expect(countersBox!.x).toBeGreaterThanOrEqual(pillBox!.x + pillBox!.width - 1)

    // 计数随收发增长（数据取核心既有 rx_count/tx_count，轮询带着来）。
    await expect(counters.locator('.rx-count')).toHaveText('0')
    await page.locator('.send-text').fill('count-me')
    await page.locator('.send-button').click()
    await expect.poll(() => counters.locator('.tx-count').innerText(), { timeout: 10_000 }).not.toBe('0')
    await expect.poll(() => counters.locator('.rx-count').innerText(), { timeout: 10_000 }).not.toBe('0')

    // 清零走现有 clear_counters：整栏计数一起清。
    await counters.locator('.clear-counters').click()
    await expect(counters.locator('.rx-count')).toHaveText('0')
    await expect(counters.locator('.tx-count')).toHaveText('0')

    // 卡头不再有计数与清零（迁走了）。
    await expect(page.locator('.receive-area .counters')).toHaveCount(0)
    await expect(page.locator('.receive-area .clear-counters')).toHaveCount(0)
  })

  test('置灰沿用可用性矩阵：未连接时清零置灰，连接后可点', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')
    // 清零属操作区（usabilityOf 的 actions，只在已连接可用）——起始页未连接。
    const clear = page.locator('.statusbar .clear-counters')
    await expect(clear).toBeDisabled()
    // 连接开着才能点：置灰的清零点了没反应（计数不动、不弹提示）。
    await clear.click({ force: true })
    await expect(page.locator('.notice')).toHaveCount(0)
  })
})

test.describe('终端页计数隐藏（票 config-popup/03）', () => {
  test('切到终端页：状态栏的收发计数与清零整组不渲染（spec story 37），切回收发页回来', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 起始页是收发页：计数组在场（未连接、计数 0、清零置灰）。
    const counters = page.locator('.statusbar .counters')
    await expect(counters).toBeVisible()
    await expect(counters.locator('.rx-count')).toHaveText('0')

    // 切到终端页：整组消失；状态药丸还在（它是核心连接的，不是页面的）。
    await page.locator('.tabbar .tab', { hasText: '终端' }).click()
    await expect(page.locator('.statusbar .counters')).toHaveCount(0)
    await expect(page.locator('.statusbar .status')).toBeVisible()

    // 切回收发页：计数组回来。
    await page.locator('.tabbar .tab', { hasText: '收发' }).click()
    await expect(counters).toBeVisible()
  })
})

test.describe('面板连接段：终端页断开重连（票 config-popup/02）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('终端页经面板断开重连：摘要/表单随三态折叠展开、页签摘要随连接走、键入回显照常', async ({ shell }) => {
    const { page, ssh } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // SSH 启动页一上来就连（调试机是假件）：面板开着就是摘要态。
    const dot = page.locator('.entry-dot')
    await expect(dot).toHaveClass(/entry-dot-open/, { timeout: 15_000 })
    await openPanel(page)
    const panel = page.locator('#config-panel')
    await expect(panel.locator('.term-summary')).toContainText('SSH · ssh://root@')
    await expect(panel.locator('.term-open')).toHaveText('修改（先断开）')
    // 终端页没有收发设置段（那是收发页的过渡承载）：专属的槽不渲染。
    await expect(panel.locator('[data-panel-slot="receive"]')).toHaveCount(0)
    await expect(panel.locator('[data-panel-slot="send"]')).toHaveCount(0)

    // 键入回显照常（M0 路径零改动）：点终端把焦点拿回来（顺带把面板外点收起
    // ——config-popup/01 的语义），敲一行拿到调试机的回声。假调试机的输出通道只接
    // 第一条 SSH 会话（harness 注记），回声断言放在断开之前的这条会话里。
    await page.locator('.terminal-wrap').click()
    await page.keyboard.type('panel-typed')
    await page.keyboard.press('Enter')
    await expect.poll(async () => termRows(page), { timeout: 10_000 }).toContain('you typed it')

    // 修改（先断开）：断开并展开表单（凭据记忆在场，密码不落盘要补）。
    await openPanel(page)
    await panel.locator('.term-open').click()
    await expect(panel.locator('.term-state')).toHaveText('已关闭', { timeout: 10_000 })
    await expect(panel.locator('.term-mode')).toBeEnabled()
    // 未连接：页签回页名。
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['终端'])

    await panel.locator('label.term-row', { hasText: '密码' }).locator('input').fill(ssh?.password ?? '')
    await panel.locator('.term-open').click()
    await expect(panel.locator('.term-state')).toHaveText('已打开', { timeout: 15_000 })
    await expect(panel.locator('.term-summary')).toContainText('SSH · ssh://root@')
    // 页签变摘要。
    await expect(page.locator('.tabbar .tab', { hasText: 'SSH ·' })).toBeVisible()
  })
})

test.describe('收发分区显示（票 config-popup/04）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  /** 「收」/「发」两栏（票 04 的缝：.log-pane 按小标题认栏，文档序「收」在前）。 */
  const pane = (page: Page, which: '收' | '发') =>
    page
      .locator('.log-pane')
      .filter({ has: page.locator('.log-pane-head', { hasText: which }) })
      .locator('textarea')

  /** 「收」/「发」栏头上的计数（与状态栏计数同源的 pane-count）。 */
  const paneCount = (page: Page, which: '收' | '发') =>
    page
      .locator('.log-pane')
      .filter({ has: page.locator('.log-pane-head', { hasText: which }) })
      .locator('.pane-count')

  const openSplit = async (page: Page) => {
    await page.locator('.icon-more').click()
    await page.locator('.sr-more-pop .opt-split').check()
    await page.keyboard.press('Escape')
    await expect(page.locator('.log-split')).toBeVisible()
  }

  test('开分区 → 两栏在场（卡头仍一个标题）；发一条「发」栏出现记录、「收」栏增长；关 → 单栏恢复', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // 开分区：两栏在场，小标题「收」「发」，卡头仍是唯一一个「数据日志」标题。
    await openSplit(page)
    await expect(pane(page, '收')).toBeVisible()
    await expect(pane(page, '发')).toBeVisible()
    await expect(page.locator('.sr-card-title', { hasText: '数据日志' })).toHaveCount(1)

    // 发一条：PTY 回声调试机把字节送回来——「发」栏出现 TX 行、「收」栏出现 RX 行。
    await page.locator('.send-text').fill('split-me')
    await page.locator('.send-button').click()
    await expect
      .poll(() => pane(page, '发').inputValue(), { timeout: 10_000 })
      .toContain('[TX][GBK]split-me')
    await expect
      .poll(() => pane(page, '收').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]split-me')

    // 关分区：单栏恢复，混合日志原样在场（两栏是它滤出来的两份）。
    await page.locator('.icon-more').click()
    await page.locator('.sr-more-pop .opt-split').uncheck()
    await page.keyboard.press('Escape')
    await expect(page.locator('.log-split')).toHaveCount(0)
    await expect(page.locator('.receive-text')).toBeVisible()
    await expect(page.locator('.receive-text')).toHaveValue(/split-me/)
  })

  test('两栏计数与状态栏计数同源：随收发增长、清零一起归零', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    await openSplit(page)

    // 计数随收发增长：状态栏与两栏头上同一组数字（同取核心 rx_count/tx_count）。
    const counters = page.locator('.statusbar .counters')
    await page.locator('.send-text').fill('count-split')
    await page.locator('.send-button').click()
    await expect.poll(() => counters.locator('.tx-count').innerText(), { timeout: 10_000 }).not.toBe('0')
    const txTotal = await counters.locator('.tx-count').innerText()
    const rxTotal = await counters.locator('.rx-count').innerText()
    expect(rxTotal).not.toBe('0')
    await expect(paneCount(page, '发')).toHaveText(txTotal)
    await expect(paneCount(page, '收')).toHaveText(rxTotal)

    // 清零走现有 clear_counters：状态栏与两栏四组数字一起归零。
    await counters.locator('.clear-counters').click()
    await expect(counters.locator('.rx-count')).toHaveText('0')
    await expect(counters.locator('.tx-count')).toHaveText('0')
    await expect(paneCount(page, '收')).toHaveText('0')
    await expect(paneCount(page, '发')).toHaveText('0')
  })

  test('暂停时两栏都停（显示冻结对两栏同效）；恢复后「收」栏继续长', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    await openSplit(page)

    // 暂停：两栏的文本都冻住（核心侧丢弃路照旧，两栏是同一份冻结流的两份）。
    await page.locator('.icon-paused').click()
    const rxFrozen = await pane(page, '收').inputValue()
    const txFrozen = await pane(page, '发').inputValue()
    await page.locator('.send-text').fill('paused-split')
    await page.locator('.send-button').click()
    await page.waitForTimeout(700)
    expect(await pane(page, '收').inputValue()).toBe(rxFrozen)
    expect(await pane(page, '发').inputValue()).toBe(txFrozen)

    // 恢复：新的一帧进「收」栏（PTY 回声）。
    await page.locator('.icon-paused').click()
    await page.locator('.send-text').fill('resumed-split')
    await page.locator('.send-button').click()
    await expect
      .poll(() => pane(page, '收').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]resumed-split')
  })
})

test.describe('面板开着时数据照常到（spec story 43，非模态的硬要求——票 config-popup/06）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('收发页面板开着发送：Ctrl+Enter 键盘路径发出、帧日志照常进页，面板全程不收', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // 重开面板（connectSerial 连完随手收起）：连接段是摘要态。
    await openPanel(page)
    const panel = page.locator('#config-panel')
    await expect(panel).toBeVisible()
    await expect(panel.locator('.term-summary')).toContainText(`串口 · ${board.path}`)

    // 全程不碰页面体的 pointerdown：fill/focus/Ctrl+Enter 都是键盘路径，
    // 外点收层只认 pointerdown——边看数据边改配置的直接动机（spec Further
    // Notes），数据照常发、照常到。
    await page.locator('.send-text').fill('panel-open-tick')
    await page.locator('.send-text').focus()
    await page.keyboard.press('Control+Enter')
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[TX][GBK]panel-open-tick')
    // 数据到齐时面板还在：外点收起从未被触发。
    await expect(panel).toBeVisible()
  })
})

test.describe('面板开着时终端照常滚（spec story 43——票 config-popup/06）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('终端页面板开着：假调试机每两秒报时照常进画面，面板全程不收', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')
    await expect(page.locator('.entry-dot')).toHaveClass(/entry-dot-open/, { timeout: 15_000 })

    // 先等第一报落进画面、数出基准条数；再开面板等下一报——「报时」条数在
    // 面板开着期间增长，证明的是开面板后数据照常到，不是开面板前的旧账。
    await expect.poll(async () => termRows(page), { timeout: 20_000 }).toContain('报时')
    const beforeCount = ((await termRows(page)).match(/报时/g) ?? []).length

    await openPanel(page)
    const panel = page.locator('#config-panel')
    await expect(panel).toBeVisible()
    await expect
      .poll(async () => ((await termRows(page)).match(/报时/g) ?? []).length, { timeout: 20_000 })
      .toBeGreaterThan(beforeCount)
    // 下一报进画面时面板还在：全程没被收起（画面自己长，无人碰页面体）。
    await expect(panel).toBeVisible()
  })
})
