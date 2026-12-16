// 票 config-popup/01 的场景。菜单栏与「页面设置」面板的骨架行为（spec
// Testing Decisions：新行为汇总一个场景文件；既有 e2e 只更新位置类断言）：
// 菜单栏在最顶、入口开关面板、Esc/外点收起、面板内点击不误关、面板开着切
// 页签内容跟随、建页出页签并选中、页签行无「+」、状态点跟随当前页连接三态。
// 连接表单本体归票 02，这里只钉骨架。

import { expect, type Page } from '@playwright/test'
import { test } from './harness'

/** 经菜单栏入口开「页面设置」面板。 */
const openPanel = (page: Page) => page.locator('.menubar-entry').click()

/** 等弹出微过渡播完再量几何（ui-polish2/04 的 100ms menu-in，tab-shell 先例）。 */
const settleAnimations = (page: Page) =>
  page.evaluate(() =>
    Promise.all(Array.from(document.getAnimations()).map((a) => a.finished.catch(() => {}))),
  )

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

    // 面板内点击不误关：外点收起的判定认容器，面板内（票 02 的输入、下拉）
    // 一律不算外点。占位文本不是交互件，点它不关面板。
    await panel.locator('.config-conn-empty').click()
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
})

test.describe('面板开着时切页签，内容跟着切', () => {
  test('面板开着切页签：面板不关，占位里的页面名跟着换（story 13 的骨架版）', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    await openPanel(page)
    const panel = page.locator('.config-panel')
    await expect(panel).toBeVisible()
    await expect(panel).toContainText('「收发」')

    // 切到终端页：外点收起豁免页签行——面板开着，内容跟着换（不用反复开关）。
    await page.locator('.tabbar .tab', { hasText: '终端' }).click()
    await expect(panel).toBeVisible()
    await expect(panel).toContainText('「终端」')
    await expect(panel).not.toContainText('「收发」')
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

    // SSH 启动页一上来就连（板子是假板子）：当前页已打开，状态点是绿的。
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
