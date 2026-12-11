// 票 19 的场景。场景约定（docs/场景约定.md）：对齐清单（方案第 6 节）「标签壳」
// 段一条非纯外观要点 = 一条场景，名字贴清单原文。接口层的断言归接缝 1
// （crates/dbg-app/tests/tab_shell.rs），场景只断言界面上的表现。

import { expect, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callMethod, startServe, test, waitPageState } from './harness'

/** 标题恰好是这几个字的标签：标签块里还有个 ×，整块文本不是纯标题。 */
const tabOf = (page: Page, title: string) =>
  page.locator(`.tab:has(.tab-title:text-is("${title}"))`)

test.describe('加号新建，弹出页面种类菜单', () => {
  test('加号新建，弹出页面种类菜单，点选后标签按核心命名出现', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 菜单两项：收发页、终端页；指令页不出现在菜单（迁移范围不含指令页）。
    await page.locator('.tab-add').click()
    const menu = page.locator('.tab-menu')
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('menuitem')).toHaveText(['收发页', '终端页'])
    await expect(menu).not.toContainText('指令页')

    // 点选就新建：首次默认两页占了「收发」「终端」，新终端页叫终端 2。
    await menu.getByRole('menuitem', { name: '终端页' }).click()
    await expect(menu).toBeHidden()
    await expect(page.locator('.tabbar .tab', { hasText: '终端 2' })).toBeVisible()

    // 同种类再开一条：叫收发 2（票 18 的冒烟场景借接口开过收发页，那是没有
    // 加号时的办法；这里走的是加号本身）。
    await page.locator('.tab-add').click()
    await page.locator('.tab-menu').getByRole('menuitem', { name: '收发页' }).click()
    await expect(page.locator('.tabbar .tab', { hasText: '收发 2' })).toBeVisible()
    // 标签的次序就是页面的次序：新建的接在后面。
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText([
      '收发',
      '终端',
      '终端 2',
      '收发 2',
    ])
  })
})

test.describe('关闭已连接的标签先弹确认；MCP 远程关闭不弹', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('关闭已连接的标签先弹确认；MCP 远程关闭不弹', async ({ shell }) => {
    const { page, ssh } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // SSH 启动页一上来就连（板子是假板子）：一条已连接的标签。
    const connected = tabOf(page, '终端')
    await expect(connected).toBeVisible()

    // 未连接直接关：新开一条不连的终端页（gui:1），点它的 × 不弹确认，标签直接没了。
    await page.locator('.tab-add').click()
    await page.locator('.tab-menu').getByRole('menuitem', { name: '终端页' }).click()
    const idle = page.locator('.tabbar .tab', { hasText: '终端 2' })
    await expect(idle).toBeVisible()
    await idle.locator('.tab-close').click()
    await expect(idle).toHaveCount(0)
    await expect(page.locator('.confirm')).toHaveCount(0)

    // 已连接先弹确认：点 × 弹确认，取消不动。
    await connected.locator('.tab-close').click()
    const confirm = page.locator('.confirm')
    await expect(confirm).toBeVisible()
    await expect(confirm).toContainText('该标签的连接尚未断开，确认关闭？')
    await confirm.getByRole('button', { name: '取消' }).click()
    await expect(confirm).toBeHidden()
    await expect(connected).toBeVisible()

    // 确认才断开并关。命名计数不回收：再开的终端页叫终端 3（旧版 add_page 语义）。
    await connected.locator('.tab-close').click()
    await confirm.getByRole('button', { name: '确认' }).click()
    await expect(connected).toHaveCount(0)

    // MCP 远程关闭不弹：新开一条终端页，界面经接口把它连上板子（表单归 21），
    // 等它到已打开，点 × 弹出确认，再经接口远程关页——标签直接移除，
    // 确认框从头到尾没替远程关闭弹过。
    await page.locator('.tab-add').click()
    await page.locator('.tab-menu').getByRole('menuitem', { name: '终端页' }).click()
    const fresh = page.locator('.tabbar .tab', { hasText: '终端 3' })
    await expect(fresh).toBeVisible()
    await callMethod(page, 'connect', {
      page: 'gui:0',
      conn_type: 'ssh',
      host: ssh?.target.split(':')[0],
      port: Number(ssh?.target.split(':')[1]),
      user: 'root',
      password: ssh?.password,
    })
    await waitPageState(page, 'gui:0', 'open')
    await fresh.locator('.tab-close').click()
    await expect(page.locator('.confirm')).toBeVisible()
    // 远程关闭：不经过外壳的确认框，事件到了标签就没了；开着确认框也自己收起。
    await callMethod(page, 'close_page', { page: 'gui:0' })
    await expect(fresh).toHaveCount(0)
    await expect(page.locator('.confirm')).toHaveCount(0)
  })
})

test.describe('标签可拖动排序', () => {
  test('标签可拖动排序，页面随标签移动', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 默认两页 + 加开一条收发页：三张标签。
    await page.locator('.tab-add').click()
    await page.locator('.tab-menu').getByRole('menuitem', { name: '收发页' }).click()
    await expect(tabOf(page, '收发 2')).toBeVisible()
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发', '终端', '收发 2'])

    // 把「终端」拖到最前：标签次序变了，页面随之移动。
    await tabOf(page, '终端').dragTo(tabOf(page, '收发'))
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['终端', '收发', '收发 2'])

    // 再拖到末尾（落在收发 2 上）。
    await tabOf(page, '终端').dragTo(tabOf(page, '收发 2'))
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发', '收发 2', '终端'])
  })
})

test.describe('首次启动默认开收发页和终端页两个标签', () => {
  test('首次启动默认开收发页和终端页两个标签', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')
    // 空白设置 + 不带 CLI 启动页：装好就能用，默认两页。
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发', '终端'])
    await expect(tabOf(page, '收发')).toHaveClass(/tab-current/)
  })
})

test.describe('重启恢复上次的标签、标题和当前选中项', () => {
  test('重启恢复上次的标签、标题和当前选中项', async ({ page }) => {
    const work = mkdtempSync(join(tmpdir(), 'dbg-e2e-restore-'))
    const configDir = join(work, 'config')
    try {
      // 第一回：首启默认两页；选中「终端」，外壳把清单和选中写回设置。
      const first = await startServe({
        configDir,
        instanceDir: join(work, 'instances-a'),
        startup: { kind: 'plain' },
      })
      try {
        await page.goto(first.url)
        await expect(page.locator('.status')).toHaveText('已连接')
        await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发', '终端'])
        await tabOf(page, '终端').click()
        await expect(tabOf(page, '终端')).toHaveClass(/tab-current/)
        // 写回落盘才走（写回时机在外壳，轮设置文件等它）。
        await expect
          .poll(async () => {
            try {
              return readFileSync(join(configDir, 'debug-port', 'settings.json'), 'utf8')
            } catch {
              return ''
            }
          })
          .toContain('"current": 1')
      } finally {
        await first.stop()
      }

      // 第二回：新实例、同一份设置目录。页面归核心按 keys/titles 重建
      // （ADR 0002），选中项由外壳按存下的 current 落。
      const second = await startServe({
        configDir,
        instanceDir: join(work, 'instances-b'),
        startup: { kind: 'plain' },
      })
      try {
        await page.goto(second.url)
        await expect(page.locator('.status')).toHaveText('已连接')
        await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发', '终端'])
        await expect(tabOf(page, '终端')).toHaveClass(/tab-current/)
      } finally {
        await second.stop()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})

test.describe('状态栏临时提示', () => {
  test('状态栏临时提示：操作有反馈，几秒后自己消失', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 新建一条收发页（默认两页占了收发，新的是收发 2）：提示报出来。
    await page.locator('.tab-add').click()
    await page.locator('.tab-menu').getByRole('menuitem', { name: '收发页' }).click()
    const notice = page.locator('.notice')
    await expect(notice).toBeVisible()
    await expect(notice).toContainText('收发 2')

    // 到点自己消失（提示槽默认 3000 毫秒），不挡视线。
    await expect(notice).toBeHidden({ timeout: 6000 })
  })
})

test.describe('同一种页面种类可以开多个，每个标签一套独立状态', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('同一种页面种类可以开多个，每个标签一套独立状态', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')
    // 票面笔记说用两个收发页各连不同目标——收发页的连接切换是票 20 的表单，
    // 接口上还没有模式开关；假板子的板子输出又只走先开的那个会话
    // （SshTestServer 的板子通道只接第一条），所以这里用两条终端页断言
    // 多开与互不串扰，各自独立的连接归接缝 1 与后面的票。
    const consoleLog: string[] = []
    const stamp = () => new Date().toISOString().slice(11, 23)
    page.on('console', (message) => consoleLog.push(`${stamp()} ${message.text()}`))
    page.on('websocket', (ws) => {
      consoleLog.push(`${stamp()} WS-OPEN ${ws.url()}`)
      ws.on('close', () => consoleLog.push(`${stamp()} WS-CLOSE ${ws.url()}`))
    })

    // 加号新开一条终端页（gui:1）：同一种类第二条，各有一套自己的状态。
    await page.locator('.tab-add').click()
    await page.locator('.tab-menu').getByRole('menuitem', { name: '终端页' }).click()
    await expect(tabOf(page, '终端 2')).toBeVisible()

    const firstScreen = page.locator('.page-slot').nth(0).locator('.xterm-rows')
    const secondScreen = page.locator('.page-slot').nth(1).locator('.xterm-rows')
    const waitText = async (tag: string, screen: ReturnType<Page['locator']>, want: string) => {
      try {
        await expect.poll(async () => screen.textContent(), { timeout: 15_000 }).toContain(want)
      } catch (error) {
        const status = await page.evaluate(() => document.querySelector('.status')?.textContent)
        throw new Error(
          `侦查[${tag}] 等「${want}」失败\n状态栏=${status}\nWS 日志：\n${consoleLog.join('\n')}`,
          { cause: error },
        )
      }
    }

    // 第一条：报时行先证流帧在进，键入 hi⏎ 得到板子回显。
    await tabOf(page, '终端').click()
    await waitText('slot0-报时', firstScreen, '报时')
    await page.keyboard.type('hi')
    await page.keyboard.press('Enter')
    await waitText('slot0-回显', firstScreen, 'you typed it')

    // 第二条：另一个标签一套独立状态——第一条的回显没有串过来，第二条
    // 的画面是它自己的（空），不是第一条的影子。
    await tabOf(page, '终端 2').click()
    expect(await secondScreen.textContent()).not.toContain('you typed it')
    expect(await secondScreen.textContent()).not.toContain('报时')

    // 切回第一条：画面还在自己的槽里，没被第二条挤掉。
    await tabOf(page, '终端').click()
    await waitText('slot0-切回', firstScreen, 'you typed it')
  })
})

test.describe('把标签全部关掉，空壳不被拦', () => {
  test('把标签全部关掉不被拦，外壳显示空壳态', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 首次默认两页都没连：逐个 × 直接关，没有确认框拦着。
    await tabOf(page, '收发').locator('.tab-close').click()
    await expect(tabOf(page, '收发')).toHaveCount(0)
    await tabOf(page, '终端').locator('.tab-close').click()
    await expect(page.locator('.tabbar .tab')).toHaveCount(0)
    await expect(page.locator('.confirm')).toHaveCount(0)

    // 空壳态：页面区说怎么开始。
    await expect(page.locator('.page-area')).toContainText('没有页面')
  })
})

test.describe('加号菜单钳制在视口内（验收修复：原先落在静态位置，可能探出窗口顶）', () => {
  // 小视口让回归有意义：菜单再想往上/往下探就看得见。
  test.use({ viewport: { width: 480, height: 320 } })

  test('点加号，种类菜单整块落在视口内：不越过窗口顶或底', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    await page.locator('.tab-add').click()
    const menu = page.locator('.tab-menu')
    await expect(menu).toBeVisible()

    // 弹出有微过渡（ui-polish2/04，100ms 淡入加下落）：等动画播完再量几何，
    // 否则 boundingBox 量到的是还在下落半路的菜单位置。
    await page.evaluate(() =>
      Promise.all(Array.from(document.getAnimations()).map((a) => a.finished.catch(() => {}))),
    )
    const box = await menu.boundingBox()
    expect(box).not.toBeNull()
    const viewport = page.viewportSize()
    expect(viewport).not.toBeNull()
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport!.height)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport!.width)

    // 验收反馈第二刀：菜单要跟着加号走，不是贴窗口右缘——菜单左缘与加号左缘对齐（±2px）。
    const add = await page.locator('.tab-add').boundingBox()
    expect(add).not.toBeNull()
    expect(Math.abs(box!.x - add!.x)).toBeLessThanOrEqual(2)
    expect(box!.y).toBeGreaterThanOrEqual(add!.y + add!.height - 1)

    // 验收反馈第三刀：壳只有加号宽，菜单曾被收缩到文字竖排——每个菜单项单行不折行。
    const heights = await menu.locator('button').evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().height))
    for (const h of heights) expect(h).toBeLessThan(40)
  })
})
