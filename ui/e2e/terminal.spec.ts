// 票 21 的场景。场景约定（docs/场景约定.md）：对齐清单里一条非纯外观要点 =
// 一条场景，名字贴清单原文；键位映射、粘贴换算这类纯逻辑在 vitest
// （terminalForm.test.ts / termGrid.test.ts），这里只跑真浏览器才作数的。
// 板子那一头是假板子（--echo-keys 把控制键回显成可读名字、--demo-ansi/demo
// 重放 ANSI 演示、lines N / top / cat 三条命令），启动页的连接在开壳前就建立，
// 晚到的外壳不回放早前的字节流，所以每条场景先等「报时」证明流帧在进，
// 要看的内容都用敲进去的标记或命令现场造出来。

import { expect, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { openPanel, test } from './harness'
import type { Shell } from './harness'

const rowsText = async (shell: Shell): Promise<string> =>
  (await shell.page.locator('.xterm-rows').textContent()) ?? ''

const count = (text: string, needle: string): number => text.split(needle).length - 1

/** 面板里的控件（config-popup/02）：连接段挂「页面设置」面板，跟当前页走。 */
const panel = (page: Page) => page.locator('#config-panel')

/** 等流帧在进：报时行每两秒来一条，看见它才知道终端是活的。 */
async function waitLive(shell: Shell): Promise<void> {
  await expect(shell.page.locator('.status')).toHaveText('已连接')
  await expect.poll(async () => rowsText(shell), { timeout: 20_000 }).toContain('报时')
}

/** 等页面连接到「已打开」（连接摘要的药丸在面板里，config-popup/02）。 */
async function waitOpen(shell: Shell): Promise<void> {
  await expect(shell.page.locator('.status')).toHaveText('已连接')
  await openPanel(shell.page)
  await expect(panel(shell.page).locator('.term-state')).toHaveText('已打开', { timeout: 20_000 })
}

/** 敲一行命令（换行用回车发）。 */
async function typeLine(shell: Shell, text: string): Promise<void> {
  await shell.page.keyboard.type(text)
  await shell.page.keyboard.press('Enter')
}

/** 视口里终端画面的行数与最后一行的内容（行列同步的场景用）。 */
async function rowGrid(shell: Shell): Promise<{ count: number; last: string }> {
  const children = shell.page.locator('.xterm-rows > div')
  const rowCount = await children.count()
  const last = ((await children.last().textContent()) ?? '').trim()
  return { count: rowCount, last }
}

async function grantClipboard(page: Page): Promise<void> {
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
}

/** AI 外壳的一嘴（intent.spec.ts 同款）：Node 侧开一条不带 Origin 的 WebSocket
 *  就是 AI，调一个本地接口方法，等带着 id 的回答；连接刚好失败返回 not-ok，
 *  交给 expect.poll 去重试。二进制流帧不是 JSON，跳过。 */
function aiCall(
  url: string,
  method: string,
  params: Record<string, unknown>,
): Promise<{ ok: boolean; error: string | null }> {
  const host = new URL(url).host
  const token = url.split('#')[1] ?? ''
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://${host}/ws?token=${token}`)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }))
    ws.onmessage = (event) => {
      if (typeof event.data !== 'string') return
      const message = JSON.parse(event.data) as {
        id?: number
        ok?: boolean
        error?: string | null
      }
      if (message.id === 1) {
        resolve({ ok: message.ok === true, error: message.error ?? null })
        ws.close()
      }
    }
    ws.onerror = () => resolve({ ok: false, error: '接口连不上' })
  })
}

/** 带 intent 的 send（审批门必问，后台 ws 轮询逐条放行——intent.spec.ts 同款）。 */
const send = (url: string, intent: string) =>
  aiCall(url, 'send', { page: 'gui:0', text: 'ls', hex: null, append_newline: true, intent })

function autoApprove(url: string) {
  const host = new URL(url).host
  const token = url.split('#')[1] ?? ''
  const ws = new WebSocket(`ws://${host}/ws?token=${token}`)
  let nextId = 1
  const call = (method: string, params: Record<string, unknown>) =>
    ws.send(JSON.stringify({ id: nextId++, method, params }))
  ws.onopen = () => {
    const timer = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) {
        clearInterval(timer)
        return
      }
      call('list_pending_approvals', {})
    }, 100)
  }
  ws.onmessage = (event) => {
    if (typeof event.data !== 'string') return
    const message = JSON.parse(event.data) as {
      result?: { requests?: Array<{ request: number }> }
    }
    for (const each of message.result?.requests ?? []) {
      call('resolve_approval', { request: each.request, choice: 'allow-once' })
    }
  }
  return { close: () => ws.close() }
}

test.describe('终端页：连接表单双模式', () => {
  test.use({ startup: { kind: 'serial' } })

  test('连接表单双模式：串口模式（参数与收发页一致）与 SSH 模式（主机/端口/用户/密码，密码密文显示，默认 127.0.0.1 / 22 / root / 空）', async ({
    shell,
  }) => {
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    // 连接段在面板里（config-popup/02）：串口模式——端口下拉（枚举来自本机
    // 串口列表，空机器上是占位项）加五参数行。
    await openPanel(shell.page)
    await expect(panel(shell.page).locator('.term-mode')).toHaveValue('serial')
    await expect(panel(shell.page).locator('.term-port')).toBeVisible()
    await expect(panel(shell.page).locator('label.term-row', { hasText: '波特率' }).locator('select')).toHaveValue('115200')
    await expect(panel(shell.page).locator('label.term-row', { hasText: '数据位' }).locator('select')).toHaveValue('8')
    await expect(panel(shell.page).locator('label.term-row', { hasText: '停止位' }).locator('select')).toHaveValue('1')
    await expect(panel(shell.page).locator('label.term-row', { hasText: '校验位' }).locator('select')).toHaveValue('none')
    await expect(panel(shell.page).locator('label.term-row', { hasText: '流控' }).locator('select')).toHaveValue('none')
    // 切到 SSH：四行凭据，密码密文。
    await panel(shell.page).locator('.term-mode').selectOption('ssh')
    await expect(panel(shell.page).locator('label.term-row', { hasText: '主机' }).locator('input')).toHaveValue('127.0.0.1')
    await expect(panel(shell.page).locator('label.term-row', { hasText: '端口' }).locator('input')).toHaveValue('22')
    await expect(panel(shell.page).locator('label.term-row', { hasText: '用户' }).locator('input')).toHaveValue('root')
    const password = panel(shell.page).locator('label.term-row', { hasText: '密码' }).locator('input')
    await expect(password).toHaveValue('')
    expect(await password.getAttribute('type')).toBe('password')
  })

  test('未连接显示空态提示', async ({ shell }) => {
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    const empty = shell.page.locator('.terminal-empty')
    await expect(empty).toBeVisible()
    await expect(empty).toContainText('未连接')
    await expect(empty).toContainText('串口 / SSH')
  })
})

test.describe('终端页：SSH 记忆', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('SSH 记忆：记住主机、端口、用户，密码不落盘', async ({ shell }) => {
    // 启动页带着凭据连上了：记忆已经写回设置。连接态表单收起成摘要
    // （ui-polish2/03），点「修改（先断开）」展开表单再看记忆值。
    await waitOpen(shell)
    await panel(shell.page).locator('.term-open').click()
    await expect(panel(shell.page).locator('.term-state')).toHaveText('已关闭', { timeout: 10_000 })
    const host = panel(shell.page).locator('label.term-row', { hasText: '主机' }).locator('input')
    const user = panel(shell.page).locator('label.term-row', { hasText: '用户' }).locator('input')
    await expect(host).toHaveValue('127.0.0.1')
    await expect(user).toHaveValue('root')

    // 设置文件里是这套凭据，端口号是板子那个端口，密码一个字都不在。
    const path = join(shell.configDir, 'debug-port', 'settings.json')
    const settings = JSON.parse(readFileSync(path, 'utf8')) as {
      terminal: { ssh_host: string; ssh_port: number; ssh_user: string }
    }
    expect(settings.terminal.ssh_host).toBe('127.0.0.1')
    expect(settings.terminal.ssh_port).toBe(Number(shell.boardAddr?.split(':').at(-1)))
    expect(settings.terminal.ssh_user).toBe('root')

    // 刷新（一个新外壳）：读回设置，表单还是这套。密码不在文件里，「secret」
    // 全文都搜不到。
    const raw = readFileSync(path, 'utf8')
    expect(raw).not.toContain('secret')
    await shell.page.reload()
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    // 面板默认关（config-popup/02），reload 后重开再读凭据行。
    await openPanel(shell.page)
    await expect(host).toHaveValue('127.0.0.1')
    await expect(panel(shell.page).locator('label.term-row', { hasText: '端口' }).locator('input')).toHaveValue(
      String(settings.terminal.ssh_port),
    )
    await expect(user).toHaveValue('root')
  })
})

test.describe('终端页：连接语义', () => {
  // 拒收密码的假板子：启动页一上来就连，握不上手（理由照实写进页面信息）。
  test.use({ startup: { kind: 'ssh', rejectPasswords: true } })

  test('认证失败得到提示并回已关闭', async ({ shell }) => {
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    // 拒收密码的板子在临时端口上：把主机端口填成它，密码故意填错（连接段
    // 在面板里，config-popup/02）。
    await openPanel(shell.page)
    await panel(shell.page)
      .locator('label.term-row', { hasText: '端口' })
      .locator('input')
      .fill(String(shell.boardAddr?.split(':').at(-1)))
    await panel(shell.page).locator('label.term-row', { hasText: '密码' }).locator('input').fill('nope')
    await panel(shell.page).locator('.term-open').click()
    // 错误提示先到（3 秒后自动消失），页面回已关闭、原因如实亮出来。
    await expect(shell.page.locator('.notice')).toContainText('认证失败', { timeout: 10_000 })
    await expect(panel(shell.page).locator('.term-state')).toHaveText('已关闭')
    await expect(panel(shell.page).locator('.term-reason')).toContainText('认证失败')
  })
})

test.describe('终端页：连接语义（远端断开）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('远端断开得到提示并回已关闭', async ({ shell }) => {
    await waitOpen(shell)
    shell.killBoard()
    // 核心发现远端断了，页面回已关闭；状态栏提示说清原因（按秒轮询看见）。
    await expect(shell.page.locator('.notice')).toContainText('远程主机关闭了连接', { timeout: 10_000 })
    await expect(panel(shell.page).locator('.term-state')).toHaveText('已关闭')
  })
})

test.describe('终端页：逐键与快捷键', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('逐键发送：每键即发，方向键与 F1–F4、Ctrl 加字母发对应字节', async ({ shell }) => {
    await waitLive(shell)
    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'F1', 'F2', 'F3', 'F4']) {
      await shell.page.keyboard.press(key)
    }
    await shell.page.keyboard.press('Control+a')
    await expect
      .poll(async () => rowsText(shell), { timeout: 10_000 })
      .toContain('[UP][DOWN][RIGHT][LEFT][F1][F2][F3][F4]^A')
  })

  test('Tab 和 Shift+Tab 送到板子、不被焦点导航吃掉', async ({ shell }) => {
    await waitLive(shell)
    await shell.page.keyboard.press('Tab')
    await shell.page.keyboard.press('Shift+Tab')
    await expect.poll(async () => rowsText(shell), { timeout: 10_000 }).toContain('[TAB][SHIFT-TAB]')
    // 焦点没被导航走：活动的还是 xterm 的键入 textarea，接着键入照常到板子。
    expect(await shell.page.evaluate(() => document.activeElement?.className)).toContain(
      'xterm-helper-textarea',
    )
    await typeLine(shell, 'hi')
    await expect.poll(async () => rowsText(shell), { timeout: 10_000 }).toContain('you typed it')
  })

  test('粘贴与复制：Ctrl+V 粘贴时换行统一转回车', async ({ shell }) => {
    await waitLive(shell)
    await grantClipboard(shell.page)
    const executed = async (): Promise<number> => count(await rowsText(shell), 'you typed it')
    const baseline = await executed()
    // 两行文本一次粘进去：第一个换行转成回车，第一条命令当场执行；
    // 第二条留在提示符上，敲回车才执行——正是「换行统一转回车」的字节行为。
    await shell.page.evaluate(() => navigator.clipboard.writeText('ls\r\npwd'))
    await shell.page.keyboard.press('Control+v')
    await expect.poll(async () => executed(), { timeout: 10_000 }).toBe(baseline + 1)
    await shell.page.keyboard.press('Enter')
    await expect.poll(async () => executed(), { timeout: 10_000 }).toBe(baseline + 2)
  })

  test('Ctrl+Shift+C 复制选中的内容', async ({ shell }) => {
    await waitLive(shell)
    await grantClipboard(shell.page)
    await typeLine(shell, 'selectme')
    await expect.poll(async () => rowsText(shell), { timeout: 10_000 }).toContain('selectme')
    // 双击选中那个词：xterm 的文字在 span 里，坐标按格子宽度算准了点。
    const word = shell.page.locator('.xterm-rows span', { hasText: 'selectme' }).first()
    const line = (await word.textContent()) ?? ''
    const offset = line.indexOf('selectme')
    const box = await word.boundingBox()
    expect(box).not.toBeNull()
    expect(offset).toBeGreaterThanOrEqual(0)
    const box0 = box as { x: number; y: number; width: number; height: number }
    const cell = box0.width / Math.max(1, line.length)
    await shell.page.mouse.dblclick(box0.x + (offset + 0.5) * cell, box0.y + box0.height / 2)
    await shell.page.keyboard.press('Control+Shift+c')
    await expect
      .poll(async () => shell.page.evaluate(() => navigator.clipboard.readText()), { timeout: 5_000 })
      .toBe('selectme')
  })
})

test.describe('终端页：右键菜单', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('右键菜单：复制、粘贴、清屏', async ({ shell }) => {
    await waitLive(shell)
    await typeLine(shell, 'marker-9')
    await expect.poll(async () => rowsText(shell), { timeout: 10_000 }).toContain('marker-9')
    await shell.page.locator('.terminal-wrap').click({ button: 'right' })
    const menu = shell.page.locator('.term-menu')
    await expect(menu).toBeVisible()
    await expect(menu.locator('button', { hasText: '复制' })).toBeVisible()
    await expect(menu.locator('button', { hasText: '粘贴' })).toBeVisible()
    // 清屏走 clear_screen：核心屏幕清空、广播清屏帧，界面照帧清。
    await menu.locator('button', { hasText: '清屏' }).click()
    await expect.poll(async () => rowsText(shell), { timeout: 10_000 }).not.toContain('marker-9')
  })
})

test.describe('终端页：行列同步', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('行列同步：窗口大小变化时 set_term_size，SSH 时同步给远端 pty，全屏程序铺满', async ({
    shell,
  }) => {
    await waitLive(shell)
    // 全屏程序（top 经假板子模拟）按远端伪终端自己的行列铺满一屏：
    // 铺满的判定是「行数与最后一行的行号对上」（每行行首是 row 行号，行内补满）。
    const expectFull = async (): Promise<string> => {
      const grid = await rowGrid(shell)
      if (grid.count < 5) {
        return 'too-small'
      }
      return grid.last.startsWith(`row ${grid.count}`) ? 'full' : 'partial'
    }
    await typeLine(shell, 'top')
    await expect.poll(async () => expectFull(), { timeout: 15_000 }).toBe('full')
    const before = await rowGrid(shell)

    // 窗口变大：150ms 去抖后 set_term_size 到核心、再同步远端，top 重新铺满更大的屏。
    await shell.page.setViewportSize({ width: 1800, height: 1000 })
    await shell.page.waitForTimeout(800)
    await typeLine(shell, 'top')
    await expect.poll(async () => expectFull(), { timeout: 15_000 }).toBe('full')
    const after = await rowGrid(shell)
    expect(after.count).toBeGreaterThan(before.count)
  })
})

test.describe('终端页：重连保留画面', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('重连保留画面：重连同目标不清屏，换目标才清屏', async ({ shell }) => {
    await waitLive(shell)
    await typeLine(shell, 'marker-77')
    await expect.poll(async () => rowsText(shell), { timeout: 10_000 }).toContain('marker-77')
    // 连接段在面板里（config-popup/02）：开着不改面板开合。
    await openPanel(shell.page)

    // 关闭：画面保留。
    await panel(shell.page).locator('.term-open').click()
    await expect(panel(shell.page).locator('.term-state')).toHaveText('已关闭')
    expect(await rowsText(shell)).toContain('marker-77')

    // 同目标重开：画面还在（重连不清屏）。
    await panel(shell.page).locator('.term-open').click()
    await expect(panel(shell.page).locator('.term-state')).toHaveText('已打开', { timeout: 10_000 })
    expect(await rowsText(shell)).toContain('marker-77')

    // 换目标（换个用户名，目标串就变了）：清屏重来。
    await panel(shell.page).locator('.term-open').click()
    await expect(panel(shell.page).locator('.term-state')).toHaveText('已关闭')
    await panel(shell.page).locator('label.term-row', { hasText: '用户' }).locator('input').fill('root2')
    await panel(shell.page).locator('.term-open').click()
    await expect(panel(shell.page).locator('.term-state')).toHaveText('已打开', { timeout: 10_000 })
    await expect.poll(async () => rowsText(shell), { timeout: 10_000 }).not.toContain('marker-77')
  })
})

test.describe('终端页：ANSI 仿真', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('ANSI 仿真：16 色与 256 色、加粗、反显、下划线、斜体、光标定位、宽字符', async ({
    shell,
  }) => {
    await waitLive(shell)
    // 数据一到，空态让位。
    await expect(shell.page.locator('.terminal-empty')).toHaveCount(0)
    await typeLine(shell, 'demo')
    await expect
      .poll(async () => rowsText(shell), { timeout: 10_000 })
      .toContain('加粗')
    await expect
      .poll(async () => rowsText(shell), { timeout: 10_000 })
      .toContain('斜体')
    await expect
      .poll(async () => rowsText(shell), { timeout: 10_000 })
      .toContain('下划线')
    await expect
      .poll(async () => rowsText(shell), { timeout: 10_000 })
      .toContain('反显')
    await expect
      .poll(async () => rowsText(shell), { timeout: 10_000 })
      .toContain('16色红')
    await expect
      .poll(async () => rowsText(shell), { timeout: 10_000 })
      .toContain('16色绿')
    await expect
      .poll(async () => rowsText(shell), { timeout: 10_000 })
      .toContain('256色橙')
    // 光标定位：清屏回原点之后的版面两边一致（vt100 和 xterm 画的是同一张），
    // 那四个字就在第 3 行第 5 列。
    const positioned = shell.page.locator('.xterm-rows > div').nth(2)
    await expect(positioned).toContainText('定位在这', { timeout: 10_000 })
    // 宽字符（CJK 双列）：可见即可（第 10 节第 3 条已追认不逐像素对）。
    await expect
      .poll(async () => rowsText(shell), { timeout: 10_000 })
      .toContain('调试终端')
    // 样式类以 xterm 的类名为准（粗体 xterm-bold、斜体 xterm-italic、下划线带
    // 线号 xterm-underline-N、反显画成 257 号「默认色互换」的前背景）。
    await expect(shell.page.locator('.xterm-rows .xterm-bold', { hasText: '加粗' })).toBeVisible()
    await expect(shell.page.locator('.xterm-rows .xterm-italic', { hasText: '斜体' })).toBeVisible()
    await expect(
      shell.page.locator('.xterm-rows [class*="xterm-underline"]', { hasText: '下划线' }),
    ).toBeVisible()
    // 反显：前景背景互换，画成带背景色的格子。
    const reversed = shell.page.locator('.xterm-rows span', { hasText: '反显' }).first()
    await expect(reversed).toHaveClass(/xterm-bg-\d+/)
    // 16 色红与绿、256 色橙：色号落在 xterm 的 fg 类上（内容本身就是色名的证据）。
    await expect(shell.page.locator('.xterm-rows .xterm-fg-1', { hasText: '16' }).first()).toBeVisible()
    await expect(shell.page.locator('.xterm-rows .xterm-fg-2', { hasText: '16' }).first()).toBeVisible()
    await expect(shell.page.locator('.xterm-rows .xterm-fg-208', { hasText: '256' }).first()).toBeVisible()
  })
})

test.describe('终端页：滚动', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('新输出自动滚到底，上翻时不被拽回', async ({ shell }) => {
    await waitLive(shell)
    // xterm 6 的滚动条是自己画的（.xterm-scrollable-element 的度量不照原生
    // scrollTop 走），「在不在底部」从画面本身看：最后一行非空的是不是提示符。
    const lastNonEmpty = async (): Promise<string> => {
      const children = shell.page.locator('.xterm-rows > div')
      const total = await children.count()
      for (let i = total - 1; i >= 0; i--) {
        const text = ((await children.nth(i).textContent()) ?? '').trim()
        if (text !== '') {
          return text
        }
      }
      return ''
    }
    const firstRow = async (): Promise<string> =>
      ((await shell.page.locator('.xterm-rows > div').first().textContent()) ?? '').trim()
    const notices = async (): Promise<number> => count(await rowsText(shell), '报时')

    await typeLine(shell, 'lines 80')
    await expect.poll(async () => rowsText(shell), { timeout: 10_000 }).toContain('0080 of 80')
    // 新输出后自动跟着底部：提示符就挂在最后一行；报时还在进（底部看得见）。
    await expect.poll(lastNonEmpty, { timeout: 5_000 }).toContain('root@board:~#')
    const before = await notices()
    await shell.page.waitForTimeout(3_000)
    expect(await notices()).toBeGreaterThan(before)

    // 上翻：视图钉在早些的编号行上。
    const box = await shell.page.locator('.terminal-wrap').boundingBox()
    if (box !== null) {
      await shell.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    }
    await shell.page.mouse.wheel(0, -600)
    await expect.poll(firstRow, { timeout: 5_000 }).toContain('of 80')
    const pinned = await firstRow()
    // 过一会儿再看（报时的节奏没停），视图不被拽回。
    await shell.page.waitForTimeout(3_500)
    expect(await firstRow()).toBe(pinned)

    // 回到底部：跟随恢复，新输出继续把画面往下送（第一行随之变动）。
    for (let i = 0; i < 12; i++) {
      await shell.page.mouse.wheel(0, 3_000)
    }
    await expect.poll(lastNonEmpty, { timeout: 10_000 }).toContain('root@board:~#')
    const following = await firstRow()
    const before2 = await notices()
    await shell.page.waitForTimeout(3_500)
    expect(await notices()).toBeGreaterThan(before2)
    expect(await firstRow()).not.toBe(following)
    await expect.poll(lastNonEmpty, { timeout: 5_000 }).toContain('root@board:~#')
  })
})

test.describe('可用性置灰（票 ui-availability/03）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('连接两态（ui-polish2/03 折叠摘要 + 票 ui-availability/03 置灰）：连接后表单收起成摘要、记录可用；断开表单展开可编辑、记录真 disabled（遮罩药丸照旧）', async ({
    shell,
  }) => {
    const { page } = shell
    await waitOpen(shell)
    // 连接段在面板里（config-popup/02）：waitOpen 已把面板开着。
    const host = panel(page).locator('label.term-row', { hasText: '主机' }).locator('input')
    const serialBaud = panel(page).locator('label.term-row', { hasText: '波特率' }).locator('select')

    // 已连接：连接栏折叠成摘要（目标 + 状态 + 「修改（先断开）」），没有表单
    // 可置灰——「表单灰」由「表单收起」替代，连接中途改参数不再可能；「记录」
    // 开关可用。
    await expect(panel(page).locator('.term-mode')).toHaveCount(0)
    await expect(panel(page).locator('.term-summary')).toBeVisible()
    await expect(panel(page).locator('.term-open')).toHaveText(/修改/)
    await expect(page.locator('.term-record-toggle')).toBeEnabled()

    // 点修改先断开：表单展开恢复可编辑（配置连接的路不挡），「记录」开关真
    // disabled——不会误开一个不存在的记录文件；断开遮罩与「未连接」药丸照旧在。
    await panel(page).locator('.term-open').click()
    await expect(panel(page).locator('.term-state')).toHaveText('已关闭', { timeout: 10_000 })
    await expect(page.locator('.terminal-offline-pill')).toBeVisible()
    await expect(panel(page).locator('.term-mode')).toBeEnabled()
    await expect(host).toBeEnabled()
    await expect(page.locator('.term-record-toggle')).toBeDisabled()
    // 真不可点：点了记录开关，记录状态不变（状态栏不弹提示、勾不上去）。
    await page.locator('.term-record-toggle').click({ force: true })
    await expect(page.locator('.notice')).toHaveCount(0)
    // 断开时切到串口模式：串口参数一样可编辑（配置连接的路不挡）。
    await panel(page).locator('.term-mode').selectOption('serial')
    await expect(serialBaud).toBeEnabled()

    // 切回 SSH 同目标重开：表单又收起成摘要、记录又亮，遮罩退场。
    await panel(page).locator('.term-mode').selectOption('ssh')
    await panel(page).locator('.term-open').click()
    await expect(panel(page).locator('.term-state')).toHaveText('已打开', { timeout: 10_000 })
    await expect(page.locator('.terminal-offline')).toHaveCount(0)
    await expect(panel(page).locator('.term-mode')).toHaveCount(0)
    await expect(panel(page).locator('.term-summary')).toBeVisible()
    await expect(page.locator('.term-record-toggle')).toBeEnabled()
  })
})

test.describe('记录行并入意图行（票 ui-polish3/01）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('「记录」常驻在意图行那一行：无意图也可见、独立的 term-bar 行已撤', async ({ shell }) => {
    const { page } = shell
    await waitOpen(shell)
    // 常驻渲染：AI 没申报意图时这一行也在，「记录」直接可见（位置不再随意图
    // 跳来跳去）；原来只放「记录」的 term-bar 行已经不存在。
    await expect(page.locator('.term-main .ai-intent')).toBeVisible()
    await expect(page.locator('.term-main .ai-intent .term-record-toggle')).toBeVisible()
    await expect(page.locator('.term-bar')).toHaveCount(0)
  })

  test('AI 申报意图时「🤖 正在做」与「记录」同容器', async ({ shell }) => {
    const { page } = shell
    await waitOpen(shell)
    // AI 申报意图照 intent.spec.ts 的路数：没有 Origin 头的 WebSocket 是 AI，
    // 审批门用后台 ws 轮询逐条放行，send 才落到调试机。
    const auto = autoApprove(shell.url)
    await expect
      .poll(() => send(shell.url, '演示意图：查看内核日志'), { timeout: 20_000 })
      .toEqual({ ok: true, error: null })
    auto.close()
    // 意图行出现，且「记录」勾选框就挂在同一个 .ai-intent 容器里。
    const row = page.locator('.term-main .ai-intent', { has: page.locator('.ai-intent-line') })
    await expect(row.locator('.ai-intent-line')).toContainText('演示意图：查看内核日志')
    await expect(row.locator('.term-record-toggle')).toBeVisible()
    // 「记录」钉行右端（人工反馈：终端页与收发页一致，与「🤖 正在做」并列时
    // 也在最右）：勾选框右缘贴状态行容器右缘，不跟意图文字走。
    const rowBox = await row.boundingBox()
    const recordBox = await row.locator('.term-record').boundingBox()
    expect(rowBox!.x + rowBox!.width - recordBox!.x - recordBox!.width).toBeLessThan(4)
  })
})
