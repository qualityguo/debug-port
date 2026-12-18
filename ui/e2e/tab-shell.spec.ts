// 票 19 的场景。场景约定（docs/场景约定.md）：对齐清单（方案第 6 节）「标签壳」
// 段一条非纯外观要点 = 一条场景，名字贴清单原文。接口层的断言归接缝 1
// （crates/dbg-app/tests/tab_shell.rs），场景只断言界面上的表现。

import { expect, type Page } from '@playwright/test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { callMethod, createPage, startServe, test, waitPageState } from './harness'

/** 标题恰好是这几个字的标签：标签块里还有个 ×，整块文本不是纯标题。 */
const tabOf = (page: Page, title: string) =>
  page.locator(`.tab:has(.tab-title:text-is("${title}"))`)

test.describe('面板建页：选种类进草稿，参数确认才建页（panel-create-draft/01）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('面板只管新建：打开默认展开收发页草稿（票 device-pop-cap/01），两枚种类 TAB 一换、下面的连接栏跟着刷新；点页签面板不跟；确认「新建并连接」建页并按参数连上', async ({ shell }) => {
    const { page, ssh } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // ssh 启动页只有「终端」一条；「＋ 新建连接」在页签栏右端（票
    // panel-create-draft/02，菜单栏退役）——读作新建入口。
    await page.locator('.tab-new').click()
    const panel = page.locator('.config-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByRole('button', { name: '收发页' })).toBeVisible()
    await expect(panel.getByRole('button', { name: '终端页' })).toBeVisible()
    await expect(page.locator('.tabbar .tab')).toHaveCount(1)

    // 打开默认就是展开的收发页草稿（票 device-pop-cap/01：返回按钮与中性
    // 提示撤场；面板只管新建，不冒当前页的连接段——职责分离，草稿不跟页签走）。
    await expect(panel.locator('[data-draft-kind="send_receive"]')).toBeVisible()
    await expect(panel.getByRole('button', { name: '收发页' })).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.locator('.term-summary')).toHaveCount(0)
    await expect(panel.locator('.conn-type')).toBeVisible()

    // 点「终端页」不建页：页签还是一条，两枚 TAB 原地不动（选中的按压态
    // 亮出、另一枚不亮），下面的连接栏换成新建终端页的草稿。串口默认
    // 没选设备：确认按钮置灰。
    await panel.getByRole('button', { name: '终端页' }).click()
    await expect(page.locator('.tabbar .tab')).toHaveCount(1)
    await expect(panel.locator('[data-draft-kind="terminal"]')).toBeVisible()
    await expect(panel.getByRole('button', { name: '收发页' })).toHaveAttribute('aria-pressed', 'false')
    await expect(panel.getByRole('button', { name: '终端页' })).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.locator('.term-mode')).toBeVisible()
    await expect(panel.getByRole('button', { name: '新建并连接' })).toBeDisabled()

    // 换一枚（双页 TAB）：连接栏跟着刷新——草稿换成新建收发页的（类型下拉
    // 四格在场），按压态跟着换，上面原地不动。
    await panel.getByRole('button', { name: '收发页' }).click()
    await expect(panel.locator('[data-draft-kind="send_receive"]')).toBeVisible()
    await expect(panel.locator('.conn-type')).toBeVisible()
    await expect(panel.locator('[data-draft-kind="terminal"]')).toHaveCount(0)
    await expect(panel.getByRole('button', { name: '收发页' })).toHaveAttribute('aria-pressed', 'true')
    await expect(panel.getByRole('button', { name: '终端页' })).toHaveAttribute('aria-pressed', 'false')

    // 点页签，面板不跟（职责分离）：草稿原地留着，页签选中照常换（ssh 启动
    // 页只有一条终端——借接口加一条不连的收发页来点）。
    await callMethod(page, 'new_page', { plugin: 'send_receive' })
    await expect(page.locator('.tabbar .tab', { hasText: '收发' })).toBeVisible()
    await page.locator('.tabbar .tab', { hasText: '收发' }).click()
    await expect(page.locator('.tabbar .tab', { hasText: '收发' })).toHaveClass(/tab-current/)
    await expect(panel).toBeVisible()
    await expect(panel.locator('[data-draft-kind="send_receive"]')).toBeVisible()
    await expect(panel.getByRole('button', { name: '收发页' })).toHaveAttribute('aria-pressed', 'true')

    // 草稿确认：SSH 到假调试机——填凭据点「新建并连接」，新页签「终端 2」
    // 出现并自动选中，面板随手收起（建完即用），连接照草稿参数建立。
    await panel.getByRole('button', { name: '终端页' }).click()
    await panel.locator('.term-mode').selectOption('ssh')
    const [host = '', port = ''] = ssh!.target.split(':')
    await panel.locator('[name="ssh-host"]').fill(host)
    await panel.locator('[name="ssh-port"]').fill(port)
    await panel.locator('[name="ssh-user"]').fill('root')
    await panel.locator('[name="ssh-password"]').fill(ssh!.password)
    await panel.getByRole('button', { name: '新建并连接' }).click()
    const created = page.locator('.tabbar .tab', { hasText: '终端 2' })
    await expect(created).toBeVisible()
    await expect(created).toHaveClass(/tab-current/)
    await expect(page.locator('.config-panel')).toHaveCount(0)

    // 连接照参数建立（开连接是异步的）；连上后页签文本直接换成「类型 · 目标」
    // 摘要（config-popup/02），不再是「终端 2」。不认 id——场景里借接口加过
    // 一条页签，新页的 gui:N 顺着核心的清单走。
    await expect(page.locator('.tabbar .tab.tab-current .tab-title')).toContainText('SSH ·', {
      timeout: 15_000,
    })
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

    // 确认才断开并关。命名计数不回收：再开的终端页叫终端 3（旧版 add_page 语义）。
    await connected.locator('.tab-close').click()
    await confirm.getByRole('button', { name: '确认' }).click()
    await expect(connected).toHaveCount(0)

    // MCP 远程关闭不弹：新开一条终端页，界面经接口把它连上板子（表单归 21），
    // 等它到已打开，点 × 弹出确认，再经接口远程关页——标签直接移除，
    // 确认框从头到尾没替远程关闭弹过。
    await createPage(page, '终端页')
    // 经接口把它连上（gui:0）：连接后页签文本是摘要（config-popup/02），
    // 「终端 3」不再是页签文本——它刚被建页选中，按选中态认。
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

    // 默认两页 + 面板加开一条收发页：三张页签。
    await createPage(page, '收发页')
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

    // 关一条没连的标签：提示报出来（操作有反馈；建页的「已新建」提示随
    // 草稿流归 config-popup 的确认场景，这里只钉提示槽的机制）。
    await tabOf(page, '终端').locator('.tab-close').click()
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

// 加号种类菜单钳制在视口内的场景随菜单退役（config-popup/01）：面板的
// 锚点/右对齐/视口钳制几何归 config-popup.spec.ts 同款场景。
