// 票 reorder-stable-identity/03 的场景：拖拽换位后内容归属。维护者报的 bug 的
// 端到端复现——标签换位后，已打印的内容要跟着页面走（标签叫什么，下面就显示
// 谁的画面），新输出也要落对标签。五组场景照票面：
//   1. 两个终端页各打标记 → 拖拽交换 → 各标签下仍是自己的内容；交换后各打新文本，路由仍正确。
//   2. 收发页同样一组（收发数据跟标签走）。
//   3. 混合排布（终端 + 收发）换位互不串位。
//   4. 连续快速拖拽多次，最终顺序与内容对应关系始终正确。
//   5. 某页断开状态下拖拽，各页连接状态显示跟对页面。
// 评审修复补的两条（票 02 交接清单点名、票 03 没落的）：
//   6. 选中页换位后选中态跟对页面（高亮与可见页面槽都跟页面走）。
//   7. 确认框开着时换位，确认关掉的还是原来那页（close_page 按 key 现查；
//      模态盖住标签栏、人的手拖不了，换位走接口 reorder_pages——MCP 的手）。
// 断言全走外壳的外部视图：点开一个标签，看它名下（当前可见页面槽）的画面/日志/
// 连接状态——内容跟不跟着标签走，人眼就是这么看的。既有 tab-shell 的拖拽排序
// 场景只断言标签次序，这里把「内容归属」钉上。
//
// 回声的两处安排（夹具注记）：
// - 假调试机的键入回声只伺候先到的会话（SshTestServer 的输出通道只接第一条），
//   第二条终端页要有自己的回声，就再起一块假调试机（夹具 startFakeBoard 开放给
//   场景用）；收发页的对端用本机 TCP 回声服务（node:net）或 PTY 回声调试机。
// - 场景多为多阶段（连接、标记、换位、再标记），单条预算给到 90 秒；断言内部的
//   等待仍是确定性同步点（poll 流帧/状态/接口清单），没有为了过测试加长的睡眠。

import net from 'node:net'
import type { ChildProcess } from 'node:child_process'
import { expect, type Page } from '@playwright/test'
import { callMethod, connectSerial, createPage, openPanel, startFakeBoard, test, waitPageState, type Shell } from './harness'

/** 标题恰好是这几个字的标签（tab-shell 同款）：标签块里还有个 ×，整块文本不是纯标题。
 *  只对未连接的页成立——连接后的页签文本是「类型 · 目标」摘要（config-popup/02），
 *  原页名不再可作定位符，那些用 tabAt 按位认（次序在测试里已知，不改语义）。 */
const tabOf = (page: Page, title: string) =>
  page.locator(`.tab:has(.tab-title:text-is("${title}"))`)

/** 位置认标签：连接中的页面（页签已变摘要）按次序取。 */
const tabAt = (page: Page, index: number) => page.locator('.tabbar .tab').nth(index)

/** 面板里的控件（config-popup/02）：连接段挂「页面设置」面板，跟当前页走。 */
const panelOf = (page: Page) => page.locator('#config-panel')

/** 页签文本断言走 title 属性全文（App 挂的就是最终文本：连接=摘要、断开=页名），
 *  文本本体的限宽省略不影响比对。 */
/** 页签摘要文案的独立观察版（不引实现的折算，字面量独立；结构同 tabSummary）。 */
const SUMMARY_LABELS: Record<string, string> = {
  serial: '串口',
  'tcp-client': 'TCP Client',
  'tcp-server': 'TCP Server',
  udp: 'UDP',
  ssh: 'SSH',
}
const summaryText = (connType: string, target: string): string =>
  `${SUMMARY_LABELS[connType] ?? connType} · ${target}`
const expectTabTexts = async (page: Page, expected: string[]) => {
  await expect
    .poll(async () =>
      page.locator('.tabbar .tab .tab-title').evaluateAll((els) => els.map((el) => el.getAttribute('title'))),
    )
    .toEqual(expected)
}

/** 当前可见页面槽里的控件：页面都常挂（没选中的隐藏），不限定就会误中隐藏那份。 */
const vis = (page: Page, selector: string) =>
  page.locator(`.page-slot:not([hidden]) ${selector}`)

const tabTitles = (page: Page) => page.locator('.tabbar .tab .tab-title')

/** 可见页面槽的终端画面与收发日志：内容归属断言都按「这个标签下看得见什么」来。 */
const termText = async (page: Page): Promise<string> =>
  (await vis(page, '.xterm-rows').textContent()) ?? ''
const srText = async (page: Page): Promise<string> => vis(page, '.receive-text').inputValue()

const count = (text: string, needle: string): number => text.split(needle).length - 1

/** 等页面清单与标签次序对齐（换位的事件都落定了）：DOM 的标签次序和接口给的
 *  页面清单次序一致才算安顿。连续快速拖拽的终态判定靠它，不靠睡等。 */
async function waitTabsSettled(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const answer = await callMethod<{
          pages: { id: string; title: string; state: string; conn_type: string; target: string }[]
        }>(
          page,
          'pages',
          {},
        )
        // 比对走 title 属性全文（App 挂的最终文本）：连接中的页签是摘要
        // （config-popup/02），核心侧按连接状态折算同一文案。
        const core = (answer.result?.pages ?? [])
          .slice()
          .sort((a, b) => Number(a.id.slice(4)) - Number(b.id.slice(4)))
          .map((p) => (p.state === 'open' ? summaryText(p.conn_type, p.target) : p.title))
        const dom = await page
          .locator('.tabbar .tab .tab-title')
          .evaluateAll((els) => els.map((el) => el.getAttribute('title')))
        return core.join('|') === dom.join('|') ? 'settle' : `接口=[${core}] 标签=[${dom}]`
      },
      { timeout: 15_000 },
    )
    .toBe('settle')
}

/** 起一台本机 TCP 回声服务：收到的字节原样写回（收发页 tcp-client 的对面），
 *  收过的字节留底，路由断言用它对拍。 */
async function startTcpEcho(): Promise<{
  port: string
  receivedText: () => string
  close: () => void
}> {
  const received: Buffer[] = []
  const server = net.createServer((socket) => {
    socket.on('data', (data) => {
      const bytes = typeof data === 'string' ? Buffer.from(data) : data
      received.push(bytes)
      socket.write(bytes)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const port = String((server.address() as net.AddressInfo).port)
  return {
    port,
    receivedText: () => Buffer.concat(received).toString(),
    close: () => server.close(),
  }
}

/** 敲一行标记（换行用回车发）：终端页的键入即发，回声由假调试机做。 */
async function typeLine(page: Page, text: string): Promise<void> {
  await page.keyboard.type(text)
  await page.keyboard.press('Enter')
}

/** 收发页连 TCP 回声服务、发一条、等回声落地（连串口走夹具的 connectSerial：
 *  PTY 回声调试机的从端，原生下拉选夹具路由补进扫描清单的调试机）。连接段
 *  在面板里（config-popup/02），只挂当前页的段落。 */
async function connectTcpClient(page: Page, host: string, port: string): Promise<void> {
  await openPanel(page)
  await panelOf(page).locator('.conn-type').selectOption('tcp-client')
  await panelOf(page).locator('.conn-host').fill(host)
  await panelOf(page).locator('.conn-port').fill(port)
  await panelOf(page).locator('.conn-toggle').click()
  await expect(panelOf(page).locator('.conn-state')).toContainText('已打开', { timeout: 10_000 })
}
async function sendSr(page: Page, text: string): Promise<void> {
  await vis(page, '.send-text').fill(text)
  await vis(page, '.send-button').click()
}

/** 场景 1/4 的共同底座：第二台假调试机 + 两个各自连着调试机的终端页
 *  （[终端, 终端 2]），各打一个标记。ssh 启动页只有「终端」一条（CLI 启动页
 *  优先，不给默认两页），加开的就是「终端 2」。调试机的进程记进 procs，
 *  测试收尾时 kill。 */
async function twoEchoingTerminals(
  shell: Shell,
  procs: ChildProcess[],
): Promise<{ a: string; b: string }> {
  const { page } = shell
  await expect(page.locator('.status')).toHaveText('已连接')

  // 第二台假调试机（--echo-keys 回显键入；没有 --say-every，画面是它自己的开场横幅）。
  const second = await startFakeBoard(procs, process.env, ['--port', '0', '--echo-keys'])

  // 加开终端 2：次序 [终端, 终端 2]。先点开它（外壳的每页连接在首 activated
  // 才接上，晚到的字节流不回放）再经接口连第二台调试机，开场横幅才接得住。
  await createPage(page, '终端页')
  // 第一条（SSH 启动页）连着：页签是「SSH · …」摘要；第二条还没连，仍是页名。
  await expect(tabTitles(page).first()).toContainText('SSH · ssh://root@')
  await expect(tabTitles(page).nth(1)).toHaveText('终端 2')
  await tabOf(page, '终端 2').click()

  // 终端 2 经接口连到第二台调试机（SSH）。
  const [host, port] = second.addr.split(':')
  await callMethod(page, 'connect', {
    page: 'gui:1',
    conn_type: 'ssh',
    host,
    port: Number(port),
    user: 'root',
    password: 'secret',
  })
  await waitPageState(page, 'gui:1', 'open')
  await expect.poll(async () => termText(page), { timeout: 20_000 }).toContain('ready')

  // 各打标记：标签「终端」下敲 A（等报时证明流帧在进），标签「终端 2」下敲 B。
  // 回声各回各的调试机，标记各进各的画面。两条页签都连上了（gui:1 经接口连，
  // gui:0 启动页一上来就连）：文本是「SSH · 目标」摘要，按位认（config-popup/02）。
  await tabAt(page, 0).click()
  await expect.poll(async () => termText(page), { timeout: 20_000 }).toContain('报时')
  await typeLine(page, 'swap-mark-A')
  await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('swap-mark-A')
  await tabAt(page, 1).click()
  await typeLine(page, 'swap-mark-B')
  await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('swap-mark-B')

  // 换位前先钉住：谁的就是谁的。
  expect(await termText(page)).not.toContain('swap-mark-A')
  await tabAt(page, 0).click()
  expect(await termText(page)).not.toContain('swap-mark-B')
  return {
    a: `SSH · ssh://root@${shell.ssh?.target}`,
    b: `SSH · ssh://root@${second.addr}`,
  }
}

test.describe('拖拽换位后内容归属：两个终端页', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('两个终端页各打标记，拖拽交换后各标签下仍是自己的内容；交换后各打新文本，路由仍正确', async ({
    shell,
  }) => {
    const { page } = shell
    const procs: ChildProcess[] = []
    try {
      const summaries = await twoEchoingTerminals(shell, procs)

      // 拖拽交换：终端 拖到 终端 2 上，次序翻转（两条都连着，页签是摘要，
      // 按位认；翻转后的 title 属性全文跟着换，config-popup/02）。
      await tabAt(page, 0).dragTo(tabAt(page, 1))
      await expectTabTexts(page, [summaries.b, summaries.a])

      // 内容归属：每个标签下显示的仍是自己的内容，对方的标记一字不在。
      await tabAt(page, 0).click()
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('swap-mark-B')
      expect(await termText(page)).not.toContain('swap-mark-A')
      await tabAt(page, 1).click()
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('swap-mark-A')
      expect(await termText(page)).not.toContain('swap-mark-B')

      // 新输出跟着原标签走：报时只进「终端」这条会话，换位后它的数量还在涨。
      const reports = async (): Promise<number> => count(await termText(page), '报时')
      const before = await reports()
      await expect.poll(reports, { timeout: 15_000 }).toBeGreaterThan(before)

      // 交换后各打新文本：路由仍正确——A 的新回声落在「终端」下，B 的落在「终端 2」下。
      await typeLine(page, 'post-swap-A')
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('post-swap-A')
      await tabAt(page, 0).click()
      await typeLine(page, 'post-swap-B')
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('post-swap-B')
      expect(await termText(page)).not.toContain('post-swap-A')
      await tabAt(page, 1).click()
      expect(await termText(page)).not.toContain('post-swap-B')
    } finally {
      for (const proc of procs) proc.kill('SIGKILL')
    }
  })
})

test.describe('拖拽换位后内容归属：两个收发页', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('收发页各连各的对端各打标记，拖拽交换后收发数据跟标签走；交换后再发，路由仍正确', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 回声调试机')
    }
    const echo = await startTcpEcho()
    try {
      await expect(page.locator('.status')).toHaveText('已连接')

      // 加开收发 2（新建后它被选中），再点回收发连 PTY 回声调试机。
      // 连接摘要归面板（config-popup/02）：connectSerial 开着面板，状态看面板。
      await createPage(page, '收发页')
      await expect(tabOf(page, '收发 2')).toBeVisible()
      await tabOf(page, '收发').click()
      await connectSerial(page, board.path)
      await openPanel(page)
      await expect(panelOf(page).locator('.conn-state')).toContainText('已打开', { timeout: 10_000 })

      // 收发打标记 A：TX 与回声 RX 都落在自己的日志里。
      await sendSr(page, 'sr-mark-A')
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[TX][GBK]sr-mark-A')
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[RX][GBK]sr-mark-A')

      // 收发 2 连本机 TCP 回声服务，打标记 B。
      await tabOf(page, '收发 2').click()
      await connectTcpClient(page, '127.0.0.1', echo.port)
      await sendSr(page, 'sr-mark-B')
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[RX][GBK]sr-mark-B')
      expect(await srText(page)).not.toContain('sr-mark-A')

      // 拖拽交换：收发 拖到 收发 2 上（两条都连着：页签是摘要，按位认）。
      await tabAt(page, 0).dragTo(tabAt(page, 1))
      await expectTabTexts(page, [
        `TCP Client · 127.0.0.1:${echo.port}`,
        `串口 · ${board.path}`,
      ])

      // 收发数据跟标签走：A 的日志（TX+RX 整段）还在「收发」名下，B 的在「收发 2」名下。
      await tabAt(page, 0).click()
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[RX][GBK]sr-mark-B')
      expect(await srText(page)).not.toContain('sr-mark-A')
      await tabAt(page, 1).click()
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[TX][GBK]sr-mark-A')
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[RX][GBK]sr-mark-A')
      expect(await srText(page)).not.toContain('sr-mark-B')

      // 交换后再发：A 走 PTY 回声，B 走 TCP 回声，路由仍正确（对端收到的字节对拍）。
      await sendSr(page, 'sr-post-A')
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[RX][GBK]sr-post-A')
      expect(echo.receivedText()).not.toContain('sr-post-A')
      await tabAt(page, 0).click()
      await sendSr(page, 'sr-post-B')
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[RX][GBK]sr-post-B')
      await expect.poll(() => echo.receivedText(), { timeout: 15_000 }).toContain('sr-post-B')
      expect(await srText(page)).not.toContain('sr-post-A')
    } finally {
      echo.close()
    }
  })
})

test.describe('拖拽换位后内容归属：混合排布', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('终端页与收发页换位互不串位：终端画面跟终端标签、收发日志跟收发标签，新输出路由仍正确', async ({
    shell,
  }) => {
    const { page } = shell
    const echo = await startTcpEcho()
    try {
      await expect(page.locator('.status')).toHaveText('已连接')

      // ssh 启动页只有「终端」一条：加开收发页（新建后它被选中），
      // 连本机 TCP 回声服务，打标记 B。
      await createPage(page, '收发页')
      await expect(tabOf(page, '收发')).toBeVisible()
      await tabOf(page, '收发').click()
      await connectTcpClient(page, '127.0.0.1', echo.port)
      await sendSr(page, 'mix-sr-B')
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[RX][GBK]mix-sr-B')

      // 终端页打标记 A（等报时证明流帧在进）。终端是 SSH 启动页，连着：
      // 页签是摘要，按位认（config-popup/02；次序 [终端, 收发]）。
      await tabAt(page, 0).click()
      await expect.poll(async () => termText(page), { timeout: 20_000 }).toContain('报时')
      await typeLine(page, 'mix-term-A')
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('mix-term-A')

      // 拖拽换位：收发 拖到 终端 上，次序 [收发, 终端]。
      await tabAt(page, 1).dragTo(tabAt(page, 0))
      await expectTabTexts(page, [
        `TCP Client · 127.0.0.1:${echo.port}`,
        `SSH · ssh://root@${shell.ssh?.target}`,
      ])

      // 互不串位：终端标签下还是终端画面（A 在、B 不在），收发标签下还是收发日志
      // （B 的 TX+RX 在、A 不在）。
      await tabAt(page, 1).click()
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('mix-term-A')
      expect(await termText(page)).not.toContain('mix-sr-B')
      await tabAt(page, 0).click()
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[TX][GBK]mix-sr-B')
      expect(await srText(page)).not.toContain('mix-term-A')

      // 换位后新输出：终端的新回声落在「终端」下，收发的新收发落在「收发」下。
      await tabAt(page, 1).click()
      await typeLine(page, 'mix-term-A2')
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('mix-term-A2')
      await tabAt(page, 0).click()
      await sendSr(page, 'mix-sr-B2')
      await expect
        .poll(async () => srText(page), { timeout: 15_000 })
        .toContain('[RX][GBK]mix-sr-B2')
      await expect.poll(() => echo.receivedText(), { timeout: 15_000 }).toContain('mix-sr-B2')
      expect(await srText(page)).not.toContain('mix-term-A2')
    } finally {
      echo.close()
    }
  })
})

test.describe('拖拽换位后内容归属：连续快速拖拽', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('连续快速拖拽多次（不等上一次落定），最终顺序与内容对应关系始终正确，键入路由仍对', async ({
    shell,
  }) => {
    const { page } = shell
    const procs: ChildProcess[] = []
    try {
      const summaries = await twoEchoingTerminals(shell, procs)

      // 一鼓作气拖五回（两张标签，每回都是对调；单数回终态即对调后的次序），
      // 中间不等 pages_changed 落定——人还没看清上一次结果就拖下一次。
      for (let i = 0; i < 5; i++) {
        await tabAt(page, 0).dragTo(tabAt(page, 1))
      }

      // 终态先安顿：标签次序与接口的页面清单一致（不靠睡等）。
      await waitTabsSettled(page)
      await expectTabTexts(page, [summaries.b, summaries.a])

      // 顺序与内容的对应：每个标签下仍是自己的标记，对方的标记一字不在。
      await tabAt(page, 0).click()
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('swap-mark-B')
      expect(await termText(page)).not.toContain('swap-mark-A')
      await tabAt(page, 1).click()
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('swap-mark-A')
      expect(await termText(page)).not.toContain('swap-mark-B')

      // 键入路由仍对：新文本落在对的标签下，不串到隔壁。
      await typeLine(page, 'rapid-post-A')
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('rapid-post-A')
      await tabAt(page, 0).click()
      await typeLine(page, 'rapid-post-B')
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('rapid-post-B')
      expect(await termText(page)).not.toContain('rapid-post-A')
    } finally {
      for (const proc of procs) proc.kill('SIGKILL')
    }
  })
})

test.describe('拖拽换位后内容归属：断开状态下拖拽', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('收发页连着、终端页断开，换位后各页连接状态跟对页面；拔出调试机再换位，状态仍跟对', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 回声调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    // 加开终端页（一直不连，断开态）；收发页连 PTY 回声调试机并打一个标记。
    await createPage(page, '终端页')
    await expect(tabOf(page, '终端')).toBeVisible()
    await tabOf(page, '收发').click()
    await connectSerial(page, board.path)
    // 连接摘要归面板（config-popup/02）：状态看面板的药丸（connectSerial
    // 连上后把面板收起了——建完即用同款——先重开）。
    await openPanel(page)
    await expect(panelOf(page).locator('.conn-state')).toContainText('已打开', { timeout: 10_000 })
    await sendSr(page, 'dc-mark')
    await expect.poll(async () => srText(page), { timeout: 15_000 }).toContain('[RX][GBK]dc-mark')

    // 第一次换位：收发 拖到 终端 上（收发连着，页签是摘要，按位认）。
    await tabAt(page, 0).dragTo(tabAt(page, 1))
    await expectTabTexts(page, ['终端', `串口 · ${board.path}`])

    // 连接状态跟对页面：终端标签下是已关闭（连接段在面板里，跟当前页走），
    // 收发标签下是已打开且标记还在。
    await tabOf(page, '终端').click()
    await openPanel(page)
    await expect(panelOf(page).locator('.term-state')).toHaveText('已关闭')
    await tabAt(page, 1).click()
    await expect(panelOf(page).locator('.conn-state')).toContainText('已打开', { timeout: 10_000 })
    await expect.poll(async () => srText(page), { timeout: 15_000 }).toContain('[RX][GBK]dc-mark')

    // 拔出调试机：收发页的连接断开（带原因，面板里可见）。断开状态下再换位。
    board.unplug()
    await expect(panelOf(page).locator('.conn-state')).toContainText('已关闭', { timeout: 15_000 })
    await expect(panelOf(page).locator('.conn-reason')).not.toBeEmpty()
    await tabOf(page, '终端').dragTo(tabOf(page, '收发'))
    await expect(tabTitles(page)).toHaveText(['收发', '终端'])

    // 状态仍跟对页面：收发标签下是断开（原因还在、标记的画面也还在），
    // 终端标签下还是它自己的已关闭。
    await tabOf(page, '收发').click()
    await expect(panelOf(page).locator('.conn-state')).toContainText('已关闭', { timeout: 10_000 })
    await expect(panelOf(page).locator('.conn-reason')).not.toBeEmpty()
    await expect.poll(async () => srText(page), { timeout: 15_000 }).toContain('[RX][GBK]dc-mark')
    await tabOf(page, '终端').click()
    await expect(panelOf(page).locator('.term-state')).toHaveText('已关闭')
  })
})

test.describe('拖拽换位后：选中态与关闭确认跟页面走（评审修复补的两条）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('选中页换位后选中态跟对页面：高亮与可见页面槽都跟着页面走，不跟槽位走', async ({
    shell,
  }) => {
    const { page } = shell
    const procs: ChildProcess[] = []
    try {
      const summaries = await twoEchoingTerminals(shell, procs)

      // 换位前：选中「终端」，高亮与画面都对着 A（两条都连着，页签是摘要，
      // 按位认，config-popup/02）。
      await tabAt(page, 0).click()
      await expect(tabAt(page, 0)).toHaveClass(/tab-current/)

      // 拖拽交换：终端 拖到 终端 2 上，次序翻转。
      await tabAt(page, 0).dragTo(tabAt(page, 1))
      await expectTabTexts(page, [summaries.b, summaries.a])

      // 选中态跟对页面：「终端」挪到了第二个位置，选中还跟着它（选中存的是
      // 稳定 key，不跟 gui:N 槽位走）；可见页面槽里是 A 的画面，B 的一字不在。
      await expect(tabAt(page, 1)).toHaveClass(/tab-current/)
      await expect(tabAt(page, 0)).not.toHaveClass(/tab-current/)
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('swap-mark-A')
      expect(await termText(page)).not.toContain('swap-mark-B')
    } finally {
      for (const proc of procs) proc.kill('SIGKILL')
    }
  })

  test('确认框开着时换位（经接口，MCP 的手）：确认关掉的还是原来那页——close_page 按 key 现查', async ({
    shell,
  }) => {
    const { page } = shell
    const procs: ChildProcess[] = []
    try {
      const summaries = await twoEchoingTerminals(shell, procs)

      // 「终端」连着（已打开）：点 ×，先弹确认（页签是摘要，按位认）。
      await tabAt(page, 0).click()
      await tabAt(page, 0).locator('.tab-close').click()
      await expect(page.locator('.confirm')).toBeVisible()

      // 确认框开着时清单换位。模态盖住标签栏，人的手拖不了；经接口 reorder_pages
      // 是 MCP（AI）的手——这正是 close_page 要扛的竞态：确认框攥着的页面快照，
      // 它的 gui:N 在换位后已经是别人家的坑位。
      await callMethod(page, 'reorder_pages', { page: 'gui:1', to: 0 })
      await waitTabsSettled(page)
      await expectTabTexts(page, [summaries.b, summaries.a])
      await expect(page.locator('.confirm')).toBeVisible()

      // 确认：close_page 的页参数从最新清单按 key 现查——关掉的是原来那页
      // （「终端」，A），活下来的是「终端 2」（B）。关错的话标签栏里剩的就是「终端」。
      await page.locator('.confirm-yes').click()
      await expectTabTexts(page, [summaries.b])

      // 活下来的标签下是 B 的画面；A 的标记只在那张已关闭的会话里，不在了。
      await tabAt(page, 0).click()
      await expect.poll(async () => termText(page), { timeout: 15_000 }).toContain('swap-mark-B')
      expect(await termText(page)).not.toContain('swap-mark-A')
    } finally {
      for (const proc of procs) proc.kill('SIGKILL')
    }
  })
})
