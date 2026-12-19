// 票 19 的场景。场景约定（docs/场景约定.md）：对齐清单（方案第 6 节）「标签壳」
// 段一条非纯外观要点 = 一条场景，名字贴清单原文。接口层的断言归接缝 1
// （crates/dbg-app/tests/tab_shell.rs），场景只断言界面上的表现。
// plus-direct-create/01：建页入口改回页签栏右端的「+」（两项种类菜单，点选直
// 建、建页与连接分离）——原「面板建页」的草稿场景改写为菜单流（菜单建页、
// Esc/点外无痕、键盘方向键、建页后 ⋯ 首连）。

import { expect, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callMethod, createPage, openPlusMenu, startServe, test, waitPageState } from './harness'

/** 标题恰好是这几个字的标签：标签块里还有个 ×，整块文本不是纯标题。 */
const tabOf = (page: Page, title: string) =>
  page.locator(`.tab:has(.tab-title:text-is("${title}"))`)

test.describe('「+」建页：点选直建，建页与连接分离（plus-direct-create/01）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('「+」点开两项菜单，点选即建页：新页签自动选中、菜单收起、页面未连接——首连走这页的「⋯」', async ({ shell }) => {
    const { page, ssh } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // ssh 启动页只有「终端 1」一条；「+」跟在这条页签后面。菜单两项：收发页、
    // 终端页；指令页不出现在菜单（迁移范围不含指令页）。
    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('menuitem')).toHaveText(['收发页', '终端页'])
    await expect(menu).not.toContainText('指令页')
    await expect(page.locator('.tabbar .tab')).toHaveCount(1)

    // 点选就新建：新页签「终端 2」出现并自动选中，菜单随手收起；页面未连接
    // （建页与连接分离）——状态点是灰的、页签维持页名。
    await menu.getByRole('menuitem', { name: '终端页' }).click()
    await expect(menu).toHaveCount(0)
    const created = page.locator('.tabbar .tab', { hasText: '终端 2' })
    await expect(created).toBeVisible()
    await expect(created).toHaveClass(/tab-current/)
    await expect(created.locator('.tab-dot')).toHaveClass(/tab-dot-closed/)

    // 首连两步（已接受的成本，spec 用户故事 4）：⋯ 弹层里填 SSH 凭据点连接。
    await created.locator('.tab-more').click()
    const pop = page.locator('.conn-pop')
    await expect(pop).toBeVisible()
    await pop.locator('.term-mode').selectOption('ssh')
    const [host = '', port = ''] = ssh!.target.split(':')
    await pop.locator('[name="ssh-host"]').fill(host)
    await pop.locator('[name="ssh-port"]').fill(port)
    await pop.locator('[name="ssh-user"]').fill('root')
    await pop.locator('[name="ssh-password"]').fill(ssh!.password)
    await pop.locator('.term-open').click()

    // 连接照参数建立（开连接是异步的）；连上后页签文本直接换成「类型 · 目标」
    // 摘要（config-popup/02），不再是「终端 2」。不认 id——场景只建过这一条，
    // 新页的 gui:N 顺着核心的清单走。
    await waitPageState(page, 'gui:1', 'open')
    await expect(page.locator('.tabbar .tab.tab-current .tab-title')).toContainText('SSH ·', {
      timeout: 15_000,
    })
    // 弹层里如实跟着走（头部翻「已打开」）；点外收起——弹层内的按键止于
    // 弹层（连接段根上的 stopPropagation），Esc 在焦点落弹层里时收不动，
    // 外点是明路。
    await expect(pop.locator('.term-state')).toHaveText(/已打开/)
    await page.locator('.statusbar').click()
    await expect(pop).toHaveCount(0)
  })

  test('Esc、点外收起菜单：不建页、无痕迹（菜单本来就是纯视图态）', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // Esc 收起：菜单没了，页签一条没多。
    await openPlusMenu(page)
    await expect(page.locator('.tab-menu')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.tab-menu')).toHaveCount(0)
    await expect(page.locator('.tabbar .tab')).toHaveCount(1)

    // 点外收起（状态栏）：同样不建页。
    await openPlusMenu(page)
    await expect(page.locator('.tab-menu')).toBeVisible()
    await page.locator('.statusbar').click()
    await expect(page.locator('.tab-menu')).toHaveCount(0)
    await expect(page.locator('.tabbar .tab')).toHaveCount(1)
  })

  test('方向键在两项间移动，Enter 建页（菜单的键盘语义，旧版 ui-polish2/04）', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    await openPlusMenu(page)
    // 加号上按方向键进菜单：Down 落第一项、Up 落最后一项。
    await page.locator('.tab-add').press('ArrowDown')
    await expect
      .poll(() => page.evaluate(() => (document.activeElement as HTMLElement).textContent))
      .toBe('收发页')
    await page.keyboard.press('ArrowDown')
    await expect
      .poll(() => page.evaluate(() => (document.activeElement as HTMLElement).textContent))
      .toBe('终端页')
    // 两项之间循环：再 Down 回到第一项，Up 又回末项。
    await page.keyboard.press('ArrowDown')
    await expect
      .poll(() => page.evaluate(() => (document.activeElement as HTMLElement).textContent))
      .toBe('收发页')
    await page.keyboard.press('ArrowUp')
    await expect
      .poll(() => page.evaluate(() => (document.activeElement as HTMLElement).textContent))
      .toBe('终端页')
    // 菜单里的方向键不串到页签栏的换页签（stopPropagation）：选中还是启动页
    // （ssh 启动页连着，页签文本是「SSH · …」摘要，config-popup/02）。
    await page.keyboard.press('ArrowLeft')
    await expect(page.locator('.tabbar .tab.tab-current')).toHaveText(/SSH ·/)

    // Enter 建页（聚焦项的原生激活；焦点停在「终端页」上）：建出「终端 2」
    // 并选中，菜单收起。
    await page.keyboard.press('Enter')
    await expect(page.locator('.tab-menu')).toHaveCount(0)
    await expect(tabOf(page, '终端 2')).toBeVisible()
    await expect(tabOf(page, '终端 2')).toHaveClass(/tab-current/)
    await expect(page.locator('.tabbar .tab')).toHaveCount(2)
  })
})

test.describe('关闭已连接的标签先弹确认；MCP 远程关闭不弹', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('关闭已连接的标签先弹确认；MCP 远程关闭不弹', async ({ shell }) => {
    const { page, ssh } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // SSH 启动页一上来就连（板子是假板子）：一条已连接的标签。连接后页签
    // 文本 =「类型 · 目标」摘要（config-popup/02），认准 SSH 那条。
    const connected = page.locator('.tabbar .tab', { hasText: 'SSH ·' })
    await expect(connected).toBeVisible()

    // 未连接直接关：新开一条不连的终端页（gui:1），点它的 × 不弹确认，标签直接没了。
    await createPage(page, '终端页')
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

    // 确认才断开并关。命名回收：终端页关光了，再开的一条叫回「终端 1」
    // （编号数回开头，不接着往下数）。
    await connected.locator('.tab-close').click()
    await confirm.getByRole('button', { name: '确认' }).click()
    await expect(connected).toHaveCount(0)

    // MCP 远程关闭不弹：新开一条终端页，界面经接口把它连上板子（表单归 21），
    // 等它到已打开，点 × 弹出确认，再经接口远程关页——标签直接移除，
    // 确认框从头到尾没替远程关闭弹过。
    await createPage(page, '终端页')
    // 经接口把它连上（gui:0）：连接后页签文本是摘要（config-popup/02），
    // 「终端 1」不再是页签文本——它刚被建页选中，按选中态认。
    const fresh = page.locator('.tabbar .tab.tab-current')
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

    // 默认两页（收发 1、终端 1）+ 面板加开一条收发页：三张页签。
    await createPage(page, '收发页')
    await expect(tabOf(page, '收发 2')).toBeVisible()
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发 1', '终端 1', '收发 2'])

    // 把「终端 1」拖到最前：标签次序变了，页面随之移动。
    await tabOf(page, '终端 1').dragTo(tabOf(page, '收发 1'))
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['终端 1', '收发 1', '收发 2'])

    // 再拖到末尾（落在收发 2 上）。
    await tabOf(page, '终端 1').dragTo(tabOf(page, '收发 2'))
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发 1', '收发 2', '终端 1'])
  })
})

test.describe('首次启动默认开收发页和终端页两个标签', () => {
  test('首次启动默认开收发页和终端页两个标签', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')
    // 空白设置 + 不带 CLI 启动页：装好就能用，默认两页（首签也带序号）。
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发 1', '终端 1'])
    await expect(tabOf(page, '收发 1')).toHaveClass(/tab-current/)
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
        await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发 1', '终端 1'])
        await tabOf(page, '终端 1').click()
        await expect(tabOf(page, '终端 1')).toHaveClass(/tab-current/)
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
        await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发 1', '终端 1'])
        await expect(tabOf(page, '终端 1')).toHaveClass(/tab-current/)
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

    // 关一条没连的标签：提示报出来（操作有反馈；建页的「已新建」提示随
    // 草稿流归 config-popup 的确认场景，这里只钉提示槽的机制）。
    await tabOf(page, '终端 1').locator('.tab-close').click()
    const notice = page.locator('.notice')
    await expect(notice).toBeVisible()
    await expect(notice).toContainText('已关闭')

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

    // 面板新开一条终端页（gui:1）：同一种类第二条，各有一套自己的状态。
    await createPage(page, '终端页')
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

    // 第一条：报时行先证流帧在进，键入 hi⏎ 得到板子回显。（第一条是 SSH
    // 启动页，一上来就连：页签文本是「SSH · …」摘要，config-popup/02。）
    await page.locator('.tabbar .tab', { hasText: 'SSH ·' }).click()
    await waitText('slot0-报时', firstScreen, '报时')
    // 点进终端画面再键入：点页签聚焦的是页签块（panel-create-draft/01 起夹具
    // 建页不换选中——旧流程「建页自动选中」顺带替这条场景触发了终端重聚焦，
    // 那是夹具的白捡，不是外壳的承诺；照人的动作点进画面，焦点才回终端）。
    // .terminal 是页面自己的宿主类，xterm 渲染层同名——按 xterm 根元素点。
    await page.locator('.page-slot').nth(0).locator('.terminal.xterm').click()
    await page.keyboard.type('hi')
    await page.keyboard.press('Enter')
    await waitText('slot0-回显', firstScreen, 'you typed it')

    // 第二条：另一个标签一套独立状态——第一条的回显没有串过来，第二条
    // 的画面是它自己的（空），不是第一条的影子。
    await tabOf(page, '终端 2').click()
    expect(await secondScreen.textContent()).not.toContain('you typed it')
    expect(await secondScreen.textContent()).not.toContain('报时')

    // 切回第一条（SSH 启动页连着，页签是「SSH · …」摘要，config-popup/02）：
    // 画面还在自己的槽里，没被第二条挤掉。
    await page.locator('.tabbar .tab', { hasText: 'SSH ·' }).click()
    await waitText('slot0-切回', firstScreen, 'you typed it')
  })
})

test.describe('把标签全部关掉，空壳不被拦', () => {
  test('把标签全部关掉不被拦，外壳显示空壳态', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 首次默认两页（收发 1、终端 1）都没连：逐个 × 直接关，没有确认框拦着。
    await tabOf(page, '收发 1').locator('.tab-close').click()
    await expect(tabOf(page, '收发 1')).toHaveCount(0)
    await tabOf(page, '终端 1').locator('.tab-close').click()
    await expect(page.locator('.tabbar .tab')).toHaveCount(0)
    await expect(page.locator('.confirm')).toHaveCount(0)

    // 空壳态：页面区说怎么开始。
    await expect(page.locator('.page-area')).toContainText('没有页面')

    // 加号跟页签走：页签关光了就退到最左（贴页签栏左内衬 8px）。
    const bar = await page.locator('.tabbar').boundingBox()
    const add = await page.locator('.tab-add').boundingBox()
    expect(bar).not.toBeNull()
    expect(add).not.toBeNull()
    expect(add!.x - bar!.x).toBeLessThanOrEqual(12)
  })
})

// 「+」菜单锚在加号正下方（CSS，plus-direct-create/01）：旧版加号菜单的视口
// 钳制场景随当年菜单退役一并退场（面板几何的钳制断言归 config-popup.spec 的
// 连接弹层场景）；菜单竖向的 max-height 钳制由 themeCss 的样式钉与人工核对管。
