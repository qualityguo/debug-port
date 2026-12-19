// 票 config-popup/01 的场景。菜单栏与「页面设置」面板的骨架行为当年在此立项；
// 票 panel-create-draft/02 落地：菜单栏退役，「＋ 新建连接」挪到页签栏右端，
// 已存在页面的连接归页签「⋯」的弹层（每页签一颗状态点）。plus-direct-create/
// 01：面板与草稿退役，建页回归页签栏右端的「+」（两项种类菜单，点选直建、
// 建页与连接分离）——原「面板开合/草稿建页」的场景改写为「+」菜单流（开合、
// Esc/点外收、菜单里没有页面连接段、点选建页选中、非模态不挡数据）。
// 票 03 追加：数据日志卡头图标化——暂停两态（⏸/▶）、锁定/日志模式常亮开关、
// 「⋯」弹层（自动换行 + 周期，开收照浮层机制）、收发计数/清零迁状态栏（终端
// 页整组隐藏）。
// 票 04 追加：收发分区显示——「⋯」里的开关接 rx_tx_split，开 = 数据日志并排
// 拆「收」「发」两栏（各带小标题与计数，计数与状态栏同源）、关 = 单栏恢复；
// 清零两栏与状态栏计数同清；暂停两栏都停。
// 票 06 追加（收口票）：盘点 spec 43 条 user story 的覆盖后补真缺口——浮层开着
// 数据照常到（story 43 非模态的硬要求：收发页走键盘发送、终端页吃假调试机的报时流
// 两条）、刷新后浮层默认关（story 15 的「不持久化」半边）。UDP / TCP Server 的
// 连接建立路径走页签「⋯」弹层的连接表单（sr.spec 的四类型场景钉），不在此重建。

import { expect, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from './harness'
import { connectSerial, callMethod, createPage, openConnPop, openPlusMenu, waitPageState } from './harness'

/** 等弹出微过渡播完再量几何（ui-polish2/04 的 100ms menu-in，tab-shell 先例）。 */
const settleAnimations = (page: Page) =>
  page.evaluate(() =>
    Promise.all(Array.from(document.getAnimations()).map((a) => a.finished.catch(() => {}))),
  )

/** 可见页面槽里的控件：多个页面同时挂着时（没选中的隐藏），不误中隐藏那份
 *  （record.spec 同款取法）。 */
const vis = (page: Page, selector: string) =>
  page.locator(`.page-slot:not([hidden]) ${selector}`)

/** 等外壳的首份页面清单落到页签栏：外壳起一拍才收到清单（状态药丸先亮、
 *  页签后到）——数页签、认「最后一条」的场景都得先过这道，不然基线数错、
 *  「最后一条」其实还是恢复的那条。 */
const waitTabsSettled = async (page: Page, want: number) => {
  await expect(page.locator('.tabbar .tab')).toHaveCount(want)
}

/** 加一条不连的终端页并等它的页签出现（票 panel-create-draft/01 起夹具的
 *  接口建页先例）。send-receive* 起步恢复的清单恰好一条收发页：先等它落定，
 *  再数基线——新页签就是清单里多出来的那条，名字按核心的命名规则走，不猜
 *  （这条实例没开过终端页，建出来就叫「终端 1」）。 */
async function addTerminalTab(page: Page) {
  await waitTabsSettled(page, 1)
  const before = await page.locator('.tabbar .tab').count()
  await createPage(page, '终端页')
  await expect(page.locator('.tabbar .tab')).toHaveCount(before + 1)
  return page.locator('.tabbar .tab').last()
}

/** 终端画面的文本（terminal.spec 同款取法）。 */
const termRows = async (page: Page): Promise<string> =>
  (await page.locator('.xterm-rows').textContent()) ?? ''

test.describe('「+」跟在页签后面走：「+」不再钉页签栏右端（2026-12-19 用户口径）', () => {
  test('「+」紧贴最后一条页签的右缘；页签栏之下就是页面区（菜单栏那一行还给了内容）', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 菜单栏不在场：外壳最顶就是页签栏。
    await expect(page.locator('.menubar')).toHaveCount(0)
    const tabbar = await page.locator('.tabbar').boundingBox()
    const entry = await page.locator('.tab-add').boundingBox()
    const area = await page.locator('.page-area').boundingBox()
    const lastTab = await page.locator('.tabbar .tab').last().boundingBox()
    expect(tabbar).not.toBeNull()
    expect(entry).not.toBeNull()
    expect(area).not.toBeNull()
    expect(lastTab).not.toBeNull()
    // 入口在页签栏里：按钮顶贴着页签栏的顶（同一行）。
    expect(entry!.y).toBeGreaterThanOrEqual(tabbar!.y - 1)
    expect(entry!.y).toBeLessThan(tabbar!.y + tabbar!.height)
    // 加号跟着页签走：左缘紧贴最后一条页签的右缘（±1px，页签组与加号壳
    // 之间不留缝），不钉视口右端。
    expect(Math.abs(entry!.x - (lastTab!.x + lastTab!.width))).toBeLessThanOrEqual(1)
    // 页面区多出菜单栏那一行：页签栏的底（34px + 1px 描边）就是页面区的顶。
    expect(area!.y).toBeGreaterThanOrEqual(tabbar!.y + tabbar!.height - 1)
    expect(area!.y).toBeLessThan(tabbar!.y + tabbar!.height + 3)
    // 页签还带各自的状态点（三态断言在「页签状态点」一段）。
    await expect(page.locator('.tabbar .tab .tab-dot').first()).toBeVisible()
  })
})

test.describe('「+」开种类菜单，Esc/点外收起，菜单里点击不误关', () => {
  test('点「+」菜单开（锚加号正下方、在视口内）；Esc 收起；菜单外 pointerdown 收起；页签栏上点击不算外点', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 默认关；开关不持久化是纯视图态（本地 state），这里只验默认关与开合。
    await expect(page.locator('.tab-menu')).toHaveCount(0)

    // 点「+」菜单开：锚在加号正下方（CSS），整块落在视口内。
    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    await expect(menu).toBeVisible()
    await settleAnimations(page)
    const add = await page.locator('.tab-add').boundingBox()
    const tabbar = await page.locator('.tabbar').boundingBox()
    const box = await menu.boundingBox()
    expect(add).not.toBeNull()
    expect(tabbar).not.toBeNull()
    expect(box).not.toBeNull()
    const viewport = page.viewportSize()
    expect(viewport).not.toBeNull()
    // 锚在加号正下方：菜单顶不低于页签栏底、左缘与加号左缘对齐（±2px，
    // 加号跟在页签后面，默认往右展开不出窗）。
    expect(box!.y).toBeGreaterThanOrEqual(tabbar!.y + tabbar!.height - 1)
    expect(Math.abs(box!.x - add!.x)).toBeLessThanOrEqual(2)
    // 整块落在视口内（两项的小菜单也兜底验一下）。
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width)

    // 菜单里的点击不误关（外点收起的判定认容器）：点菜单本体的内衬不算外点，
    // 菜单项点了是建页（归建页场景），这里只验浮层语义。
    await menu.click({ position: { x: 4, y: 4 } })
    await expect(menu).toBeVisible()

    // Esc 收起。
    await page.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)

    // 再开：菜单外 pointerdown（状态栏）收起。
    await openPlusMenu(page)
    await expect(menu).toBeVisible()
    await page.locator('.statusbar').click()
    await expect(menu).toHaveCount(0)
  })

  test('页签把「+」推到视口右缘：菜单翻成往左展开，仍不出窗', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 一摞页签把加号顶到右缘（页签组挤满后各自收缩，加号贴着视口右内衬）。
    for (let i = 0; i < 20; i++) {
      await callMethod(page, 'new_page', { plugin: 'send_receive' })
    }
    const add = await page.locator('.tab-add').boundingBox()
    const viewport = page.viewportSize()
    expect(add).not.toBeNull()
    expect(viewport).not.toBeNull()
    // 加号确实到了右缘：右缘外的空隙放不下一条菜单（翻转阈值的场景成立）。
    expect(viewport!.width - (add!.x + add!.width)).toBeLessThanOrEqual(112)

    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    await expect(menu).toBeVisible()
    await settleAnimations(page)
    const box = await menu.boundingBox()
    expect(box).not.toBeNull()
    // 翻成往左展开：右缘与加号右缘对齐（±2px），整块仍在视口内。
    expect(Math.abs(box!.x + box!.width - (add!.x + add!.width))).toBeLessThanOrEqual(2)
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width)
  })

  test('菜单默认关、刷新后也默认关：开关不持久化（story 15），刷新后「+」照常能开', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 开着刷新：回来默认关——菜单开关是外壳本地的纯视图态，不落任何存储。
    await openPlusMenu(page)
    await expect(page.locator('.tab-menu')).toBeVisible()
    await page.reload()
    await expect(page.locator('.tab-menu')).toHaveCount(0)

    // 不持久化 ≠ 开不了：刷新后的外壳点「+」照常能开。
    await openPlusMenu(page)
    await expect(page.locator('.tab-menu')).toBeVisible()
  })
})

test.describe('菜单开着切页签：菜单不关（页签栏豁免外点）、里面没有页面连接段', () => {
  test('菜单开着切页签：菜单不关、只有两项种类按钮——没有那页的连接段（职责分离）', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    await expect(menu).toBeVisible()
    // 菜单只有两项种类按钮（建页与连接分离）：当前收发页的连接表单不在菜单里
    // ——已存在页面的连接归页签「⋯」的弹层（票 02）。
    await expect(menu.getByRole('menuitem')).toHaveText(['收发页', '终端页'])
    await expect(menu.locator('.conn-state')).toHaveCount(0)

    // 切到终端页：外点收起豁免页签栏——菜单开着不关，内容也不跟页签变
    // （菜单是纯种类列表）。
    await page.locator('.tabbar .tab', { hasText: '终端' }).click()
    await expect(menu).toBeVisible()
    await expect(menu.locator('.term-mode')).toHaveCount(0)
    await page.keyboard.press('Escape')
  })
})

test.describe('「+」菜单点选建页：新页签选中、菜单收起、页面未连接', () => {
  test('点「收发页」即建页：新页签自动选中（序号接着核心命名走）、菜单随手收起、页面留在未连接态——首连归页签「⋯」', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 页签行右端「+」在场（旧版回归）；起步恢复的清单恰好两条。
    await expect(page.locator('.tabbar .tab-add')).toBeVisible()
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发 1', '终端 1'])

    // 点选即建：菜单收起，「收发 2」接在后面并选中。
    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    await expect(menu.getByRole('menuitem')).toHaveText(['收发页', '终端页'])
    await menu.getByRole('menuitem', { name: '收发页' }).click()
    await expect(menu).toHaveCount(0)

    const titles = page.locator('.tabbar .tab .tab-title')
    const created = page.locator('.tabbar .tab', { hasText: '收发 2' })
    await expect(created).toBeVisible()
    await expect(created).toHaveClass(/tab-current/)
    await expect(titles).toHaveCount(3)
    await expect(titles.nth(0)).toHaveText('收发 1')
    await expect(titles.nth(1)).toHaveText('终端 1')
    await expect(titles.nth(2)).toHaveText('收发 2')

    // 页面未连接（建页与连接分离）：状态点灰、页签维持页名（不冒摘要）。
    await expect(created.locator('.tab-dot')).toHaveClass(/tab-dot-closed/)
    await expect(created.locator('.tab-title')).toHaveText('收发 2')
    await waitPageState(page, 'gui:2', 'closed')
  })
})

test.describe('页签状态点：每页各一颗，随自己的连接三态（票 panel-create-draft/02，原入口状态点退役）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('已连接页的状态点绿；「+」菜单建一条终端页（不建连接），它的点灰——两颗点各跟各的页，不跟选中', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // SSH 启动页一上来就连（调试机是假件）：它的状态点是绿的，色值是浅色
    // 基准的 --ok #1a7f37（点带 50ms 的换色微过渡，poll 等它落定）。
    const sshTab = page.locator('.tabbar .tab', { hasText: '终端 1' })
    const sshDot = sshTab.locator('.tab-dot')
    await expect(sshDot).toHaveClass(/tab-dot-open/, { timeout: 15_000 })
    const dotColor = (locator: ReturnType<Page['locator']>) =>
      locator.evaluate((el) => getComputedStyle(el).backgroundColor)
    await expect.poll(() => dotColor(sshDot)).toBe('rgb(26, 127, 55)')

    // 每页签一颗：此刻一条页签就一颗点。
    await expect(page.locator('.tabbar .tab')).toHaveCount(1)
    await expect(page.locator('.tabbar .tab .tab-dot')).toHaveCount(1)

    // 「+」菜单建一条新终端页（点选直建，不带连接尝试——建页与连接分离）：
    // 建出的页面留在未连接态，它的状态点是灰的（浅色基准 --text-faint
    // #8b939e），两颗点各跟各的页、颜色确实不同。
    await openPlusMenu(page)
    await page.locator('.tab-menu').getByRole('menuitem', { name: '终端页' }).click()
    await expect(page.locator('.tab-menu')).toHaveCount(0)
    await expect(page.locator('.tabbar .tab', { hasText: '终端 2' })).toHaveClass(/tab-current/)
    const idleDot = page.locator('.tabbar .tab', { hasText: '终端 2' }).locator('.tab-dot')
    await expect(idleDot).toHaveClass(/tab-dot-closed/)
    await expect.poll(() => dotColor(idleDot)).toBe('rgb(139, 147, 158)')
    await expect(page.locator('.tabbar .tab .tab-dot')).toHaveCount(2)
    // 当前页签已换成未连接那条，已连接那颗点没跟着选中翻灰——点认页不认选中。
    await expect(sshDot).toHaveClass(/tab-dot-open/)
  })

  test('连接中的页状态点黄：TCP Client 连黑洞地址握手挂起，点黄、已连那颗不跟；落回 closed 后点灰、页签保留（票面测试节「状态点每页各一颗、随连接变化」的黄态）', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 基线：SSH 启动页绿。黄态经接口给新开的收发页连一个 TCP Client 黑洞地址
    // （10.255.255.1 不应答）——TCP Client 是唯一异步建立的连接，握手在途的
    // 几秒里页面停在 connecting（spawn_guard，票 03 的「connecting 瞬态」实物）。
    await waitTabsSettled(page, 1)
    const sshDot = page.locator('.tabbar .tab', { hasText: '终端 1' }).locator('.tab-dot')
    await expect(sshDot).toHaveClass(/tab-dot-open/, { timeout: 15_000 })
    await createPage(page, '收发页')
    await expect(page.locator('.tabbar .tab')).toHaveCount(2)
    const srTab = page.locator('.tabbar .tab').last()
    await expect(srTab.locator('.tab-dot')).toHaveClass(/tab-dot-closed/)

    await callMethod(page, 'connect', {
      page: 'gui:1',
      conn_type: 'tcp-client',
      open: true,
      host: '10.255.255.1',
      port: 5000,
    })
    await waitPageState(page, 'gui:1', 'connecting')
    // 等外壳把 connecting 报到页签上（点黄）；已连那颗不跟着变——点各跟各的页。
    await expect(srTab.locator('.tab-dot')).toHaveClass(/tab-dot-connecting/, { timeout: 10_000 })
    await expect(sshDot).toHaveClass(/tab-dot-open/)

    // 落回 closed：黑洞地址的内核 SYN 重试窗要挂满约两分钟，场景等不起自然
    // 失败——显式断开收场（守护任务掐断，与连接失败的收场同一条路）；页签
    // 保留，点回灰。
    await callMethod(page, 'connect', { page: 'gui:1', open: false })
    await waitPageState(page, 'gui:1', 'closed')
    await expect(srTab.locator('.tab-dot')).toHaveClass(/tab-dot-closed/)
    await expect(srTab.locator('.tab-title')).toHaveText('收发 1')
    await expect(page.locator('.tabbar .tab')).toHaveCount(2)
  })
})

test.describe('已存在页面的连接不进「+」菜单（职责分离），页签摘要照走（config-popup/02 的页签半边）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('夹具连串口（页面连接归连接管理入口/接口）：页签文本恒页名（摘要在悬停全文）、帧日志进页；「+」菜单里没有这页的连接表单；两页正文无左栏、占满整行', async ({ shell }) => {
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

    // 连上（夹具走接口——连接的界面路径是页签「⋯」弹层，sr/票 02 的场景钉）。
    await connectSerial(page, board.path)

    // 页签文本恒页名（2026-12-19 用户口径：连接状态不进标题）；「类型 · 目标」
    // 摘要退到悬停全文（title 属性）。等宽档随摘要进标题一起退役。
    const tab = page.locator('.tabbar .tab', { hasText: '收发' })
    await expect(tab).toBeVisible()
    await expect(tab.locator('.tab-title')).toContainText('收发')
    await expect(tab.locator('.tab-title')).not.toHaveClass(/tab-title-conn/)
    await expect(tab.locator('.tab-title')).toHaveAttribute('title', `串口 · ${board.path}`)
    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    await expect(menu.getByRole('menuitem')).toHaveText(['收发页', '终端页'])
    await expect(menu.locator('.term-summary')).toHaveCount(0)
    await expect(menu.locator('.conn-toggle')).toHaveCount(0)
    await page.keyboard.press('Escape')

    // 帧日志照常进页面（通路零改动）：发送的字经 PTY 回声调试机回来。
    await page.locator('.send-text').fill('plus-conn')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[TX][GBK]plus-conn')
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
    await expect(pause).toHaveAttribute('title', '停止/开始接收显示')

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

test.describe('状态栏收发计数（票 config-popup/03；2026-12-19 用户口径回右簇、免问白名单左边）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('状态栏右簇免问白名单左边显「收 N · 发 M」+ 清零：计数随收发增长、清零归零；卡头不再有计数', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // 位置：右簇里、免问白名单左边（临时提示钉正中，计数理论上在它右边）；
    // 和左簇也拉开了（页面连接药丸的右缘在计数左缘之前）。
    const counters = page.locator('.statusbar .counters')
    const exemptionsBox = await page.locator('.approval-exemptions-toggle').boundingBox()
    const countersBox = await counters.boundingBox()
    const pillBox = await page.locator('.statusbar .page-status').boundingBox()
    expect(exemptionsBox).not.toBeNull()
    expect(countersBox).not.toBeNull()
    expect(pillBox).not.toBeNull()
    expect(countersBox!.x + countersBox!.width).toBeLessThanOrEqual(exemptionsBox!.x + 1)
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

    // 右簇不瘪（2026-12-19 用户口径）：终端页没计数，免问白名单/AI 写/退出
    // 照样贴状态栏右端——推手挂在 .statusbar-right 容器上，不随成员缺席。
    const statusBarBox = await page.locator('.statusbar').boundingBox()
    const exitBox = await page.locator('.statusbar .exit').boundingBox()
    expect(statusBarBox).not.toBeNull()
    expect(exitBox).not.toBeNull()
    expect(statusBarBox!.x + statusBarBox!.width - exitBox!.x - exitBox!.width).toBeLessThan(12)

    // 切回收发页：计数组回来。
    await page.locator('.tabbar .tab', { hasText: '收发' }).click()
    await expect(counters).toBeVisible()
  })
})

test.describe('「+」菜单不承载终端页的连接段（职责分离）；键入回显照常（M0）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('SSH 启动页连着：「+」菜单里没有这页的连接段（摘要/表单都不在），键入回显照常；断开重连归页签连接点', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // SSH 启动页一上来就连（调试机是假件）：这页页签的连接点是绿的。
    const sshDot = page.locator('.tabbar .tab', { hasText: '终端 1' }).locator('.tab-dot')
    await expect(sshDot).toHaveClass(/tab-dot-open/, { timeout: 15_000 })

    // 菜单只管新建：这页的连接段（摘要/「修改（先断开）」）不在菜单里——
    // 断开/改配置归页签「⋯」的弹层（票 02）。菜单只有两项种类按钮。
    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    await expect(menu.getByRole('menuitem')).toHaveText(['收发页', '终端页'])
    await expect(menu.locator('.term-summary')).toHaveCount(0)
    await expect(menu.locator('.term-open')).toHaveCount(0)
    await expect(menu.locator('[data-panel-slot="receive"]')).toHaveCount(0)
    await expect(menu.locator('[data-panel-slot="send"]')).toHaveCount(0)
    await page.keyboard.press('Escape')

    // 键入回显照常（M0 路径零改动）：点终端把焦点拿回来，敲一行拿到调试机
    // 的回声。假调试机的输出通道只接第一条 SSH 会话（harness 注记）。
    await page.locator('.terminal-wrap').click()
    await page.keyboard.type('plus-typed')
    await page.keyboard.press('Enter')
    await expect.poll(async () => termRows(page), { timeout: 10_000 }).toContain('you typed it')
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

  test('两栏计数与核心计数同源：随收发增长、clear_counters 清零一起归零', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    await openSplit(page)

    // 计数随收发增长（两栏头上取核心 rx_count/tx_count；2026-12-19 用户口径
    // 起状态栏不再显计数，同源断言直接对两栏）。
    await page.locator('.send-text').fill('count-split')
    await page.locator('.send-button').click()
    await expect.poll(() => paneCount(page, '发').innerText(), { timeout: 10_000 }).not.toBe('0')
    await expect(paneCount(page, '收')).not.toHaveText('0')

    // 清零走现有 clear_counters（夹具走接口——状态栏不再有清零钮）：两栏一起归零。
    await callMethod(page, 'clear_counters', { page: 'gui:0' })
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

test.describe('「+」菜单开着时数据照常到（spec story 43，非模态的硬要求——票 config-popup/06）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('收发页菜单开着发送：Ctrl+Enter 键盘路径发出、帧日志照常进页，菜单全程不收', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // 重开菜单（夹具连接走接口，菜单全程没开过）：菜单开着不碍事——发送
    // 交互全程不碰它（页签栏豁免外点，键盘路径更收不动它）。
    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('menuitem')).toHaveText(['收发页', '终端页'])

    // 全程不碰页面体的 pointerdown：fill/focus/Ctrl+Enter 都是键盘路径，
    // 外点收层只认 pointerdown——边看数据边开菜单建页的直接动机（spec Further
    // Notes），数据照常发、照常到。
    await page.locator('.send-text').fill('plus-open-tick')
    await page.locator('.send-text').focus()
    await page.keyboard.press('Control+Enter')
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[TX][GBK]plus-open-tick')
    // 数据到齐时菜单还在：外点收起从未被触发。
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
  })
})

test.describe('「+」菜单开着时终端照常滚（spec story 43——票 config-popup/06）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('终端页菜单开着：假调试机每两秒报时照常进画面，菜单全程不收', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')
    await expect(page.locator('.tabbar .tab', { hasText: '终端 1' }).locator('.tab-dot')).toHaveClass(
      /tab-dot-open/,
      { timeout: 15_000 },
    )

    // 先等第一报落进画面、数出基准条数；再开菜单等下一报——「报时」条数在
    // 菜单开着期间增长，证明的是开菜单后数据照常到，不是开菜单前的旧账。
    await expect.poll(async () => termRows(page), { timeout: 20_000 }).toContain('报时')
    const beforeCount = ((await termRows(page)).match(/报时/g) ?? []).length

    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    await expect(menu).toBeVisible()
    await expect
      .poll(async () => ((await termRows(page)).match(/报时/g) ?? []).length, { timeout: 20_000 })
      .toBeGreaterThan(beforeCount)
    // 下一报进画面时菜单还在：全程没被收起（画面自己长，无人碰页面体）。
    await expect(menu).toBeVisible()
    await page.keyboard.press('Escape')
  })
})

test.describe('页签「⋯」的连接弹层（票 panel-create-draft/02：这一页的连接——开合、互斥、按键）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('「⋯」开合与互斥（弹层一次只开一个）：Esc/点外收、再点是开关；「＋ 新建连接」、卡头「⋯」、免问白名单与它两两互斥；切页签收', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    const more = page.locator('.tabbar .tab', { hasText: '收发 1' }).locator('.tab-conn')

    // 默认关；「⋯」是开关：开、再点收。
    await expect(page.locator('.conn-pop')).toHaveCount(0)
    await openConnPop(page, '收发 1')
    await expect(page.locator('.conn-pop')).toBeVisible()
    await more.click()
    await expect(page.locator('.conn-pop')).toHaveCount(0)

    // Esc 收（照面板的收起机制）。
    await openConnPop(page, '收发 1')
    await page.keyboard.press('Escape')
    await expect(page.locator('.conn-pop')).toHaveCount(0)

    // 点外收：状态栏的 pointerdown 算外点。
    await openConnPop(page, '收发 1')
    await page.locator('.statusbar').click()
    await expect(page.locator('.conn-pop')).toHaveCount(0)

    // 弹层里的点击不误关（面板同款语义）：点头部的药丸不算外点。
    await openConnPop(page, '收发 1')
    await page.locator('.conn-pop .conn-state').click()
    await expect(page.locator('.conn-pop')).toBeVisible()

    // 「+」互斥（双向）：⋯ 开着点「+」——⋯ 收、菜单开；菜单开着点「⋯」
    // ——菜单收、⋯ 开。
    await page.locator('.tab-add').click()
    await expect(page.locator('.conn-pop')).toHaveCount(0)
    await expect(page.locator('.tab-menu')).toBeVisible()
    await more.click()
    await expect(page.locator('.tab-menu')).toHaveCount(0)
    await expect(page.locator('.conn-pop')).toBeVisible()

    // 卡头「⋯」互斥（双向，票面「卡头「⋯」」那一枚）。
    await page.locator('.icon-more').click()
    await expect(page.locator('.conn-pop')).toHaveCount(0)
    await expect(page.locator('.sr-more-pop')).toBeVisible()
    await more.click()
    await expect(page.locator('.sr-more-pop')).toHaveCount(0)
    await expect(page.locator('.conn-pop')).toBeVisible()

    // 免问白名单互斥（双向）：它没有外点收层，互斥只能在打开那一拍显式做。
    await page.locator('.approval-exemptions-toggle').click()
    await expect(page.locator('.conn-pop')).toHaveCount(0)
    await expect(page.locator('.exemptions-popover')).toBeVisible()
    await more.click()
    await expect(page.locator('.exemptions-popover')).toHaveCount(0)
    await expect(page.locator('.conn-pop')).toBeVisible()

    // 切页签收：加一条页签点过去，弹层收起（拖动排序、× 关页不受影响是
    // tab-shell 的场景）。
    const fresh = await addTerminalTab(page)
    await fresh.click()
    await expect(page.locator('.conn-pop')).toHaveCount(0)
  })

  test('未连接的页：弹层里填参数点「连接」连上——头部药丸翻「已打开」、页签状态点翻绿', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    await openConnPop(page, '收发')
    const pop = page.locator('.conn-pop')
    // 未连接：头部灰药丸（页名当目标），脚部只有「连接」。
    await expect(pop.locator('.conn-state')).toHaveText(/已关闭/)
    await expect(pop.getByRole('button', { name: '断开连接' })).toHaveCount(0)
    await expect(pop.locator('.conn-toggle')).toHaveText('连接')
    // 设备从扫描清单里选（PTY 调试机由夹具补进扫描回答）。
    await pop.locator('.conn-device').click()
    await pop.locator('.device-option', { hasText: board.path }).click()
    await pop.locator('.conn-toggle').click()

    // 连接建立：页签变摘要、状态点翻绿；弹层里如实跟着走（头部翻「已打开」，
    // 脚部换「断开连接」）。
    await waitPageState(page, 'gui:0', 'open')
    await expect(page.locator('.tabbar .tab', { hasText: '收发 1' })).toBeVisible()
    await expect(page.locator('.tabbar .tab', { hasText: '收发 1' }).locator('.tab-dot')).toHaveClass(
      /tab-dot-open/,
    )
    await expect(pop.locator('.conn-state')).toHaveText(/已打开/)
    await expect(pop.locator('.conn-toggle')).toHaveText('断开连接')

    // Esc 收起，数据路照常（连接是页面的，弹层只是视图）。
    await page.keyboard.press('Escape')
    await page.locator('.send-text').fill('after-pop-closed')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]after-pop-closed')
  })

  test('已连接的收发页改波特率即重连：界面显式两步（第二步只带变了的那几样），PTY 回声照旧、记录文件续写不断', async ({ shell }) => {
    const { page, board, wire } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    // 接口连接（页面连接段在弹层里——夹具的连接路解耦于界面，票 01 的先例）。
    await connectSerial(page, board.path)
    // 两步 connect 的帧夹具从导航前就录着（页面自己的连接也在内），见 shell.wire。

    const dir = mkdtempSync(join(tmpdir(), 'dbg-e2e-connpop-'))
    try {
      // 开日志记录（2026-12-19 用户口径：图标 → 面板 → 填路径开始保存）。
      const target = join(dir, 'conn-pop.log')
      await vis(page, '.term-download').click()
      await vis(page, '.record-pop .record-live-path').fill(target)
      await vis(page, '.record-pop .record-live-start').click()
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)
      await expect(page.locator('.notice')).toContainText('记录中')

      // 发一句，等它落盘（记录文件的既有通路）。
      await page.locator('.send-text').fill('before')
      await page.locator('.send-button').click()
      await expect.poll(() => readFileSync(target, 'utf8')).toContain('[TX][GBK]before')

      // 弹层里改波特率：选完即按新值重连（核心对「只改参数、目标不变」不会
      // 自己重连——票 04，所以界面走显式两步）。
      const wireBefore = wire.length
      await openConnPop(page, '收发 1')
      await page.locator('.conn-pop .serial-baud').selectOption('9600')
      await waitPageState(page, 'gui:0', 'open')

      // 两步的帧如实（取这次改动之后发出的 connect）：第一步 open:false，
      // 第二步 open:true 且只带变了的那几样（波特率）——整份表单发过去会把
      // 另外四样盖回陈旧值（票 06）。
      const connects = wire.slice(wireBefore).filter((frame) => frame.method === 'connect')
      expect(
        connects.some((frame) => frame.params['open'] === false && frame.params['conn_type'] === undefined),
        '第一步应是纯断开（不带参数）',
      ).toBe(true)
      const last = connects.at(-1)
      expect(last).toBeDefined()
      expect(last!.params['open']).toBe(true)
      expect(last!.params['baud']).toBe(9600)
      expect(Object.keys(last!.params).sort()).toEqual(['baud', 'open', 'page'])

      // 弹层头部如实翻回「已打开」；改动标记已清（脚部只剩「断开连接」）。
      await expect(page.locator('.conn-pop .conn-state')).toHaveText(/已打开/)
      await expect(page.locator('.conn-pop').getByRole('button', { name: '按新参数重连' })).toHaveCount(0)

      // 收起弹层再发（点外收是弹层的既有语义，别拿发送的 pointerdown 考它）：
      // PTY 回声照旧收发，记录续写同一份文件（before 之后是 after，两行都在），
      // 图标还亮着、没弹「已停止记录」——核心对断开不关记录文件。
      await page.keyboard.press('Escape')
      await page.locator('.send-text').fill('after')
      await page.locator('.send-button').click()
      await expect.poll(() => readFileSync(target, 'utf8')).toContain('[TX][GBK]after')
      expect(readFileSync(target, 'utf8')).toContain('[TX][GBK]before')
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)
      await expect(page.locator('.notice')).not.toContainText('已停止记录')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('「断开连接」常在脚部：点了断开，状态点翻灰、药丸翻「已关闭」、脚部只剩「连接」', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    await openConnPop(page, '收发 1')
    const pop = page.locator('.conn-pop')
    // connectSerial 走本地接口直连，外壳对「已打开」的认知要等自己的事件/轮
    // 询到位——本地快总是先到，CI 的 runner 慢半拍：按钮还显「连接」时点击
    // 落下去走的是连接（表单是空的，连接原样保持），状态停在 open 等到超时
    // （2026-12-19 CI 三连挂的根因）。药丸与脚部按钮同一状态源，先等药丸
    // 如实再点，点的必然是「断开连接」。
    await expect(pop.locator('.conn-state')).toHaveText(/已打开/, { timeout: 15_000 })
    await pop.locator('.conn-toggle').click()
    // 断开偶尔慢过 expect.poll 的默认 5 秒（机器忙时 PTY 拆链要排队），放宽到 15 秒。
    await waitPageState(page, 'gui:0', 'closed', 15_000)
    await expect(page.locator('.tabbar .tab', { hasText: '收发' }).locator('.tab-dot')).toHaveClass(
      /tab-dot-closed/,
    )
    await expect(pop.locator('.conn-state')).toHaveText(/已关闭/)
    await expect(pop.locator('.conn-toggle')).toHaveText('连接')
    await expect(pop.getByRole('button', { name: '断开连接' })).toHaveCount(0)
  })

  test('非当前页也能开、能操作、不切页：终端 2 的弹层里选设备点「连接」，页签选中不动、它的状态点翻绿', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    // 加一条终端页（夹具建页不换选中——panel-create-draft/01 的先例）：
    // 「收发」仍是当前页签。
    const fresh = await addTerminalTab(page)
    await expect(page.locator('.tabbar .tab.tab-current')).toHaveText(/收发/)

    // 开它的弹层：头部是这页的名字，表单在场（没看过一眼的页面也有外壳——
    // 弹层开着时页面连接必在，不然「连接」会静默落空）。
    await fresh.locator('.tab-conn').click()
    const pop = page.locator('.conn-pop')
    await expect(pop.locator('.conn-pop-target')).not.toHaveText(/收发/)
    await expect(pop.locator('.term-mode')).toBeVisible()

    // 选 PTY 调试机、点「连接」：连接建立，当前页签纹丝不动。
    await pop.locator('.term-port').click()
    await pop.locator('.device-option', { hasText: board.path }).click()
    await pop.locator('.term-open').click()
    await waitPageState(page, 'gui:1', 'open')
    await expect(page.locator('.tabbar .tab.tab-current')).toHaveText(/收发/)
    await expect(fresh.locator('.tab-dot')).toHaveClass(/tab-dot-open/)
    await expect(pop.locator('.term-open')).toHaveText('断开连接')
    await page.keyboard.press('Escape')
  })

  test('弹层里的按键不越界：方向键不切页签、Enter 不选页签、Ctrl+Enter 不触发页面的发送', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // TCP Server 绑定即建立（机器无关的可靠连接，票 01 的先例）。
    await callMethod(page, 'connect', {
      page: 'gui:0',
      conn_type: 'tcp-server',
      open: true,
      host: '127.0.0.1',
      port: 25600,
    })
    await waitPageState(page, 'gui:0', 'open')

    await openConnPop(page, '收发 1')
    const portInput = page.locator('.conn-pop [name="tcp-listen-port"]')
    const current = page.locator('.tabbar .tab.tab-current')
    const before = await current.textContent()
    await portInput.click()

    // 方向键 / Enter / Ctrl+Enter 都在弹层里消化：页签选中不变、页面根的
    // Ctrl+Enter（发送）没被触发——portal 在 React 树上仍挂在本页下面，
    // 连接段根上把它拦住。（Space 在文本框里是打字本身，不在此列。）
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowLeft')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Control+Enter')
    await expect(current).toHaveText(before ?? '')
    await expect(page.locator('.notice')).toHaveCount(0)
  })

test.describe('页签「⋯」弹层的几何：靠右的页签钳在视口内（票 panel-create-draft/02）', () => {
  test.use({ viewport: { width: 900, height: 600 } })

  test('靠右的页签：弹层钳在视口内（宽 18rem，右缘不出窗）', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 多开几条页签把末条挤到右边（窄视口），一条一条来（等每条落定），
    // 开末条的弹层量几何。先等首启恢复的那条落定（外壳起一拍才收到清单）。
    await waitTabsSettled(page, 1)
    for (let i = 0; i < 3; i++) {
      const before = await page.locator('.tabbar .tab').count()
      await createPage(page, i % 2 === 0 ? '终端页' : '收发页')
      await expect(page.locator('.tabbar .tab')).toHaveCount(before + 1)
    }
    await expect(page.locator('.tabbar .tab')).toHaveCount(4)
    const lastTab = page.locator('.tabbar .tab').last()
    await lastTab.locator('.tab-conn').click()
    const pop = await page.locator('.conn-pop').boundingBox()
    const tabbar = await page.locator('.tabbar').boundingBox()
    const tab = await lastTab.boundingBox()
    expect(pop).not.toBeNull()
    expect(tabbar).not.toBeNull()
    expect(tab).not.toBeNull()
    // 挂在页签栏正下方；水平对齐末条页签、越界钳回视口（两侧各留 8px）。
    expect(pop!.y).toBeGreaterThanOrEqual(tabbar!.y + tabbar!.height - 1)
    expect(pop!.x).toBeLessThanOrEqual(tab!.x + tab!.width)
    expect(pop!.x + pop!.width).toBeLessThanOrEqual(900)
    expect(pop!.x).toBeGreaterThanOrEqual(0)
    // 页签栏自己不滚：末条页签完整可见（弹层开合不惊动页签栏）。
    expect(tab!.x + tab!.width).toBeLessThanOrEqual(900)
    await page.keyboard.press('Escape')
  })
})
})
