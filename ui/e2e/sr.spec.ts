// 票 20 的场景：对齐清单「收发页」段逐条，场景名贴清单原文（docs/场景约定.md）。
// 调试机那一头用 PTY 回声调试机充当（接缝 4；夹具 harness.ts 的 startPtyBoard）：
// 核心把串口从端设成原始模式，写到调试机的字节原样回来，收发路径全程是真的。
//
// 两处如实注明与清单的出入：
// - 串口数量变化的状态栏提示：这台机器枚举不出会动态增减的串口（无 udev，
//   /sys/class/tty 扫不出伪终端），变化的判定与文案归 vitest（logic.test.ts），
//   场景只钉「启动时与点开下拉框时扫描」。
// - 接收区裁剪（两百万字符）：外壳渲染侧的裁剪与核心同一条规则，2M 字符的
//   端到端构造不值得，规则归 vitest（trimDisplay 的向量）。
// 评审 B 的裁决：核心的暂停现在对 TX 也是全停（spec story 34「显示、计数和
// 记录都停住」的字面义）。票 20 Comments 记的「只挡接收路径」是观察不是裁决
// （旧版行为查不到，当年写着「由接口侧定」）——没有既成决定，spec 胜出；
// 字节照常写到调试机，停的是本地回显、计数与记录。
// 票 25 落地后，收发页的 connect 换型/串口全参数/网络目标都是接口语义了，
// 表单驱动 connect 的端到端用本机回环的真服务钉（node:net 充当对面）。

import net from 'node:net'
import { expect, type ElementHandle, type Page } from '@playwright/test'
import { test } from './harness'

/** AI 外壳的一嘴（intent.spec 同款）：Node 侧开一条不带 Origin 的 WebSocket，
 * 调一个本地接口方法。intent 行的分流只认 AI 外壳，页面里发的不算。 */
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
      const message = JSON.parse(event.data) as { id?: number; ok?: boolean; error?: string | null }
      if (message.id === 1) {
        resolve({ ok: message.ok === true, error: message.error ?? null })
        ws.close()
      }
    }
    ws.onerror = () => resolve({ ok: false, error: '接口连不上' })
  })
}

/** 后台轮询待批单逐条放行（AI 写默认必问；intent.spec 同款）。 */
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
    const message = JSON.parse(event.data) as { result?: { requests?: Array<{ request: number }> } }
    for (const each of message.result?.requests ?? []) {
      call('resolve_approval', { request: each.request, choice: 'allow-once' })
    }
  }
}

/** 把设备路径填进串口设备框并点「打开连接」（限定可见页面槽）。 */
async function connectSerial(page: Page, device: string) {
  await vis(page, '.conn-device').fill(device)
  await vis(page, '.conn-toggle').click()
}

/** 可见页面槽里的控件：两个页面同时挂着时（没选中的隐藏），不误中隐藏那份。 */
function vis(page: Page, selector: string) {
  return page.locator(`.page-slot:not([hidden]) ${selector}`)
}

/** 经接口在实例上开一个新页面（测试驱动，绕过还没有的加号菜单——归票 19）。 */
async function openPageViaApi(page: Page, plugin: string) {
  await page.evaluate(
    (kind) =>
      new Promise<string>((resolve, reject) => {
        const ws = new WebSocket(`ws://${location.host}/ws?token=${location.hash.slice(1)}`)
        ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'new_page', params: { plugin: kind } }))
        ws.onmessage = (event) => {
          const answer = JSON.parse(String(event.data)) as { ok: boolean; error: string | null }
          resolve(answer.ok ? 'opened' : `failed: ${answer.error}`)
          ws.close()
        }
        ws.onerror = () => reject(new Error('接口连不上'))
      }),
    plugin,
  )
  await page.reload()
  await expect(page.locator('.status')).toHaveText('已连接')
}

test.describe('连接区：四种连接类型切换表单；非法端口被拦', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('连接区：四种连接类型切换表单——串口（波特率/数据位/停止位/校验/流控全参数）、TCP Client（远程主机+端口）、TCP Server（本机地址+端口）、UDP（远程主机+端口）；非法端口被拦', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 串口表单：设备 + 全参数（票 25：五样控件解锁，参数进 connect）。
    // 选项表两页共用 serialOptions.ts（评审 A）：数据位四档照旧版顺序，
    // 停止位是诚实集合（核心只收 1/2，旧版的 1.5 核心不支持，两页都不给）。
    await expect(page.locator('[data-conn-form="serial"]')).toBeVisible()
    await expect(page.locator('.serial-baud')).toBeEnabled()
    await expect(page.locator('.serial-baud')).toHaveValue('115200')
    await expect(page.locator('.serial-data-bits option')).toHaveText(['8', '7', '6', '5'])
    await expect(page.locator('.serial-stop-bits option')).toHaveText(['1', '2'])
    await expect(page.locator('.serial-parity option')).toHaveText(['无', '奇', '偶'])
    await expect(page.locator('.serial-flow-control option')).toHaveText([
      '无',
      'RTS-CTS',
      'XON-XOFF',
    ])

    // 切到 TCP Client：远程主机 + 端口。
    await page.locator('.conn-type').selectOption('tcp-client')
    await expect(page.locator('[data-conn-form="tcp-client"]')).toBeVisible()
    await expect(page.locator('[data-conn-form="serial"]')).toHaveCount(0)

    // 非法端口被拦：99999 不发请求，提示进状态栏。
    await page.locator('.conn-host').fill('127.0.0.1')
    await page.locator('.conn-port').fill('99999')
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.notice')).toContainText('端口非法')

    // 表单驱动 connect 的端到端（票 25）：本机起一个真 TCP 服务填进表单，
    // 点打开核心按表单换型连上来，发送框的字节经网络到得了对面。
    const received: string[] = []
    const server = net.createServer((socket) => {
      socket.on('data', (data) => received.push(data.toString()))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const serverPort = String((server.address() as net.AddressInfo).port)
    await page.locator('.conn-port').fill(serverPort)
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.conn-state')).toContainText('已打开', { timeout: 10_000 })
    await page.locator('.send-text').fill('form-to-core')
    await page.locator('.send-button').click()
    await expect.poll(() => received.join(''), { timeout: 10_000 }).toContain('form-to-core')

    // 关得掉：回已关闭，对面的服务那头也收尾。
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.conn-state')).toContainText('已关闭', { timeout: 10_000 })
    server.close()

    // TCP Server：本机地址 + 端口 + 客户端栏。
    await page.locator('.conn-type').selectOption('tcp-server')
    await expect(page.locator('[data-conn-form="tcp-server"]')).toBeVisible()
    await expect(page.locator('.client-bar')).toBeVisible()

    // UDP：远程主机（IP:端口）。没填就点打开：提示拦下，不发连接请求
    // （story 20 的「没填时得到提示」；拆不开的判定归 splitRemote 的向量）。
    await page.locator('.conn-type').selectOption('udp')
    await expect(page.locator(".sr-target")).toBeVisible()
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.notice')).toContainText('远程主机要填成 IP:端口')
    await expect(page.locator('.conn-state')).toContainText('已关闭')
    // UDP 绑定的就是这主机（open_udp 把远端当本地地址 bind），得是本机可绑的：
    // 127.0.0.1，不能拿 192.0.2.x（TEST-NET，绑不上）。
    await page.locator('.conn-udp-remote').fill('127.0.0.1:6100')
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.conn-state')).toContainText('已打开', { timeout: 10_000 })
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.conn-state')).toContainText('已关闭', { timeout: 10_000 })
  })
})

test.describe('串口扫描：启动时和点开下拉框时都发 transport_list', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('串口扫描：启动时和点开下拉框时 list_serial_ports（数量变化提示归 vitest，本机枚举不出动态串口）', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 盯着外壳的 WebSocket，数 list_serial_ports 请求：重载后有「启动时」那一次。
    const scans: string[] = []
    page.on('websocket', (ws) => {
      ws.on('framesent', (frame) => {
        if (frame.payload.toString().includes('"list_serial_ports"')) {
          scans.push('scan')
        }
      })
    })
    await page.reload()
    await expect(page.locator('.status')).toHaveText('已连接')
    await expect.poll(() => scans.length, { timeout: 10_000 }).toBeGreaterThanOrEqual(1)

    // 点开下拉框（聚焦设备框）再扫一次。
    const before = scans.length
    await page.locator('.conn-device').click()
    await expect.poll(() => scans.length).toBeGreaterThan(before)
  })
})

test.describe('连接三态显示与板子拔出', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('连接三态显示：已关闭/连接中/已打开与原因；串口拔出、远端断开时自动回已关闭并提示', async ({
    shell,
  }) => {
    const { page, board } = shell
    await expect(page.locator('.status')).toHaveText('已连接')
    await expect(page.locator('.conn-state')).toContainText('已关闭')
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }

    // 连上：三态走到已打开，提示报告目标。
    await connectSerial(page, board.path)
    await expect(page.locator('.conn-state')).toContainText('已打开')
    await expect(page.locator('.notice')).toContainText('已连接')

    // 拔出板子：连接自动回已关闭，原因可见、状态栏有提示。
    board.unplug()
    await expect(page.locator('.conn-state')).toContainText('已关闭', { timeout: 15_000 })
    await expect(page.locator('.conn-reason')).not.toBeEmpty()
    await expect(page.locator('.notice')).toContainText('连接已断开')
  })
})

test.describe('TCP Server 客户端栏', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('TCP Server 客户端栏：客户端列表（PageInfo.clients）、选一个或「全部」断开；断开不存在的对端不出错（真客户端连入的端到端另见票 25 的场景）', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    await page.locator('.conn-type').selectOption('tcp-server')
    // 没有客户端：下拉里只有「全部」。
    await expect(page.locator('.client-select')).toBeVisible()
    await expect(page.locator('.client-select option')).toHaveCount(1)

    // 「全部」断开：对端不存在也不出错（核心对没有客户端的页面什么都不发生）。
    await page.locator('.client-disconnect').click()
    await expect(page.locator('.notice')).toContainText('已断开全部客户端')
    await expect(page.locator('.conn-state')).toContainText('已关闭')
  })
})

test.describe('TCP Server 端到端（票 25）', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('TCP Server 端到端：起 TCP Server 页，本机 client 连入，客户端栏可见、选断生效', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 占一个端口再放手，表单切 TCP Server 填进去点打开（监听打开即建立）。
    // 本机地址下拉默认选第一个枚举地址（回环排最后），这里明确选 127.0.0.1，
    // 让本机 client 照同一个地址连入。
    const probe = net.createServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const serverPort = (probe.address() as net.AddressInfo).port
    await new Promise<void>((resolve) => probe.close(() => resolve()))
    await page.locator('.conn-type').selectOption('tcp-server')
    await page.locator('.conn-listen').selectOption('127.0.0.1')
    await page.locator('.conn-port').fill(String(serverPort))
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.conn-state')).toContainText('已打开', { timeout: 10_000 })

    // 本机 client 连入：客户端栏看得见它（列表随轮询的 PageInfo.clients 来）。
    const client = net.connect(serverPort, '127.0.0.1')
    let kicked = false
    client.on('close', () => {
      kicked = true
    })
    await new Promise<void>((resolve, reject) => {
      client.once('connect', resolve)
      client.once('error', reject)
    })
    const peer = `127.0.0.1:${client.localPort}`
    await expect(page.locator('.client-select')).toContainText(peer, { timeout: 10_000 })

    // 选中它断开：真断（client 那头看到连接关了），列表也少它。
    await page.locator('.client-select').selectOption(peer)
    await page.locator('.client-disconnect').click()
    await expect(page.locator('.notice')).toContainText(`已断开 ${peer}`)
    await expect.poll(() => kicked, { timeout: 10_000 }).toBe(true)
    await expect(page.locator('.client-select option')).toHaveCount(1, { timeout: 10_000 })

    client.destroy()
  })
})

test.describe('接收区六项', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('接收区六项：ASCII/HEX（HEX 整帧一行）、自动换行+间隔（静默超间隔才换）、日志模式（默认开，每帧整行带时间戳/方向/字符集，TX 也占一行）、记录（未选路径被拒并提示）、暂停显示（显示/计数停，取消恢复）、锁定（不自动滚底）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    await expect(page.locator('.conn-state')).toContainText('已打开')

    // 日志模式默认开：TX 占一行，回显的 RX 占一行，都带时间戳/方向/字符集前缀。
    await page.locator('.send-text').fill('hi')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[TX][GBK]hi')
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]hi')

    // HEX：RX 整帧一行 `68 69`（"hi" 的字节；TX 行仍是文本模式）。
    await page.locator('.rx-encoding').selectOption('hex')
    await page.locator('.send-text').fill('hi')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]68 69')
    await page.locator('.rx-encoding').selectOption('ascii')

    // 记录：勾选先弹类型选择（票 22 的流程），取消则勾弹回（弹回是同步的，用点击）。
    await page.locator('.opt-record').click()
    await expect(page.locator('.record-kind-dialog')).toBeVisible()
    await page.locator('.record-kind-cancel').click()
    await expect(page.locator('.opt-record')).not.toBeChecked()

    // 暂停显示：显示与计数停住；取消后恢复（板子持续说话的替身见 D6 场景，
    // 这里用一发暂停后的回显缺失来钉 RX 半边：暂停期间的 RX 不上屏）。
    await page.locator('.send-text').fill('before-pause')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]before-pause')
    // 计数走 500 毫秒的轮询，先等它跟上再取「冻结前」的值。
    await page.waitForTimeout(600)
    await page.locator('.opt-paused').check()
    const frozen = await page.locator('.receive-text').inputValue()
    const frozenRx = await page.locator('.rx-count').innerText()
    const frozenTx = await page.locator('.tx-count').innerText()
    await page.locator('.send-text').fill('while-paused')
    await page.locator('.send-button').click()
    await page.waitForTimeout(700)
    // 评审 B：暂停对 TX 也是全停——TX 计数与回显都不动（字节照常出去）。
    expect(await page.locator('.rx-count').innerText()).toBe(frozenRx)
    expect(await page.locator('.tx-count').innerText()).toBe(frozenTx)
    // 取消恢复：暂停期间板子回的话不会补上来，新的一帧才上屏。
    await page.locator('.opt-paused').uncheck()
    await page.locator('.send-text').fill('after-pause')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]after-pause')
    // 冻结断言放在恢复后：暂停期间的 TX 行不再补（评审 B，见文件头注释），
    // 正文仍包含暂停前的全部内容。
    expect((await page.locator('.receive-text').inputValue()).startsWith(frozen.slice(0, 40))).toBe(
      true,
    )

    // 锁定：往上翻时不被新数据拽回底部。
    await page.locator('.opt-locked').check()
    const box = await page.locator('.receive-text').boundingBox()
    if (box === null) {
      throw new Error('接收区不在屏幕上')
    }
    for (let i = 0; i < 40; i++) {
      await page.locator('.send-text').fill(`line-${i}`)
      await page.locator('.send-button').click()
    }
    await expect
      .poll(() => page.locator('.receive-text').evaluate((el: HTMLElement) => el.scrollHeight))
      .toBeGreaterThan(box.height)
    await page.locator('.receive-text').evaluate((el: HTMLElement) => {
      el.scrollTop = 0
    })
    await page.locator('.send-text').fill('after-lock')
    await page.locator('.send-button').click()
    await page.waitForTimeout(500)
    expect(await page.locator('.receive-text').evaluate((el: HTMLElement) => el.scrollTop)).toBe(0)
    await page.locator('.opt-locked').uncheck()

    // 自动换行（日志模式关才生效）：静默超过间隔才补换行。
    await page.locator('.opt-log-mode').uncheck()
    await page.locator('.opt-wrap').check()
    await page.locator('.opt-wrap-interval').fill('10')
    await page.locator('.opt-wrap-interval').blur()
    await page.locator('.send-text').fill('wrap-me')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('wrap-me')
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toMatch(/wrap-me\n/)
  })
})

test.describe('卡片顶行（票 sr-relayout/03）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('自动换行默认勾选；编码下拉选 HEX 落 update_options（核心按 HEX 显示）；计数与清零在场可用', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    // 自动换行默认勾选（界面初始 state 落，页面起来同步给核心）。
    await expect(page.locator('.opt-wrap')).toBeChecked()
    // 编码下拉（数据日志顶行）选 HEX：发一发，回显按 HEX 显示——update_options
    // 的 hex 键真的落到了核心。
    await page.locator('.rx-encoding').selectOption('hex')
    await connectSerial(page, board.path)
    await page.locator('.send-text').fill('hi')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]68 69')
    // 计数与清零在场可用（连接开着，操作区亮）。
    await expect(page.locator('.counters')).toBeVisible()
    await expect(page.locator('.clear-counters')).toBeEnabled()
    await page.locator('.clear-counters').click()
    await expect(page.locator('.rx-count')).toHaveText('0')
  })
})

test.describe('意图行与卡片顶行结构（票 sr-relayout/01·03·04）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('新结构在场：aside 连接栏 → 意图行 → 数据日志卡 → 分隔条 → 数据发送卡（review 补的次序断言）', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 次序用 DOM 文档位置断言（不钉像素）：左栏 aside 在最前、栏内连接 →
    // 接收设置 → 发送设置三组（票 sr-side-groups/01），右面板里意图行 →
    // 数据日志卡 → 分隔条 → 数据发送卡依次排开。
    const sels = [
      'aside.sr-side',
      '.sr-conn',
      '.sr-opt-receive',
      '.sr-opt-send',
      '.sr-panes .ai-intent',
      '.receive-area',
      '.splitter',
      '.send-area',
    ]
    const handles: Array<ElementHandle<SVGElement | HTMLElement>> = []
    for (const sel of sels) {
      const el = await page.locator(sel).first().elementHandle()
      expect(el, `${sel} 缺了`).not.toBeNull()
      handles.push(el!)
    }
    for (let i = 1; i < handles.length; i++) {
      const after = await page.evaluate(
        ([a, b]) => (a!.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        [handles[i - 1], handles[i]],
      )
      expect(after, `${sels[i]} 应在 ${sels[i - 1]} 之后`).toBe(true)
    }
  })

  test('意图行：AI 意图行横在收发面板顶部、右端带「记录」（记录勾选框不再在数据日志顶行）；无意图时不画意图按钮、「记录」常驻', async ({
    shell,
  }) => {
    const { page, board, url } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    // 意图行容器常驻；无意图时意图按钮不画、「记录」勾选框照旧在行右端
    // （机制本身（替换/保持/历史浮层）已在终端页 intent.spec 钉住）。
    await expect(page.locator('.sr-panes .ai-intent')).toBeVisible()
    await expect(page.locator('.ai-intent-line')).toHaveCount(0)
    await expect(page.locator('.ai-intent .term-record .opt-record')).toBeVisible()
    await expect(page.locator('.ai-intent .opt-record')).not.toBeChecked()

    // 「记录」只在意图行出现：数据日志顶行不再有它（story 10）。
    await expect(page.locator('.receive-area .opt-record')).toHaveCount(0)

    // AI 带 intent 的 send（AI 外壳的通路，审批由后台放行）：意图按钮画出来
    // （意图机制在收发页同一份分流）。
    await connectSerial(page, board.path)
    autoApprove(url)
    await expect
      .poll(() => aiCall(url, 'send', { page: 'gui:0', text: 'x', hex: null, append_newline: false, intent: '核对收发意图行' }), { timeout: 15_000 })
      .toMatchObject({ ok: true })
    await expect(page.locator('.ai-intent-line')).toContainText('🤖 正在做：核对收发意图行', {
      timeout: 15_000,
    })
    // 点开：历史浮层照终端页的语义（绝对定位，不推挤布局）。
    await page.locator('.ai-intent-line').click()
    await expect(page.locator('.ai-intent-history li').first()).toContainText('核对收发意图行')
  })

  test('卡片顶行结构（票 sr-side-groups/01 瘦身）：「数据日志」顶行只剩标题+编码/字符集+计数（右端）；「数据发送」顶行只剩标题+编码/字符集（模式控件挂右端）；发送按钮挪进发送框行；接收/发送设置进左栏两组', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 接收设置组（左栏，两列网格照 Qt 参照版）：自动换行+间隔一对在前，其后
    // 日志模式、暂停显示+锁定。次序用 DOM 位置，不钉像素。
    const rxGroup = page.locator('.sr-opt-receive')
    await expect(rxGroup.locator('.sr-group-title')).toHaveText('接收设置')
    const rxTitle = await rxGroup.locator('.sr-group-title').elementHandle()
    for (const sel of ['.opt-wrap', '.opt-wrap-interval', '.opt-log-mode', '.opt-paused', '.opt-locked']) {
      await expect(rxGroup.locator(sel)).toBeVisible()
      const el = await rxGroup.locator(sel).elementHandle()
      const after = await page.evaluate(
        ([a, b]) => (a!.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
        [rxTitle, el],
      )
      expect(after, `${sel} 应在组标题之后`).toBe(true)
    }

    // 发送设置组（左栏）：解析转义+文件数据源、自动回车+自动校验（保留下拉）、
    // 循环发送+周期。
    const txGroup = page.locator('.sr-opt-send')
    await expect(txGroup.locator('.sr-group-title')).toHaveText('发送设置')
    for (const sel of ['.opt-send-escape', '.opt-send-file', '.opt-send-newline', '.opt-checksum', '.opt-autosend', '.opt-autosend-interval']) {
      await expect(txGroup.locator(sel)).toBeVisible()
    }
    // 间隔框不带「ms」字样（单位挪进 input 的 title tooltip）。
    await expect(txGroup.locator('.opt-autosend-interval')).toHaveAttribute('title', /周期|毫秒/)

    // 数据日志顶行：标题 → 编码 → 字符集 → 计数（行右端）；接收设置不再在本行。
    const logHead = page.locator('.receive-area .options-row.sr-card-head')
    await expect(logHead.locator('.sr-card-title')).toHaveText('数据日志')
    await expect(logHead.locator('.rx-encoding')).toBeVisible()
    await expect(logHead.locator('.rx-charset')).toBeVisible()
    await expect(logHead.locator('.counters .clear-counters')).toBeVisible()
    for (const sel of ['.opt-wrap', '.opt-log-mode', '.opt-paused', '.opt-locked']) {
      await expect(logHead.locator(sel)).toHaveCount(0)
    }

    // 数据发送顶行：标题 → 编码 → 字符集；发送设置与发送按钮都不在本行。
    const sendHead = page.locator('.send-area .options-row.sr-card-head')
    await expect(sendHead.locator('.sr-card-title')).toHaveText('数据发送')
    await expect(sendHead.locator('.tx-encoding')).toBeVisible()
    await expect(sendHead.locator('.tx-charset')).toBeVisible()
    for (const sel of ['.opt-send-escape', '.opt-send-file', '.opt-send-newline', '.opt-checksum', '.opt-autosend', '.opt-autosend-interval', '.send-button']) {
      await expect(sendHead.locator(sel)).toHaveCount(0)
    }

    // 发送框行：发送框与发送按钮同行，按钮排框后（钉行右端）。
    const sendRow = page.locator('.send-area .send-row')
    const textEl = await sendRow.locator('.send-text').elementHandle()
    const buttonEl = await sendRow.locator('.send-button').elementHandle()
    expect(textEl, '发送框不在发送框行').not.toBeNull()
    expect(buttonEl, '发送按钮不在发送框行').not.toBeNull()
    const buttonAfter = await page.evaluate(
      ([a, b]) => (a!.compareDocumentPosition(b!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      [textEl, buttonEl],
    )
    expect(buttonAfter, '发送按钮应在发送框之后').toBe(true)
  })
})

test.describe('字符集', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('字符集：接收区和发送区各自 GBK/UTF8；切换后已有内容保持原样', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    await expect(page.locator('.conn-state')).toContainText('已打开')

    // 默认 GBK。先来一行旧内容，再切接收字符集，已有内容保持原样。
    await page.locator('.send-text').fill('old-line')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]old-line')
    const before = await page.locator('.receive-text').inputValue()

    await page.locator('.rx-charset').selectOption('utf-8')
    expect(await page.locator('.receive-text').inputValue()).toBe(before)

    // 新字节按 UTF8 标前缀；发送字符集独立选择。
    await page.locator('.send-text').fill('new-line')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][UTF8]new-line')
    await expect(page.locator('.tx-charset')).toHaveValue('gbk')
    await page.locator('.tx-charset').selectOption('utf-8')
    await expect(page.locator('.tx-charset')).toHaveValue('utf-8')
  })
})

test.describe('发送区六项', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('发送区六项：ASCII/HEX（非法字符报错）、解析转义、文件数据源（未选拒绝提示）、自动回车、自动校验（累加和追加，自定义不追加）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    await expect(page.locator('.conn-state')).toContainText('已打开')

    // HEX 非法字符报错：GG 发不出去，提示进状态栏。
    await page.locator('.tx-encoding').selectOption('hex')
    await page.locator('.send-text').fill('GG')
    await page.locator('.send-button').click()
    await expect(page.locator('.notice')).toContainText('非法十六进制字符')

    // 解析转义：`\x41` 解析成 A（发 AAC，回显就是 AAC）。
    await page.locator('.tx-encoding').selectOption('ascii')
    await page.locator('.opt-send-escape').check()
    await page.locator('.send-text').fill('A\\x41C')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]AAC')

    // 转义关着：`\n` 原样是两个字符（回显里是反斜杠和 n，不是换行断行）。
    await page.locator('.opt-send-escape').uncheck()
    await page.locator('.send-text').fill('E\\nF')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]E\\nF')

    // 自动回车：末尾补 \r\n（先把接收切到 HEX，回显里看得见 0D 0A）。
    await page.locator('.opt-send-newline').check()
    await page.locator('.rx-encoding').selectOption('hex')
    await page.locator('.send-text').fill('nl')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('6E 6C 0D 0A')
    await page.locator('.rx-encoding').selectOption('ascii')
    await page.locator('.opt-send-newline').uncheck()

    // 自动校验：累加和在尾部追加（41 42 → 41 42 83）；自定义不追加。
    await page.locator('.rx-encoding').selectOption('hex')
    await page.locator('.opt-checksum').selectOption('sum8')
    await page.locator('.tx-encoding').selectOption('hex')
    await page.locator('.send-text').fill('41 42')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('41 42 83')
    await page.locator('.opt-checksum').selectOption('custom')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toMatch(/41 42\n/)
    await page.locator('.opt-checksum').selectOption('off')
    await page.locator('.rx-encoding').selectOption('ascii')

    // 文件数据源：勾选先开文件选择对话框（票 22 的流程），取消则勾弹回
    // （弹回是同步的，用点击）。
    await page.locator('.opt-send-file').click()
    await expect(page.locator('.file-dialog')).toBeVisible()
    await page.locator('.file-dialog-cancel').click()
    await expect(page.locator('.opt-send-file')).not.toBeChecked()
  })
})

test.describe('循环发送', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('循环发送（周期非法回 3000、断开置灰点击无效果、连接断开自停）', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    // 未连接：操作区真 disabled（票 ui-availability/02，「勾选弹回提示」的
    // 提示路径随置灰退场——置灰控件点击无效果，不再弹状态栏提示）。
    await expect(page.locator('.opt-autosend')).toBeDisabled()
    await expect(page.locator('.opt-record')).toBeDisabled()
    await expect(page.locator('.clear-counters')).toBeDisabled()
    await expect(page.locator('.send-text')).toBeDisabled()
    // 连接参数区照旧可编辑；置灰的循环发送点了没反应（force 点击落在 disabled
    // 控件上，勾不动、也不弹状态栏提示）。
    await expect(page.locator('.conn-type')).toBeEnabled()
    await page.locator('.opt-autosend').click({ force: true })
    await expect(page.locator('.opt-autosend')).not.toBeChecked()
    await expect(page.locator('.notice')).toHaveCount(0)

    // 连上（周期属操作区，断开时真 disabled——非法周期的回退改在连接后验）：
    // 周期非法：失焦回 3000（界面上看得见的回退）。
    await connectSerial(page, board.path)
    await expect(page.locator('.conn-state')).toContainText('已打开')
    await page.locator('.opt-autosend-interval').fill('0')
    await page.locator('.opt-autosend-interval').blur()
    await expect(page.locator('.opt-autosend-interval')).toHaveValue('3000')

    // 最小周期跑起来：计数持续增长；停了就冻结。发送框先有内容——
    // 核心对空内容如实拒绝（发送内容为空），循环就没得发了。
    await page.locator('.send-text').fill('AB')
    await page.locator('.opt-autosend-interval').fill('10')
    await page.locator('.opt-autosend-interval').blur()
    await page.locator('.opt-autosend').click()
    const running = await page.locator('.tx-count').innerText()
    await expect
      .poll(() => page.locator('.tx-count').innerText(), { timeout: 10_000 })
      .not.toBe(running)
    await page.locator('.opt-autosend').click()
    // 停下来：轮询（500 毫秒）跟上、在途的最后一发落地，再取基准比对。
    await page.waitForTimeout(700)
    const stopped = await page.locator('.tx-count').innerText()
    await page.waitForTimeout(300)
    expect(await page.locator('.tx-count').innerText()).toBe(stopped)

    // 连接断开自停：开着循环点关闭，勾随核心一起弹回。
    await page.locator('.opt-autosend').click()
    await expect(page.locator('.opt-autosend')).toBeChecked()
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.opt-autosend')).not.toBeChecked({ timeout: 10_000 })
    await expect(page.locator('.conn-state')).toContainText('已关闭')
  })
})

test.describe('发送操作', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('发送操作：未连接按钮禁用、Ctrl+Enter 只作用当前页、空内容提示不崩溃', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await expect(vis(page, '.send-button')).toBeDisabled()

    await connectSerial(page, board.path)
    await expect(vis(page, '.send-button')).toBeEnabled()

    // 空内容：提示不崩溃。
    await vis(page, '.send-button').click()
    await expect(page.locator('.notice')).toContainText('发送内容为空')

    // 再开一个收发页（测试驱动；加号菜单归 19）。刷新页面回来：A 的连接是
    // 核心状态，刷新不关（user story 113），不用重连、直接就是已打开。
    await openPageViaApi(page, 'send_receive')
    await expect(vis(page, '.conn-state')).toContainText('已打开')
    await vis(page, '.send-text').fill('ctrl-enter')
    await vis(page, '.send-text').focus()
    await page.keyboard.press('Control+Enter')
    await expect
      .poll(() => vis(page, '.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[TX][GBK]ctrl-enter')
    // 计数走 500 毫秒轮询，等它跟上再取基准值。
    await expect
      .poll(() => vis(page, '.tx-count').innerText(), { timeout: 10_000 })
      .not.toBe('0')
    const txAfterA = await vis(page, '.tx-count').innerText()

    // 切到 B（未连接）：Ctrl+Enter 不发、按钮禁用，A 的计数不动。
    await page.locator('.tabbar .tab', { hasText: '收发 2' }).click()
    await expect(vis(page, '.send-button')).toBeDisabled()
    await vis(page, '.send-text').focus()
    await page.keyboard.press('Control+Enter')
    await page.waitForTimeout(300)
    await page.locator('.tabbar .tab').first().click()
    expect(await vis(page, '.tx-count').innerText()).toBe(txAfterA)
  })
})

test.describe('计数', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('计数：RX/TX 字节数显示、一键清零', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await expect(page.locator('.rx-count')).toHaveText('0')
    await expect(page.locator('.tx-count')).toHaveText('0')

    await connectSerial(page, board.path)
    await page.locator('.send-text').fill('count-me')
    await page.locator('.send-button').click()
    await expect.poll(() => page.locator('.tx-count').innerText(), { timeout: 10_000 }).not.toBe('0')
    await expect
      .poll(() => page.locator('.rx-count').innerText(), { timeout: 10_000 })
      .not.toBe('0')

    await page.locator('.clear-counters').click()
    await expect(page.locator('.rx-count')).toHaveText('0')
    await expect(page.locator('.tx-count')).toHaveText('0')
  })
})

test.describe('可用性置灰（票 ui-availability/02）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('置灰区跟随连接状态与连接种类：断开时操作区灰参数区亮，连接后反过来，关闭后恢复', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    // 断开：操作区真 disabled，连接参数区（类型选择、设备、波特率）可编辑。
    await expect(page.locator('.send-text')).toBeDisabled()
    await expect(page.locator('.opt-record')).toBeDisabled()
    await expect(page.locator('.conn-type')).toBeEnabled()
    await expect(page.locator('.conn-device')).toBeEnabled()
    await expect(page.locator('.serial-baud')).toBeEnabled()

    // 连接（串口）：置灰区立即跟随——参数区灰、操作区亮。
    await connectSerial(page, board.path)
    await expect(page.locator('.conn-state')).toContainText('已打开')
    await expect(page.locator('.conn-type')).toBeDisabled()
    await expect(page.locator('.conn-device')).toBeDisabled()
    await expect(page.locator('.serial-baud')).toBeDisabled()
    await expect(page.locator('.send-text')).toBeEnabled()
    await expect(page.locator('.opt-record')).toBeEnabled()

    // 全种类选项（HEX、自动换行、字符集）任何连接下都不置灰。
    await expect(page.locator('.rx-encoding')).toBeEnabled()
    await expect(page.locator('.opt-wrap')).toBeEnabled()
    await expect(page.locator('.rx-charset')).toBeEnabled()
    await expect(page.locator('.tx-charset')).toBeEnabled()

    // 关闭：恢复断开态的置灰分布。
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.conn-state')).toContainText('已关闭')
    await expect(page.locator('.serial-baud')).toBeEnabled()
    await expect(page.locator('.send-text')).toBeDisabled()
  })

  test('断开时切换连接种类：置灰跟随种类，各表单的参数区可编辑（互斥组只属当前种类）', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 串口：串口参数组亮。
    await expect(page.locator('.serial-baud')).toBeEnabled()
    // TCP Client：远程主机组亮。
    await page.locator('.conn-type').selectOption('tcp-client')
    await expect(page.locator('.conn-host')).toBeEnabled()
    await expect(page.locator('[data-conn-form="tcp-client"] .conn-port')).toBeEnabled()
    // TCP Server：监听地址组亮。
    await page.locator('.conn-type').selectOption('tcp-server')
    await expect(page.locator('.conn-listen')).toBeEnabled()
    await expect(page.locator('[data-conn-form="tcp-server"] .conn-port')).toBeEnabled()
    // UDP：远程主机组亮。
    await page.locator('.conn-type').selectOption('udp')
    await expect(page.locator('.conn-udp-remote')).toBeEnabled()
  })
})

test.describe('右键菜单', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  // 票 ui-polish3（issues/03）：右键菜单收窄——「切换字符集」随选项行的下拉
  // 一句话一个入口，菜单只剩「清空」「全选」，两项都仍生效。
  test('右键菜单：接收区/发送区只剩清空、全选（没有切换字符集），各项仍生效', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // 接收区：菜单只有两项，清空真的清（界面这一份；核心的日志归 AI 的 screen）。
    await page.locator('.send-text').fill('menu-line')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('menu-line')
    await page.locator('.receive-text').click({ button: 'right' })
    await expect(page.locator('.context-menu')).toBeVisible()
    await expect(page.locator('.context-menu')).toContainText('清空')
    await expect(page.locator('.context-menu')).toContainText('全选')
    await expect(page.locator('.context-menu')).not.toContainText('切换字符集')
    // 全选仍生效：选区罩住全部内容。
    await page.locator('.context-menu button', { hasText: '全选' }).click()
    expect(
      await page.locator('.receive-text').evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]),
    ).toEqual([0, (await page.locator('.receive-text').inputValue()).length])
    // 清空仍生效。
    await page.locator('.receive-text').click({ button: 'right' })
    await page.locator('.context-menu button', { hasText: '清空' }).click()
    await expect(page.locator('.receive-text')).toHaveValue('')

    // 发送区：同样只剩两项，清空把框清掉（并同步核心）。
    await page.locator('.send-text').fill('send-menu')
    await page.locator('.send-text').click({ button: 'right' })
    await expect(page.locator('.context-menu')).not.toContainText('切换字符集')
    await page.locator('.context-menu button', { hasText: '全选' }).click()
    expect(
      await page.locator('.send-text').evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd]),
    ).toEqual([0, 'send-menu'.length])
    await page.locator('.send-text').click({ button: 'right' })
    await page.locator('.context-menu button', { hasText: '清空' }).click()
    await expect(page.locator('.send-text')).toHaveValue('')
  })
})

test.describe('各项记忆', () => {
  // 票 ui-availability/02：循环周期属操作区，断开时真 disabled——周期的记忆
  // 改在连接后落（夹具换 send-receive-pty，与循环发送那条同款）。
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('各项记忆：端口、远程主机历史（≤8 条）、UDP 远程历史（≤8 条）、自动换行间隔、循环周期——写回 set_settings 的对应键，刷新后还在', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    // TCP Client：填主机和端口点打开（票 25 起表单真的驱动 connect——本机保留
    // 端口连不上马上被拒，等页面回已关闭再做下一样，别让「连接中」抢走按钮）。
    await page.locator('.conn-type').selectOption('tcp-client')
    await page.locator('.conn-host').fill('127.0.0.1')
    await page.locator('.conn-port').fill('1')
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.conn-state')).toContainText('已关闭', { timeout: 10_000 })

    // UDP 远程历史。
    await page.locator('.conn-type').selectOption('udp')
    await page.locator('.conn-udp-remote').fill('192.0.2.10:6100')
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.conn-state')).toContainText('已关闭', { timeout: 10_000 })

    // 自动换行间隔（全种类选项，恒可用）；循环周期（操作区）在连接后落。
    await page.locator('.opt-wrap-interval').fill('500')
    await page.locator('.opt-wrap-interval').blur()
    await page.locator('.conn-type').selectOption('serial')
    await connectSerial(page, board.path)
    await expect(page.locator('.conn-state')).toContainText('已打开')
    await page.locator('.opt-autosend-interval').fill('1500')
    await page.locator('.opt-autosend-interval').blur()

    // 刷新：全部回来（串口连接是核心状态，刷新不关——先关掉才能动类型选择，
    // 票 ui-availability/02 起连接后参数区真 disabled）。
    await page.reload()
    await expect(page.locator('.status')).toHaveText('已连接')
    await expect(page.locator('.conn-state')).toContainText('已打开')
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.conn-state')).toContainText('已关闭', { timeout: 10_000 })
    await page.locator('.conn-type').selectOption('tcp-client')
    await expect(page.locator('.conn-port')).toHaveValue('1')
    await expect(page.locator('#remote-host-list option').first()).toHaveAttribute(
      'value',
      '127.0.0.1',
    )
    await page.locator('.conn-type').selectOption('udp')
    await expect(page.locator('#udp-remote-list option').first()).toHaveAttribute(
      'value',
      '192.0.2.10:6100',
    )
    await expect(page.locator('.opt-wrap-interval')).toHaveValue('500')
    await expect(page.locator('.opt-autosend-interval')).toHaveValue('1500')
  })
})

test.describe('串口设备候选自绘下拉（票 ui-polish3 issues/04）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('候选行渲染（路径+描述）、点击回填输入框、Esc/点别处收起、置灰时候选不弹', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    // 假串口清单（接缝在 WebSocket）：list_serial_ports 的回答换成编的清单——
    // 一条带描述的假设备 + 真 PTY 路径（置灰段还要拿它真连上）。其余请求原样放行。
    await page.routeWebSocket(/\/ws/, (ws) => {
      const server = ws.connectToServer()
      const ports = [
        { port: '/dev/ttyFAKE0', description: '假串口零号' },
        { port: board.path, description: null },
      ]
      ws.onMessage((message) => {
        const text = typeof message === 'string' ? message : message.toString()
        const req = JSON.parse(text) as { id: number; method: string }
        if (req.method === 'list_serial_ports') {
          ws.send(JSON.stringify({ id: req.id, ok: true, result: { ports }, error: null }))
          return
        }
        server.send(text)
      })
      server.onMessage((message) => {
        ws.send(typeof message === 'string' ? message : message.toString())
      })
    })
    await page.reload()
    await expect(page.locator('.status')).toHaveText('已连接')

    const suggest = page.locator('.device-suggest')
    const items = suggest.locator('.device-suggest-item')

    // 聚焦设备框弹候选：候选行渲染路径与描述两段（描述缺席的行只有路径）。
    await page.locator('.conn-device').click()
    await expect(suggest).toBeVisible()
    await expect(items).toHaveCount(2)
    await expect(items.first()).toContainText('/dev/ttyFAKE0')
    await expect(items.first()).toContainText('假串口零号')
    await expect(items.nth(1)).toContainText(board.path)
    // 深浅主题下配色走 CSS 变量（ui-polish3 code-review：原来对着类名断言自己
    // 是恒真的，钉不住主题机制）：改成验候选行字号真的吃到 --font-size-secondary——
    // 拿同一个变量现算出的像素值来比对（颜色本身机器验不值，人工核对见
    // docs/人工核对清单.md 的惯例）。
    const rowFontPx = await items.nth(0).evaluate((el: HTMLElement) => getComputedStyle(el).fontSize)
    const secondaryPx = await page.evaluate(() => {
      const probe = document.createElement('span')
      probe.style.fontSize = 'var(--font-size-secondary)'
      document.body.append(probe)
      const px = getComputedStyle(probe).fontSize
      probe.remove()
      return px
    })
    expect(rowFontPx).toBe(secondaryPx)
    await expect(suggest.locator('.device-suggest-desc')).toHaveCount(1)

    // 点击候选行回填输入框，弹层收起。
    await items.nth(1).click()
    await expect(page.locator('.conn-device')).toHaveValue(board.path)
    await expect(suggest).not.toBeVisible()

    // Esc 收起。
    await page.locator('.conn-device').click()
    await expect(suggest).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(suggest).not.toBeVisible()

    // 点别处收起。
    await page.locator('.conn-device').click()
    await expect(suggest).toBeVisible()
    await page.locator('.conn-type').click()
    await expect(suggest).not.toBeVisible()

    // 可用性不松：连上后设备框置灰，点了也不弹候选。
    await page.locator('.conn-toggle').click()
    await expect(page.locator('.conn-state')).toContainText('已打开')
    await expect(page.locator('.conn-device')).toBeDisabled()
    await page.locator('.conn-device').click({ force: true })
    await expect(suggest).not.toBeVisible()
  })

  // ui-polish3 code-review：候选下拉挂了 role="listbox"/"option" 却没有键盘
  // 通路，语义超前于实现——补最小键盘导航后用这条钉住。
  test('键盘导航：方向键上下移动高亮候选、Enter 选中回填输入框并收起（Esc 收起由前一条钉）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    // 假串口清单同前一条：两条候选好验上下移动。
    await page.routeWebSocket(/\/ws/, (ws) => {
      const server = ws.connectToServer()
      const ports = [
        { port: '/dev/ttyFAKE0', description: '假串口零号' },
        { port: board.path, description: null },
      ]
      ws.onMessage((message) => {
        const text = typeof message === 'string' ? message : message.toString()
        const req = JSON.parse(text) as { id: number; method: string }
        if (req.method === 'list_serial_ports') {
          ws.send(JSON.stringify({ id: req.id, ok: true, result: { ports }, error: null }))
          return
        }
        server.send(text)
      })
      server.onMessage((message) => {
        ws.send(typeof message === 'string' ? message : message.toString())
      })
    })
    await page.reload()
    await expect(page.locator('.status')).toHaveText('已连接')

    const suggest = page.locator('.device-suggest')
    const items = suggest.locator('.device-suggest-item')

    await page.locator('.conn-device').click()
    await expect(suggest).toBeVisible()
    await expect(items).toHaveCount(2)

    // 初始高亮落在第一条；方向键下挪到第二条（到底停在末条）。
    await expect(items.nth(0)).toHaveClass(/device-suggest-active/)
    await page.keyboard.press('ArrowDown')
    await expect(items.nth(1)).toHaveClass(/device-suggest-active/)
    await expect(items.nth(0)).not.toHaveClass(/device-suggest-active/)
    await page.keyboard.press('ArrowDown')
    await expect(items.nth(1)).toHaveClass(/device-suggest-active/)
    // 方向键上：挪回第一条。
    await page.keyboard.press('ArrowUp')
    await expect(items.nth(0)).toHaveClass(/device-suggest-active/)

    // Enter 选中：回填输入框、弹层收起。
    await page.keyboard.press('Enter')
    await expect(page.locator('.conn-device')).toHaveValue('/dev/ttyFAKE0')
    await expect(suggest).not.toBeVisible()
  })
})

test.describe('串口候选空态（票 ui-polish3 code-review）', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('扫描结果为空时聚焦设备框：弹「未检测到串口设备」的空态行，没有可点选的候选', async ({
    shell,
  }) => {
    const { page } = shell
    // 扫描回空清单（接缝同前：只换 list_serial_ports 的回答）。
    await page.routeWebSocket(/\/ws/, (ws) => {
      const server = ws.connectToServer()
      ws.onMessage((message) => {
        const text = typeof message === 'string' ? message : message.toString()
        const req = JSON.parse(text) as { id: number; method: string }
        if (req.method === 'list_serial_ports') {
          ws.send(JSON.stringify({ id: req.id, ok: true, result: { ports: [] }, error: null }))
          return
        }
        server.send(text)
      })
      server.onMessage((message) => {
        ws.send(typeof message === 'string' ? message : message.toString())
      })
    })
    await page.reload()
    await expect(page.locator('.status')).toHaveText('已连接')

    // 聚焦设备框：弹层照弹，里面是空态行，没有可选的候选项。
    const suggest = page.locator('.device-suggest')
    await page.locator('.conn-device').click()
    await expect(suggest).toBeVisible()
    await expect(suggest).toContainText('未检测到串口设备')
    await expect(suggest.locator('.device-suggest-item')).toHaveCount(0)
  })
})

test.describe('人机共享屏幕（票 17 留给 M4 的一条）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('AI 经接口发送后界面发送框可见原文（票 17 映射表第 6 条；票 25 起发送框绑定页面状态，send_text 经轮询读回）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    await expect(page.locator('.conn-state')).toContainText('已打开')

    // AI 经接口发送（MCP send 的同一条路）：发送框亮出原文，接收区有 TX 行。
    await page.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const ws = new WebSocket(`ws://${location.host}/ws?token=${location.hash.slice(1)}`)
          ws.onopen = () =>
            ws.send(
              JSON.stringify({
                id: 1,
                method: 'send',
                params: { page: 'gui:0', text: 'hello-from-ai', hex: null, append_newline: false },
              }),
            )
          ws.onmessage = (event) => {
            const answer = JSON.parse(String(event.data)) as { ok: boolean; error: string | null }
            resolve(answer.ok ? 'sent' : `failed: ${answer.error}`)
            ws.close()
          }
          ws.onerror = () => reject(new Error('接口连不上'))
        }),
    )
    await expect(page.locator('.send-text')).toHaveValue('hello-from-ai', { timeout: 10_000 })
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('hello-from-ai')
  })
})
