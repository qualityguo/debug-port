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
// 表单驱动 connect 的端到端用本机回环的真服务钉（node:net 充当对面）。票
// panel-create-draft/02 起「＋ 新建连接」面板只管新建；plus-direct-create/01
// 面板随草稿退役、建页回归「+」直建——四类型的表单场景改走页签「⋯」弹层的
// 连接表单（与页面连接段同一份皮与 connect 载荷），建页走「+」菜单/接口夹具，
// 场景里要动已有页面连接的走本地接口。

import dgram from 'node:dgram'
import net from 'node:net'
import { join } from 'node:path'
import { expect, type ElementHandle, type Page } from '@playwright/test'
import { callMethod, connectSerial, openConnPop, openPlusMenu, test, waitPageState } from './harness'

/** 标题恰好是这几个字的标签（tab-shell 同款）：页签可见文本恒页名
 *  （2026-12-19 用户口径：连接状态不进标题），连没连都成立。 */
const tabOf = (page: Page, title: string) =>
  page.locator(`.tab:has(.tab-title:text-is("${title}"))`)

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

/** 可见页面槽里的控件：两个页面同时挂着时（没选中的隐藏），不误中隐藏那份。 */
function vis(page: Page, selector: string) {
  return page.locator(`.page-slot:not([hidden]) ${selector}`)
}

/** 页签「⋯」弹层里的连接表单宿主（plus-direct-create/01 起唯一带表单的浮层
 *  ——草稿退役）：表单语义与 connect 载荷归这层钉。 */
function connPop(page: Page) {
  return page.locator('.conn-pop')
}

/** 经接口在实例上开一个新页面（测试驱动；建页的界面入口是「+」菜单，
 *  专属场景归 tab-shell/config-popup）。 */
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

  test('连接区：四种连接类型切换表单——串口（波特率/数据位/停止位/校验/流控全参数）、TCP Client（远程主机+端口）、TCP Server（本机地址+端口）、UDP（本机地址+端口，远程主机管发送目标）；非法端口拦连接——页签「⋯」弹层的连接表单承载（草稿退役，plus-direct-create/01）', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 串口表单（「⋯」弹层的连接段承载）：设备 + 全参数（票 25：五样控件
    // 解锁，参数进 connect）。选项表两页共用 serialOptions.ts（评审 A）：
    // 数据位四档照旧版顺序，停止位是诚实集合（核心只收 1/2，旧版的 1.5 核心
    // 不支持，两页都不给）。
    const pop = connPop(page)
    await openConnPop(page, '收发')
    await expect(pop.locator('[data-conn-form="serial"]')).toBeVisible()
    await expect(pop.locator('.serial-baud')).toBeEnabled()
    await expect(pop.locator('.serial-baud')).toHaveValue('115200')
    await expect(pop.locator('.serial-data-bits option')).toHaveText(['8', '7', '6', '5'])
    await expect(pop.locator('.serial-stop-bits option')).toHaveText(['1', '2'])
    await expect(pop.locator('.serial-parity option')).toHaveText(['无', '奇', '偶'])
    await expect(pop.locator('.serial-flow-control option')).toHaveText([
      '无',
      'RTS-CTS',
      'XON-XOFF',
    ])

    // 切到 TCP Client：远程主机 + 端口。
    await pop.locator('.conn-type').selectOption('tcp-client')
    await expect(pop.locator('[data-conn-form="tcp-client"]')).toBeVisible()
    await expect(pop.locator('[data-conn-form="serial"]')).toHaveCount(0)

    // 非法端口被拦：99999 不完整，点「连接」页内报 danger 提示、连接不发起
    // （草稿「完整性置灰」的职责由这层承接——页面表单的既有校验）。
    await pop.locator('.conn-host').fill('127.0.0.1')
    await pop.locator('[data-conn-form="tcp-client"] .conn-port').fill('99999')
    await pop.locator('.conn-toggle').click()
    await expect(page.locator('.notice')).toContainText('端口非法')

    // 表单驱动 connect 的端到端（票 25）：本机起一个真 TCP 服务填进表单，
    // 「连接」按表单连上。开连接是异步的；页面体的发送（pointerdown）会
    // 收掉开着的弹层（外点语义）——先收弹层再发。
    const received: string[] = []
    const server = net.createServer((socket) => {
      socket.on('data', (data) => received.push(data.toString()))
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const serverPort = String((server.address() as net.AddressInfo).port)
    await pop.locator('[data-conn-form="tcp-client"] .conn-port').fill(serverPort)
    await pop.locator('.conn-toggle').click()
    await waitPageState(page, 'gui:0', 'open')
    // 连上（夹具走接口）：可见文本恒页名，摘要在悬停全文。
    const connectedTab = page.locator('.tabbar .tab', { hasText: '收发 1' })
    await expect(connectedTab).toBeVisible()
    await expect(connectedTab.locator('.tab-title')).toHaveAttribute(
      'title',
      `TCP Client · 127.0.0.1:${serverPort}`,
    )
    await page.locator('.statusbar').click()
    await expect(pop).toHaveCount(0)
    await page.locator('.send-text').fill('form-to-core')
    await page.locator('.send-button').click()
    await expect.poll(() => received.join(''), { timeout: 10_000 }).toContain('form-to-core')
    server.close()

    // TCP Server：本机地址 + 端口 + 客户端栏（客户端栏挂在数据发送顶行，页面）。
    // 重开弹层先断开（脚部的既有路），换型再连——监听打开即建立。
    await openConnPop(page, '收发 1')
    await pop.locator('.conn-toggle').click()
    await waitPageState(page, 'gui:0', 'closed')
    await pop.locator('.conn-type').selectOption('tcp-server')
    await expect(pop.locator('[data-conn-form="tcp-server"]')).toBeVisible()
    await pop.locator('[data-conn-form="tcp-server"] .conn-port').fill('25700')
    await pop.locator('.conn-toggle').click()
    await waitPageState(page, 'gui:0', 'open')
    await expect(page.locator('.tabbar .tab', { hasText: '收发 1' })).toBeVisible()
    await page.locator('.statusbar').click()
    await expect(pop).toHaveCount(0)
    await expect(page.locator('.page-slot:not([hidden]) .client-bar')).toBeVisible()

    // UDP：本机地址 + 端口（2026-12 双地址恢复：host/port 是本机 bind 收口，
    // 远程主机栏只管发往哪儿）。端口非法被拦：0 不算端口——点了弹 danger。
    // 本机 bind 得绑得上：地址取枚举里的现值（本机地址），端口拿刚腾出来的。
    await openConnPop(page, '收发 1')
    await pop.locator('.conn-toggle').click()
    await waitPageState(page, 'gui:0', 'closed')
    await pop.locator('.conn-type').selectOption('udp')
    await expect(pop.locator('[data-conn-form="udp"]')).toBeVisible()
    await pop.locator('[data-conn-form="udp"] .conn-port').fill('0')
    await pop.locator('.conn-toggle').click()
    await expect(page.locator('.notice')).toContainText('端口非法')
    const bindProbe = dgram.createSocket('udp4')
    await new Promise<void>((resolve) => bindProbe.bind(0, '127.0.0.1', resolve))
    const bindPort = String((bindProbe.address() as net.AddressInfo).port)
    bindProbe.close()
    const bindHost = await pop.locator('[data-conn-form="udp"] .conn-listen').inputValue()
    await pop.locator('[data-conn-form="udp"] .conn-port').fill(bindPort)
    await pop.locator('.conn-toggle').click()
    await waitPageState(page, 'gui:0', 'open')
    await expect(page.locator('.tabbar .tab', { hasText: '收发 1' })).toBeVisible()
    await expect(page.locator('.tabbar .tab', { hasText: '收发 1' }).locator('.tab-title')).toHaveAttribute(
      'title',
      `UDP · ${bindHost}:${bindPort}`,
    )
    await page.locator('.statusbar').click()
    await expect(pop).toHaveCount(0)
    // 远程主机栏在页面上；发送目标端到端（2026-12 双地址恢复）：本机起一个
    // UDP 收端填进远程主机栏，发送框的字节以数据报到得了对面（连接开着也能
    // 改目标，旧 remote_edit 语义）。
    await expect(page.locator('.page-slot:not([hidden]) .sr-target')).toBeVisible()
    const udpReceived: string[] = []
    const sink = dgram.createSocket('udp4')
    sink.on('message', (msg) => udpReceived.push(msg.toString()))
    await new Promise<void>((resolve) => sink.bind(0, '127.0.0.1', resolve))
    const sinkPort = (sink.address() as net.AddressInfo).port
    await page.locator('.page-slot:not([hidden]) .conn-udp-remote').fill(`127.0.0.1:${sinkPort}`)
    await page.locator('.send-text').fill('udp-form-to-peer')
    await page.locator('.send-button').click()
    await expect.poll(() => udpReceived.join(''), { timeout: 10_000 }).toContain('udp-form-to-peer')
    sink.close()
  })
})

test.describe('串口扫描：启动时先扫一遍，随后定时轮询喂原生下拉', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('串口扫描：启动时 list_serial_ports、SERIAL_SCAN_MS 节奏定时轮询（数量变化提示归 vitest，本机枚举不出动态串口）', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 盯着外壳的 WebSocket，数 list_serial_ports 请求：重载后有「启动时」那一次，
    // 两秒一个周期的轮询跟上。「点开下拉才扫」随自绘候选下拉退役
    // （票 sr-side-groups/02）——原生下拉靠常驻轮询保持清单新鲜。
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
    // 轮询节奏：起步的扫描之外，一个多周期（2s）里至少再来两遍。
    const afterStart = scans.length
    await expect
      .poll(() => scans.length, { timeout: 6_000 })
      .toBeGreaterThanOrEqual(afterStart + 2)
  })
})

test.describe('连接三态显示与调试机拔出', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('连接三态显示：已关闭/连接中/已打开与原因；串口拔出、远端断开时自动回已关闭并提示', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    // 未连接：页签是页名，连接看页签连接点与状态栏（面板只管新建——
    // panel-create-draft/01 职责分离）。
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText('收发 1')

    // 连上：页签文本恒页名，「类型 · 目标」摘要退到悬停全文（title 属性）。
    await connectSerial(page, board.path)
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText('收发 1')
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveAttribute(
      'title',
      `串口 · ${board.path}`,
    )

    // 拔出调试机：连接自动回已关闭，连接点翻灰，状态栏有提示（带原因）。
    board.unplug()
    await expect(page.locator('.notice')).toContainText('连接已断开', { timeout: 15_000 })
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveText('收发 1', { timeout: 15_000 })
    await expect(page.locator('.tabbar .tab .tab-title')).toHaveAttribute('title', '收发 1', {
      timeout: 15_000,
    })
  })
})

test.describe('TCP Server 客户端栏', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('TCP Server 客户端栏：客户端列表（PageInfo.clients）、选一个或「全部」断开；断开不存在的对端不出错（真客户端连入的端到端另见票 25 的场景）', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 「+」菜单建一条收发页、⋯ 弹层里切 TCP Server 连上（监听打开即建立；
    // 建页与连接分离——plus-direct-create/01）：客户端栏在它的页面上。占一个
    // 端口再放手填进表单。
    const probe = net.createServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const serverPort = (probe.address() as net.AddressInfo).port
    await new Promise<void>((resolve) => probe.close(() => resolve()))
    await openPlusMenu(page)
    await page.locator('.tab-menu').getByRole('menuitem', { name: '收发页' }).click()
    await expect(page.locator('.tabbar .tab', { hasText: '收发 2' })).toHaveClass(/tab-current/)
    await openConnPop(page, '收发 2')
    const pop = connPop(page)
    await pop.locator('.conn-type').selectOption('tcp-server')
    await pop.locator('[data-conn-form="tcp-server"] .conn-port').fill(String(serverPort))
    await pop.locator('.conn-toggle').click()
    await waitPageState(page, 'gui:1', 'open')
    await expect(page.locator('.tabbar .tab', { hasText: '收发 2' })).toBeVisible()
    // 没有客户端：下拉里只有「全部」（两页都挂着，页面体控件按可见槽取）。
    await expect(vis(page, '.client-select')).toBeVisible()
    await expect(vis(page, '.client-select option')).toHaveCount(1)

    // 「全部」断开：对端不存在也不出错（核心对没有客户端的页面什么都不发生）。
    await vis(page, '.client-disconnect').click()
    await expect(page.locator('.notice')).toContainText('已断开全部客户端')
    // 断掉监听（接口触发）：页签退回页名。
    await callMethod(page, 'connect', { page: 'gui:1', open: false })
    await waitPageState(page, 'gui:1', 'closed')
    await expect(tabOf(page, '收发 2')).toBeVisible()
  })
})

test.describe('TCP Server 端到端（票 25）', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('TCP Server 端到端：起 TCP Server 页，本机 client 连入，客户端栏可见、选断生效', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 占一个端口再放手，「+」菜单建一条收发页、⋯ 弹层里切 TCP Server 连上
    // （监听打开即建立；建页与连接分离，plus-direct-create/01）。本机地址明确
    // 选 127.0.0.1，让本机 client 照同一个地址连入。
    const probe = net.createServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const serverPort = (probe.address() as net.AddressInfo).port
    await new Promise<void>((resolve) => probe.close(() => resolve()))
    await openPlusMenu(page)
    await page.locator('.tab-menu').getByRole('menuitem', { name: '收发页' }).click()
    await expect(page.locator('.tabbar .tab', { hasText: '收发 2' })).toHaveClass(/tab-current/)
    await openConnPop(page, '收发 2')
    const pop = connPop(page)
    await pop.locator('.conn-type').selectOption('tcp-server')
    await pop.locator('.conn-listen').selectOption('127.0.0.1')
    await pop.locator('[data-conn-form="tcp-server"] .conn-port').fill(String(serverPort))
    await pop.locator('.conn-toggle').click()
    await waitPageState(page, 'gui:1', 'open')
    // 页签文本恒页名（摘要在悬停全文）；后面的客户端栏挂在数据发送顶行。
    const listenTab = page.locator('.tabbar .tab', { hasText: '收发 2' })
    await expect(listenTab).toBeVisible()
    await expect(listenTab.locator('.tab-title')).toHaveAttribute(
      'title',
      `TCP Server · 127.0.0.1:${serverPort}`,
    )

    // 本机 client 连入：客户端栏看得见它（列表随轮询的 PageInfo.clients 来；
    // 两页都挂着，页面体控件按可见槽取）。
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
    await expect(vis(page, '.client-select')).toContainText(peer, { timeout: 10_000 })

    // 选中它断开：真断（client 那头看到连接关了），列表也少它。
    await vis(page, '.client-select').selectOption(peer)
    await vis(page, '.client-disconnect').click()
    await expect(page.locator('.notice')).toContainText(`已断开 ${peer}`)
    await expect.poll(() => kicked, { timeout: 10_000 }).toBe(true)
    await expect(vis(page, '.client-select option')).toHaveCount(1, { timeout: 10_000 })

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
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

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

    // 记录：面板里空路径点开始保存被拒并提示（未选路径不落盘——老语义的
    // 面板版），Esc 收层收尾。
    await page.locator('.term-download').click()
    await page.locator('.record-pop .record-live-start').click()
    await expect(page.locator('.notice')).toContainText('请先选择保存路径')
    await page.keyboard.press('Escape')
    await expect(page.locator('.record-pop')).toHaveCount(0)

    // 暂停显示（数据日志卡头的两态图标，票 config-popup/03）：显示与计数停住；
    // 取消后恢复（调试机持续说话的替身见 D6 场景，这里用一发暂停后的回显缺失
    // 来钉 RX 半边：暂停期间的 RX 不上屏）。
    await page.locator('.send-text').fill('before-pause')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]before-pause')
    // 计数走 500 毫秒的轮询，先等它跟上再取「冻结前」的值。
    await page.waitForTimeout(600)
    const pause = page.locator('.icon-paused')
    // 显示中：⏸ 灰（不亮）；点击后 ▶ 常亮（aria-pressed 跟随）。
    await pause.click()
    await expect(pause).toHaveClass(/icon-btn-lit/)
    await expect(pause).toHaveAttribute('aria-pressed', 'true')
    const frozen = await page.locator('.receive-text').inputValue()
    const frozenRx = await page.locator('.rx-count').innerText()
    const frozenTx = await page.locator('.tx-count').innerText()
    await page.locator('.send-text').fill('while-paused')
    await page.locator('.send-button').click()
    await page.waitForTimeout(700)
    // 评审 B：暂停对 TX 也是全停——TX 计数与回显都不动（字节照常出去）。
    expect(await page.locator('.rx-count').innerText()).toBe(frozenRx)
    expect(await page.locator('.tx-count').innerText()).toBe(frozenTx)
    // 取消恢复（再点 ▶，图标回灰）：暂停期间调试机回的话不会补上来，新的
    // 一帧才上屏。
    await pause.click()
    await expect(pause).not.toHaveClass(/icon-btn-lit/)
    await expect(pause).toHaveAttribute('aria-pressed', 'false')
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

    // 锁定（卡头图标常亮开关，票 config-popup/03）：往上翻时不被新数据拽回底部。
    await page.locator('.icon-locked').click()
    await expect(page.locator('.icon-locked')).toHaveClass(/icon-btn-lit/)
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
    await page.locator('.icon-locked').click()
    await expect(page.locator('.icon-locked')).not.toHaveClass(/icon-btn-lit/)

    // 自动换行（日志模式关才生效；换行控件在「⋯」弹层，票 config-popup/03）：
    // 静默超过间隔才补换行。
    await page.locator('.icon-log-mode').click()
    await page.locator('.icon-more').click()
    const pop = page.locator('.sr-more-pop')
    await pop.locator('.opt-wrap').check()
    await pop.locator('.opt-wrap-interval').fill('10')
    await pop.locator('.opt-wrap-interval').blur()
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

test.describe('卡片顶行（票 sr-relayout/03；计数/清零迁状态栏归 config-popup.spec 的票 03 场景）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('自动换行默认勾选（「⋯」弹层里）；编码下拉选 HEX 落 update_options（核心按 HEX 显示）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    // 编码下拉（数据日志顶行）选 HEX：发一发，回显按 HEX 显示——update_options
    // 的 hex 键真的落到了核心。
    await page.locator('.rx-encoding').selectOption('hex')
    await connectSerial(page, board.path)
    await page.locator('.send-text').fill('hi')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]68 69')
    // 自动换行默认勾选（界面初始 state 落，页面起来同步给核心）——控件在
    // 卡头「⋯」弹层里（票 config-popup/03）。
    await page.locator('.icon-more').click()
    await expect(page.locator('.sr-more-pop .opt-wrap')).toBeChecked()
    // 计数与清零在场可用（状态栏那份，票 config-popup/03；发送卡头的条数
    // 计数已退役——2026-12-19 用户口径，收发字节数只看状态栏这一份）。
    await expect(page.locator('.statusbar .counters')).toBeVisible()
    await expect(page.locator('.statusbar .clear-counters')).toBeEnabled()
  })
})

test.describe('意图行与卡片顶行结构（票 sr-relayout/01·03·04）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('新结构在场：面板承载连接段与两设置组（config-popup/02），正文依次是意图行 → 数据日志卡 → 分隔条 → 数据发送卡（review 补的次序断言）', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 正文没有左栏 aside（config-popup/02）：页内只剩右面板，纵向四段依次排开。
    await expect(page.locator('.sr-side')).toHaveCount(0)
    const sels = [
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

    // 菜单里没有页面连接段与两设置组的钩子（plus-direct-create/01 起菜单只有
    // 两项种类按钮——草稿退役；两设置段此前已随票 config-popup/03/05 进卡头，
    // 页面连接段住 ⋯ 弹层）。
    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    await expect(menu.getByRole('menuitem')).toHaveText(['收发页', '终端页'])
    for (const sel of ['.sr-conn', '.sr-opt-receive', '.sr-opt-send']) {
      await expect(menu.locator(sel)).toHaveCount(0)
    }
    await page.keyboard.press('Escape')
  })

  test('意图行：AI 意图行横在收发面板顶部、右端带「保存」下载图标（记录勾选框退役，2026-12-19 用户口径）；无意图时空提示照画、图标常驻', async ({
    shell,
  }) => {
    const { page, board, url } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    // 意图行容器常驻；无意图时意图提示空着画——空的「🤖 正在做：」，格式与
    // 有意图时同一份（2026-12-19 用户口径）、保存图标照旧在行右端（机制本身
    // （替换/保持/历史浮层）已在终端页 intent.spec 钉住）。
    await expect(page.locator('.sr-panes .ai-intent')).toBeVisible()
    await expect(page.locator('.sr-panes .ai-intent-line')).toHaveText('🤖 正在做：')
    await expect(page.locator('.sr-panes .ai-intent-line')).not.toHaveAttribute('aria-expanded')
    await expect(page.locator('.ai-intent .term-download')).toBeVisible()
    await expect(page.locator('.ai-intent .term-download')).not.toHaveClass(/icon-btn-lit/)

    // 保存图标只在意图行出现：数据日志顶行不再有它（story 10）。
    await expect(page.locator('.receive-area .term-download')).toHaveCount(0)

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
    // 「保存」图标钉行右端（人工反馈：与「🤖 正在做」并列时也在最右）：图标
    // 在意图按钮右侧，右缘贴意图行容器右缘——不验就管不住 CSS 把钉右端的
    // margin-left:auto 撤掉。缝在 .sr-panes 上——终端页那行同款结构也在 DOM。
    const intentBox = await page.locator('.sr-panes .ai-intent-line').boundingBox()
    const saveBox = await page.locator('.sr-panes .ai-intent .term-download').boundingBox()
    const rowBox = await page.locator('.sr-panes .ai-intent').boundingBox()
    expect(saveBox!.x).toBeGreaterThan(intentBox!.x + intentBox!.width)
    expect(rowBox!.x + rowBox!.width - saveBox!.x - saveBox!.width).toBeLessThan(4)
    // 点开：历史浮层照终端页的语义（绝对定位，不推挤布局）。
    await page.locator('.ai-intent-line').click()
    await expect(page.locator('.ai-intent-history li').first()).toContainText('核对收发意图行')
  })

  test('卡片顶行结构（票 sr-side-groups/01 瘦身 + 票 config-popup/03/05 图标化）：「数据日志」卡头=标题+编码/字符集+右端四枚图标；「数据发送」卡头=标题+编码/字符集+右端图标组（条数计数退役）；面板只剩连接段；发送按钮挪进发送框行', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 「+」菜单只管新建（两设置段的过渡承载先后撤出：接收随票 config-popup/03
    // 进数据日志卡头图标与「⋯」弹层，发送随票 config-popup/05 进数据发送
    // 卡头行；页面连接段住 ⋯ 弹层，plus-direct-create/01 起草稿面板退役）。
    await openPlusMenu(page)
    const menu = page.locator('.tab-menu')
    for (const sel of ['.sr-opt-receive', '.sr-opt-send', '.opt-send-escape', '.opt-send-file', '.opt-send-newline', '.sr-conn']) {
      await expect(menu.locator(sel)).toHaveCount(0)
    }
    await page.keyboard.press('Escape')

    // 数据日志卡头（票 config-popup/03 图标化）：标题 → 编码 → 字符集 →
    // 暂停/锁定/日志模式/⋯ 四枚图标（整组靠右）；计数/清零不在本行（迁状态栏，
    // config-popup.spec 的票 03 场景钉状态栏），接收设置的勾选框也不在本行
    // （换行控件进了「⋯」弹层）。
    const logHead = page.locator('.receive-area .options-row.sr-card-head')
    await expect(logHead.locator('.sr-card-title')).toHaveText('数据日志')
    await expect(logHead.locator('.rx-encoding')).toBeVisible()
    await expect(logHead.locator('.rx-charset')).toBeVisible()
    for (const sel of ['.icon-paused', '.icon-locked', '.icon-log-mode', '.icon-more']) {
      await expect(logHead.locator(sel)).toBeVisible()
    }
    for (const sel of ['.counters', '.clear-counters', '.opt-wrap', '.opt-log-mode', '.opt-paused', '.opt-locked']) {
      await expect(logHead.locator(sel)).toHaveCount(0)
    }

    // 数据发送顶行（票 config-popup/05 重排）：标题 → 编码 → 字符集 → 校验和 →
    // 图标组（转义/回车/文件/闹钟，整组靠右）；条数计数退役（2026-12-19 用户
    // 口径），定时弹层默认收起。
    const sendHead = page.locator('.send-area .options-row.sr-card-head')
    await expect(sendHead.locator('.sr-card-title')).toHaveText('数据发送')
    await expect(sendHead.locator('.tx-encoding')).toBeVisible()
    await expect(sendHead.locator('.tx-charset')).toBeVisible()
    await expect(sendHead.locator('.send-head-icons')).toBeVisible()
    for (const sel of ['.icon-send-escape', '.icon-send-newline', '.icon-send-file', '.icon-autosend']) {
      await expect(sendHead.locator(sel)).toBeVisible()
    }
    await expect(sendHead.locator('.counters.send-counters')).toHaveCount(0)
    // 校验和在左簇（票 sr-head-icons-checksum）：带可见文本「校验和」、贴在
    // 字符集之后（右缘不超过图标组左缘），图标组里不再有它。
    const checksumLabel = sendHead.locator('label', { hasText: '校验和' })
    await expect(checksumLabel.locator('.opt-checksum')).toBeVisible()
    await expect(sendHead.locator('.send-head-icons .opt-checksum')).toHaveCount(0)
    const checksumBox = await checksumLabel.boundingBox()
    const sendIconsBox = await sendHead.locator('.send-head-icons').boundingBox()
    expect(checksumBox).not.toBeNull()
    expect(sendIconsBox).not.toBeNull()
    expect(checksumBox!.x + checksumBox!.width).toBeLessThanOrEqual(sendIconsBox!.x + 1)
    await expect(page.locator('.autosend-pop')).toBeHidden()

    // 两卡头图标组对齐（2026-12-19 用户报「宽度不一致、不对齐」）：日志头
    // sr-head-icons 与发送头 send-head-icons 同款——同 4px 间距，右缘同一
    // 条线（卡内衬都是 10px，右缘差应在 1px 内）。
    const headAlignment = await page.evaluate(() => {
      const gapOf = (group: Element | null): number =>
        group === null ? Number.NaN : Number(getComputedStyle(group).columnGap.replace('px', ''))
      const rightOf = (group: Element | null): number =>
        group === null ? Number.NaN : group.getBoundingClientRect().right
      return {
        logGap: gapOf(document.querySelector('.receive-area .sr-head-icons')),
        sendGap: gapOf(document.querySelector('.send-area .send-head-icons')),
        logRight: rightOf(document.querySelector('.receive-area .sr-head-icons')),
        sendRight: rightOf(document.querySelector('.send-area .send-head-icons')),
      }
    })
    expect(headAlignment.logGap, '日志头图标间距没跟上 4px').toBe(4)
    expect(headAlignment.sendGap, '发送头图标间距不是 4px').toBe(4)
    expect(
      Math.abs(headAlignment.logRight - headAlignment.sendRight),
      '两卡头图标组右缘不齐',
    ).toBeLessThanOrEqual(1)
    // 发送按钮在发送框行，不在卡头；旧面板组的勾选框形态不许残留。
    await expect(sendHead.locator('.send-button')).toHaveCount(0)
    for (const sel of ['.opt-send-escape', '.opt-send-file', '.opt-send-newline']) {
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

    // 竖排发送按钮与发送框等高（2026-12-19 用户口径：随框伸缩，不钉高——
    // 30px 定高 + 贴行底的旧档在框伸缩时按钮和框的位置关系会散）。
    const textB = await page.locator('.send-text').boundingBox()
    const buttonB = await page.locator('.send-button').boundingBox()
    expect(textB).not.toBeNull()
    expect(buttonB).not.toBeNull()
    expect(Math.abs(textB!.height - buttonB!.height), '发送按钮与发送框不等高').toBeLessThan(2)

    // 页面不出滚动条（票 sr-head-icons-checksum 的教训：图标悬浮气泡若用
    // opacity/visibility 藏，隐藏的绝对定位盒子也参与可滚动溢出，把页面
    // 撑出上下/左右滚动条）。外壳是 100vh 固定布局，文档不该可滚。
    const overflow = await page.evaluate(() => ({
      x: document.documentElement.scrollWidth - window.innerWidth,
      y: document.documentElement.scrollHeight - window.innerHeight,
    }))
    expect(overflow.x, '横向溢出了').toBeLessThanOrEqual(0)
    expect(overflow.y, '纵向溢出了').toBeLessThanOrEqual(0)
  })
})

test.describe('字符集', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('字符集：接收区和发送区各自 GBK/UTF8；切换后已有内容保持原样', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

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

  test('发送区六项：ASCII/HEX（非法字符报错）、解析转义、文件数据源（未选拒绝提示）、自动回车、校验和（ADD8/XOR8 各追加一字节，None 不追加）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // HEX 非法字符报错：GG 发不出去，提示进状态栏。设置都在卡头上（票
    // config-popup/05），场景全程不再需要面板——发送交互不会误收浮层。
    await page.locator('.tx-encoding').selectOption('hex')
    await page.locator('.send-text').fill('GG')
    await page.locator('.send-button').click()
    await expect(page.locator('.notice')).toContainText('非法十六进制字符')

    // 解析转义：`\x41` 解析成 A（发 AAC，回显就是 AAC）。开关是卡头的常亮
    // 图标（票 config-popup/05）：点亮时 aria-pressed=true、带 lit 档。
    await page.locator('.tx-encoding').selectOption('ascii')
    await page.locator('.icon-send-escape').click()
    await expect(page.locator('.icon-send-escape')).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.icon-send-escape')).toHaveClass(/lit/)
    await page.locator('.send-text').fill('A\\x41C')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]AAC')

    // 转义关着：`\n` 原样是两个字符（回显里是反斜杠和 n，不是换行断行）。
    await page.locator('.icon-send-escape').click()
    await expect(page.locator('.icon-send-escape')).toHaveAttribute('aria-pressed', 'false')
    await page.locator('.send-text').fill('E\\nF')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[RX][GBK]E\\nF')

    // 自动回车：末尾补 \r\n（先把接收切到 HEX，回显里看得见 0D 0A）。
    await page.locator('.icon-send-newline').click()
    await expect(page.locator('.icon-send-newline')).toHaveClass(/lit/)
    await page.locator('.rx-encoding').selectOption('hex')
    await page.locator('.send-text').fill('nl')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('6E 6C 0D 0A')
    await page.locator('.rx-encoding').selectOption('ascii')
    await page.locator('.icon-send-newline').click()
    await expect(page.locator('.icon-send-newline')).toHaveAttribute('aria-pressed', 'false')

    // 自动校验（票 sr-head-icons-checksum：选项 None/ADD8/XOR8，wire 值
    // off/sum8/xor 沿用）：ADD8 在尾部追加一个字节的 8 位累加和
    // （41 42 → 41 42 83）、XOR8 追加一个字节的异或（41 42 → 41 42 03）、
    // None 不追加。CRC16/自定义已从界面撤下。
    await page.locator('.rx-encoding').selectOption('hex')
    await page.locator('.opt-checksum').selectOption('sum8')
    await page.locator('.tx-encoding').selectOption('hex')
    await page.locator('.send-text').fill('41 42')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('41 42 83')
    await page.locator('.opt-checksum').selectOption('xor')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('41 42 03')
    await page.locator('.opt-checksum').selectOption('off')
    await page.locator('.send-button').click()
    await expect
      .poll(() => page.locator('.receive-text').inputValue(), { timeout: 10_000 })
      .toMatch(/41 42\n/)
    await page.locator('.rx-encoding').selectOption('ascii')

    // 文件数据源：图标点击开文件选择对话框（票 22 的流程），取消则不点亮、
    // 不出小片（选中的完整流程归发送卡头图标场景）。
    await page.locator('.icon-send-file').click()
    await expect(page.locator('.file-dialog')).toBeVisible()
    await page.locator('.file-dialog-cancel').click()
    await expect(page.locator('.icon-send-file')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('.file-chip')).toHaveCount(0)
  })
})

test.describe('循环发送', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('循环发送（周期非法回 3000、断开置灰点击无效果、连接断开自停）', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    // 未连接：操作区真 disabled（票 ui-availability/02，「勾选弹回提示」的
    // 提示路径随置灰退场——置灰控件点击无效果，不再弹状态栏提示）。定时发送
    // 的入口是卡头闹钟图标（票 config-popup/05）：置灰时点不开弹层。
    await expect(page.locator('.icon-autosend')).toBeDisabled()
    await expect(page.locator('.term-download')).toBeDisabled()
    await expect(page.locator('.clear-counters')).toBeDisabled()
    await expect(page.locator('.send-text')).toBeDisabled()
    // 置灰的闹钟点了没反应（force 点击落在 disabled 控件上，弹层不开、也不弹
    // 状态栏提示）。连接参数区可编辑的半边照可用性矩阵（f9cd145：已连接才
    // 置灰连接中）——配置连接的表单在页签「⋯」弹层。
    await page.locator('.icon-autosend').click({ force: true })
    await expect(page.locator('.autosend-pop')).toBeHidden()
    await expect(page.locator('.notice')).toHaveCount(0)

    // 连上（周期属操作区，断开时真 disabled——非法周期的回退改在连接后验）：
    // 周期非法：失焦回 3000（界面上看得见的回退）。开关与周期住闹钟弹层
    // （opt-autosend/opt-autosend-interval 缝跟着控件走）。
    await connectSerial(page, board.path)
    await page.locator('.icon-autosend').click()
    const pop = page.locator('.autosend-pop')
    await expect(pop).toBeVisible()
    await pop.locator('.opt-autosend-interval').fill('0')
    await pop.locator('.opt-autosend-interval').blur()
    await expect(pop.locator('.opt-autosend-interval')).toHaveValue('3000')

    // 最小周期跑起来：计数持续增长；停了就冻结。发送框先有内容——
    // 核心对空内容如实拒绝（发送内容为空），循环就没得发了。
    await page.locator('.send-text').fill('AB')
    await pop.locator('.opt-autosend-interval').fill('10')
    await pop.locator('.opt-autosend-interval').blur()
    await pop.locator('.opt-autosend').click()
    const running = await page.locator('.tx-count').innerText()
    await expect
      .poll(() => page.locator('.tx-count').innerText(), { timeout: 10_000 })
      .not.toBe(running)
    await pop.locator('.opt-autosend').click()
    // 停下来：轮询（500 毫秒）跟上、在途的最后一发落地，再取基准比对。
    await page.waitForTimeout(700)
    const stopped = await page.locator('.tx-count').innerText()
    await page.waitForTimeout(300)
    expect(await page.locator('.tx-count').innerText()).toBe(stopped)

    // 连接断开自停：开着循环断开连接（接口触发——面板只管新建，
    // panel-create-draft/01 职责分离），开关随核心一起弹回（hidden 元素的
    // 选中态照样断言）。
    await pop.locator('.opt-autosend').click()
    await expect(pop.locator('.opt-autosend')).toBeChecked()
    await callMethod(page, 'connect', { page: 'gui:0', open: false })
    await waitPageState(page, 'gui:0', 'closed')
    await expect(pop.locator('.opt-autosend')).not.toBeChecked({ timeout: 10_000 })
  })
})

test.describe('发送卡头图标（票 config-popup/05）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('文件图标与小片：点击开数据源对话框（ADR 0005 通路），选中后图标亮 + 文件名小片（悬停全文），「×」清除后双双退场', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // 默认：图标不亮、无小片。
    await expect(page.locator('.icon-send-file')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('.file-chip')).toHaveCount(0)

    // 图标点击 → 文件对话框（夹具的家目录里有 readme.txt 可选）。
    await page.locator('.icon-send-file').click()
    const dialog = vis(page, '.file-dialog')
    await expect(dialog).toBeVisible()
    await dialog.locator('.file-dialog-name').fill(join(shell.home, 'readme.txt'))
    await dialog.locator('.file-dialog-ok').click()
    await expect(dialog).not.toBeVisible()

    // 选中后：图标常亮（lit + aria-pressed），小片显文件名末段、title 全文。
    await expect(page.locator('.icon-send-file')).toHaveClass(/lit/)
    await expect(page.locator('.icon-send-file')).toHaveAttribute('aria-pressed', 'true')
    const chip = page.locator('.file-chip')
    await expect(chip.locator('.file-chip-name')).toHaveText('readme.txt')
    await expect(chip.locator('.file-chip-name')).toHaveAttribute(
      'title',
      join(shell.home, 'readme.txt'),
    )

    // 「×」= 取消文件数据源：小片消失、图标熄灭。
    await chip.locator('.file-chip-clear').click()
    await expect(page.locator('.file-chip')).toHaveCount(0)
    await expect(page.locator('.icon-send-file')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('.icon-send-file')).not.toHaveClass(/lit/)
  })

  test('定时发送：闹钟开弹层（启用 + 周期），启用后图标亮、按周期真发（状态栏发计数增长），停用后停止；点外/Esc 收弹层', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    await page.locator('.send-text').fill('tick')

    // 弹层默认收起；点闹钟打开（启用定时发送 + 周期两件都在）。
    await expect(page.locator('.autosend-pop')).toBeHidden()
    await page.locator('.icon-autosend').click()
    const pop = page.locator('.autosend-pop')
    await expect(pop).toBeVisible()
    await expect(pop).toContainText('启用定时发送')
    await expect(pop).toContainText('周期')

    // 短周期启用：图标常亮，状态栏发计数（同一 tx_count 字段）持续增长。
    await pop.locator('.opt-autosend-interval').fill('100')
    await pop.locator('.opt-autosend-interval').blur()
    await pop.locator('.opt-autosend').check()
    await expect(page.locator('.icon-autosend')).toHaveClass(/lit/)
    const running = await page.locator('.statusbar .counters .tx-count').innerText()
    await expect
      .poll(() => page.locator('.statusbar .counters .tx-count').innerText(), { timeout: 10_000 })
      .not.toBe(running)

    // 点外收弹层（收层不停发送）；再开回来停用：图标熄灭、计数冻结。
    // 点外打在日志卡标题上（⋯ 弹层场景同款先例）：弹层从发送卡头往下落，
    // 几何随字体栈浮动——CI runner 下 send-text 中心会落进弹层投影，点击
    // 命中弹层自己（pointerdown 在层内不触发外点收），另一张卡的标题弹层
    // 永远盖不到，外点语义不受几何影响。
    await page.locator('.receive-area .sr-card-title').click()
    await expect(pop).toBeHidden()
    await page.locator('.icon-autosend').click()
    await pop.locator('.opt-autosend').uncheck()
    await expect(page.locator('.icon-autosend')).toHaveAttribute('aria-pressed', 'false')
    await page.waitForTimeout(600)
    const stopped = await page.locator('.statusbar .counters .tx-count').innerText()
    await page.waitForTimeout(400)
    expect(await page.locator('.statusbar .counters .tx-count').innerText()).toBe(stopped)

    // Esc 兜底收弹层（此刻弹层还开着——上面「点外收层→重开→停用」没收层）。
    await expect(pop).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(pop).toBeHidden()
  })
})

test.describe('发送操作', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('发送操作：未连接按钮禁用、Ctrl+Enter 只作用当前页、空内容提示不崩溃', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await expect(vis(page, '.send-button')).toBeDisabled()

    await connectSerial(page, board.path)
    await expect(vis(page, '.send-button')).toBeEnabled()

    // 空内容：提示不崩溃。
    await vis(page, '.send-button').click()
    await expect(page.locator('.notice')).toContainText('发送内容为空')

    // 再开一个收发页（测试驱动；「+」菜单的专属场景在 tab-shell/config-popup）。
    // 刷新页面回来：A 的连接是核心状态，刷新不关（user story 113），不用重连、
    // 直接就是已打开——页签文本恒页名（连接状态看连接点翻绿）。
    await openPageViaApi(page, 'send_receive')
    await expect(page.locator('.tabbar .tab', { hasText: '收发 1' })).toBeVisible()
    await vis(page, '.send-text').fill('ctrl-enter')
    await vis(page, '.send-text').focus()
    await page.keyboard.press('Control+Enter')
    await expect
      .poll(() => vis(page, '.receive-text').inputValue(), { timeout: 10_000 })
      .toContain('[TX][GBK]ctrl-enter')
    // 计数走 500 毫秒轮询，等它跟上再取基准值（计数在状态栏，显当前收发页的
    // ——票 config-popup/03，不再随页面槽走）。
    await expect
      .poll(() => page.locator('.tx-count').innerText(), { timeout: 10_000 })
      .not.toBe('0')
    const txAfterA = await page.locator('.tx-count').innerText()

    // 切到 B（未连接）：Ctrl+Enter 不发、按钮禁用，状态栏计数跟着显 B 的。
    await page.locator('.tabbar .tab', { hasText: '收发 2' }).click()
    await expect(vis(page, '.send-button')).toBeDisabled()
    await vis(page, '.send-text').focus()
    await page.keyboard.press('Control+Enter')
    await page.waitForTimeout(300)
    await page.locator('.tabbar .tab').first().click()
    // 切回 A：状态栏随选中页折算（pages 快照里已有 A 的最新计数），值不动。
    expect(await page.locator('.tx-count').innerText()).toBe(txAfterA)
  })
})

test.describe('计数', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('计数：RX/TX 字节数显示、一键清零', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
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

  test('置灰区跟随连接状态与连接种类：断开时操作区灰参数区亮，连接后表单收起成摘要、操作区亮，关闭后恢复', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')

    // 断开：操作区真 disabled（连接参数区照可用性矩阵：未连接可编辑，只有
    // 连接中置灰——配置连接的表单在页签「⋯」弹层）。
    await expect(page.locator('.send-text')).toBeDisabled()
    await expect(page.locator('.term-download')).toBeDisabled()

    // 连接（串口）：置灰区立即跟随——操作区亮。
    await connectSerial(page, board.path)
    await expect(page.locator('.send-text')).toBeEnabled()
    await expect(page.locator('.term-download')).toBeEnabled()

    // 全种类选项（HEX、自动换行、字符集）任何连接下都不置灰。换行控件在
    // 卡头「⋯」弹层里（票 config-popup/03）。
    await expect(page.locator('.rx-encoding')).toBeEnabled()
    await page.locator('.icon-more').click()
    await expect(page.locator('.sr-more-pop .opt-wrap')).toBeEnabled()
    await page.keyboard.press('Escape')
    await expect(page.locator('.rx-charset')).toBeEnabled()
    await expect(page.locator('.tx-charset')).toBeEnabled()

    // 关闭（接口触发）：恢复断开态的置灰分布。
    await callMethod(page, 'connect', { page: 'gui:0', open: false })
    await waitPageState(page, 'gui:0', 'closed')
    await expect(page.locator('.send-text')).toBeDisabled()
  })

  test('断开时切换连接种类：弹层表单里各类型的参数区可编辑（互斥组只属当前种类）——配置连接的表单在页签「⋯」弹层', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')
    const pop = connPop(page)
    await openConnPop(page, '收发')

    // 串口：串口参数组亮。
    await expect(pop.locator('.serial-baud')).toBeEnabled()
    // TCP Client：远程主机组亮。
    await pop.locator('.conn-type').selectOption('tcp-client')
    await expect(pop.locator('.conn-host')).toBeEnabled()
    await expect(pop.locator('[data-conn-form="tcp-client"] .conn-port')).toBeEnabled()
    // TCP Server：监听地址组亮。
    await pop.locator('.conn-type').selectOption('tcp-server')
    await expect(pop.locator('.conn-listen')).toBeEnabled()
    await expect(pop.locator('[data-conn-form="tcp-server"] .conn-port')).toBeEnabled()
    // UDP：本机地址组亮（bind 两行）。
    await pop.locator('.conn-type').selectOption('udp')
    await expect(pop.locator('[data-conn-form="udp"] .conn-listen')).toBeEnabled()
    await expect(pop.locator('[data-conn-form="udp"] .conn-port')).toBeEnabled()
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
      throw new Error('夹具没给出 PTY 调试机')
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

  test('各项记忆：端口、远程主机历史（≤8 条）、UDP 远程历史（≤8 条）、自动换行间隔、循环周期——写回 set_settings 的对应键，刷新后还在（连接类记忆走页签「⋯」弹层的表单与发送框，plus-direct-create/01）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    const pop = connPop(page)

    // TCP Client：弹层表单填主机和端口点「连接」（票 25 起表单真的驱动
    // connect——本机保留端口连不上马上被拒；记忆在连接那一拍就写回，页面
    // 留在已关闭也不影响）。
    await openConnPop(page, '收发')
    await pop.locator('.conn-type').selectOption('tcp-client')
    await pop.locator('.conn-host').fill('127.0.0.1')
    await pop.locator('[data-conn-form="tcp-client"] .conn-port').fill('1')
    await pop.locator('.conn-toggle').click()
    await waitPageState(page, 'gui:0', 'closed')
    // 连接那一拍的写回是异步收口的（saveFresh 现读现写，跨写者只有窗口收窄
    // 没有全序——票 23）：先等这条 remote_hosts 落盘再走下一段，不然下一条
    // 表单连接的全量写拿旧快照会把这键顶回去（偶发顶掉时刷新后历史变空）。
    await expect
      .poll(
        async () =>
          (
            await callMethod<{ settings?: { net?: { remote_hosts?: string[] } } }>(page, 'get_settings', {})
          ).result?.settings?.net?.remote_hosts?.[0],
        { timeout: 10_000 },
      )
      .toBe('127.0.0.1')

    // UDP：同一页切 UDP、bind 在可绑定本机口连上；远程主机只是发送目标
    // （它的历史在发送成功那一拍写回——页面发送框那一侧）。
    await pop.locator('.conn-type').selectOption('udp')
    const udpBindProbe = dgram.createSocket('udp4')
    await new Promise<void>((resolve) => udpBindProbe.bind(0, '127.0.0.1', resolve))
    const udpBindPort = String((udpBindProbe.address() as net.AddressInfo).port)
    udpBindProbe.close()
    await pop.locator('[data-conn-form="udp"] .conn-port').fill(udpBindPort)
    await pop.locator('.conn-toggle').click()
    await waitPageState(page, 'gui:0', 'open')
    await expect(page.locator('.tabbar .tab', { hasText: '收发 1' })).toBeVisible()
    // 同上：这条的端口记忆落盘后再继续（端口断言在刷新后，别让它在途）。
    await expect
      .poll(
        async () =>
          (
            await callMethod<{ settings?: { net?: { port?: string } } }>(page, 'get_settings', {})
          ).result?.settings?.net?.port,
        { timeout: 10_000 },
      )
      .toBe(udpBindPort)
    // 当前页就是这条 UDP 页（gui:0 唯一一条）；页面体控件按可见槽取。
    await page.locator('.page-slot:not([hidden]) .conn-udp-remote').fill('192.0.2.10:6100')
    await page.locator('.send-text').fill('remember-udp')
    await page.locator('.send-button').click()
    await expect(page.locator('.notice')).toContainText('已发送', { timeout: 10_000 })
    await page.keyboard.press('Escape')

    // 自动换行间隔（全种类选项，恒可用）：控件在卡头「⋯」弹层（票
    // config-popup/03）；循环周期（操作区）在连接后落，住闹钟弹层（票
    // config-popup/05）——启动页连串口（夹具走接口）后周期可改。
    await page.locator('.page-slot:not([hidden]) .icon-more').click()
    await page.locator('.sr-more-pop .opt-wrap-interval').fill('500')
    await page.locator('.sr-more-pop .opt-wrap-interval').blur()
    await connectSerial(page, board.path)
    // 周期是操作区（要连接开着）：连上后页签恒页名（连接看页签连接点翻绿），页面上
    // 动闹钟弹层。（页面体控件按可见槽取。）
    await page.locator('.page-slot:not([hidden]) .icon-autosend').click()
    await page.locator('.autosend-pop .opt-autosend-interval').fill('1500')
    await page.locator('.autosend-pop .opt-autosend-interval').blur()

    // 写回是异步收口的（blur → update_options → set_settings 现读现写）：
    // 刷新前逐键等落盘，别把在途写回掐死在半路。
    const inputKey = async (key: string) => {
      const answer = await callMethod<{ settings?: { input?: Record<string, string> } }>(page, 'get_settings', {})
      return answer.result?.settings?.input?.[key]
    }
    await expect.poll(() => inputKey('wrap_interval'), { timeout: 10_000 }).toBe('500')
    await expect.poll(() => inputKey('loop_interval'), { timeout: 10_000 }).toBe('1500')
    await expect
      .poll(
        async () =>
          (
            await callMethod<{ settings?: { net?: { udp_remotes?: string[] } } }>(page, 'get_settings', {})
          ).result?.settings?.net?.udp_remotes?.[0],
        { timeout: 10_000 },
      )
      .toBe('192.0.2.10:6100')

    // 刷新：全部回来（串口连接是核心状态，刷新不关）。重开 ⋯ 弹层读记忆：
    // 端口记忆是共享的一份（网络三型都写），最后写它的是上面 UDP 表单的本机
    // 口；远程主机历史喂表单自己的 datalist。
    await page.reload()
    await expect(page.locator('.status')).toHaveText('已连接')
    await openConnPop(page, '收发 1')
    await pop.locator('.conn-type').selectOption('tcp-client')
    await expect(pop.locator('[data-conn-form="tcp-client"] .conn-port')).toHaveValue(udpBindPort)
    await expect(page.locator('#remote-host-list option').first()).toHaveAttribute(
      'value',
      '127.0.0.1',
    )
    await pop.locator('.conn-type').selectOption('udp')
    await expect(page.locator('#udp-remote-list option').first()).toHaveAttribute(
      'value',
      '192.0.2.10:6100',
    )
    // 自动换行间隔的记忆在「⋯」弹层（票 config-popup/03，⋯ 是全种类操作
    // 恒可点）；循环周期的记忆在闹钟弹层（票 config-popup/05）——此刻当前页
    // 串口连着，闹钟可用；hidden 元素的值断言不走可操作性检查，直接读。
    await page.keyboard.press('Escape')
    await page.locator('.page-slot:not([hidden]) .icon-more').click()
    await expect(page.locator('.sr-more-pop .opt-wrap-interval')).toHaveValue('500')
    await expect(page.locator('.autosend-pop .opt-autosend-interval')).toHaveValue('1500')
  })
})

test.describe('串口设备下拉的空态（票 sr-side-groups/02）', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('扫描结果为空：设备下拉亮「(未检测到串口设备)」的空态文案，弹层里也只有一条空态说明', async ({
    shell,
  }) => {
    const { page } = shell
    // 扫描回空清单（接缝在 WebSocket：只换 list_serial_ports 的回答，其余原样放行）。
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

    // 空态由触发钮文案交代（终端页同款文案）：没有别的设备可选，弹层里也
    // 只有一条空态说明。（表单住页签「⋯」弹层，plus-direct-create/01 起
    // 草稿退役——设备下拉吃同一条扫描。）
    const pop = connPop(page)
    await openConnPop(page, '收发')
    const device = pop.locator('.conn-device')
    await expect(device).toHaveText('(未检测到串口设备)')
    await device.click()
    await expect(pop.locator('.device-empty')).toHaveText('(未检测到串口设备)')
  })
})

test.describe('设备下拉候选层限高（票 device-pop-cap/01）', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('候选多于一屏行数：弹层高度钳在页面定的 max-height 内、超出层内滚动', async ({
    shell,
  }) => {
    const { page } = shell
    // 12 条假候选（够撑破 7 行的限高档）：只换 list_serial_ports 的回答，
    // 其余原样放行（空态场景同款接缝）。
    const fakePorts = Array.from({ length: 12 }, (_, i) => ({
      port: `/dev/ttyUSB${i}`,
      description: null as string | null,
    }))
    await page.routeWebSocket(/\/ws/, (ws) => {
      const server = ws.connectToServer()
      ws.onMessage((message) => {
        const text = message.toString()
        const req = JSON.parse(text) as { id: number; method: string }
        if (req.method === 'list_serial_ports') {
          ws.send(JSON.stringify({ id: req.id, ok: true, result: { ports: fakePorts }, error: null }))
          return
        }
        server.send(text)
      })
      server.onMessage((message) => {
        ws.send(message.toString())
      })
    })
    await page.reload()
    await expect(page.locator('.status')).toHaveText('已连接')
    const pop = connPop(page)
    await openConnPop(page, '收发')
    const trigger = pop.locator('.conn-device')
    // 触发钮文案靠左（2026-12-17 用户截图复核）：button 的 UA 样式居中，
    // 复刻 select 皮肤得显式压回靠左——设备路径不许缩在框正中。
    await expect(trigger).toHaveCSS('text-align', 'left')
    await trigger.click()
    const devicePop = pop.locator('.device-pop')
    await expect(devicePop).toBeVisible()
    await expect(devicePop.locator('.device-option')).toHaveCount(12)
    const box = await devicePop.boundingBox()
    expect(box, '弹层量不到高度').not.toBeNull()
    // 页面定的限高：184px 内容高 + 2px 描边。候选再多弹层也不许超过这档——
    // 原生 select 的候选高度归浏览器，正是本票要收走的。
    expect(box!.height).toBeLessThanOrEqual(186)
    // 超出的候选在层内滚动（内容高超出可视高，而不是把弹层撑高）。
    expect(await devicePop.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  })
})

test.describe('连接弹层高度随内容（票 config-popup/02 立的不变量，宿主换页签「⋯」弹层——plus-direct-create/01）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('切类型：连接段（弹层）高度随内容变化（不再锁高），脚部按钮随表单进流', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')
    const pop = connPop(page)
    await openConnPop(page, '收发')

    // 串口形态是行数最多的：以它为基准量弹层高。锁高随左栏退役（票面原文
    // 「面板高度随内容」）——机器断言钉新不变量：切到行数少的网络模式高度
    // 变矮，切回串口复原。观感归人工核对。
    const groupBox = () => pop.boundingBox()
    const measure = async () => {
      const group = await groupBox()
      const toggle = await pop.locator('.conn-toggle').boundingBox()
      expect(group, '弹层量不到高度').not.toBeNull()
      expect(toggle, '脚部按钮量不到位置').not.toBeNull()
      return {
        height: group!.height,
        confirm: toggle!.y - group!.y,
      }
    }

    await expect(pop.locator('[data-conn-form="serial"]')).toBeVisible()
    const base = await measure()

    // 切类型：行数比串口少的模式高度变矮，脚部按钮随表单上移；切回串口复原。
    for (const kind of ['tcp-client', 'tcp-server', 'udp']) {
      await pop.locator('.conn-type').selectOption(kind)
      const now = await measure()
      expect(now.height, `切到 ${kind} 高度没随内容变`).toBeLessThan(base.height)
      expect(now.confirm, `切到 ${kind} 脚部按钮没随表单上移`).toBeLessThan(base.confirm)
    }
    await pop.locator('.conn-type').selectOption('serial')
    const back = await measure()
    // 复原断言容 ±1.5px：六行分数行高随渲染环境字体栈浮动（CI runner 同
    // markup 切类型重渲染差过 ~1.4px，本机两次渲染一致才一直绿）；不变量
    // 是布局还原，不是逐位像素相等。变更方向的断言（上面的 toBeLessThan）
    // 差距是整行级，仍严格。
    expect(Math.abs(back.height - base.height), '切回串口高度没复原').toBeLessThanOrEqual(1.5)
    expect(Math.abs(back.confirm - base.confirm), '切回串口脚部按钮没复原').toBeLessThanOrEqual(1.5)
    await page.keyboard.press('Escape')
  })

  test('数据发送顶行：行内控件同高、tcp-server 的「断开」按钮不把行撑高（「+」建一条收发页、⋯ 弹层连 TCP Server 看它的顶行）', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 机器断言钉两条不变量（e2e 的缝：.send-area .options-row、.tx-encoding、
    // .client-disconnect）：顶行高度不随页面连接类型变（此前 tcp-server 的
    // 「断开」按钮自带 btn-secondary 的衬垫，行 30px，切别的类型又缩回
    // 22.6px，整行随类型跳）、tcp-server 页里「断开」按钮与编码下拉同高同位。
    // 观感归人工核对。基准取串口页（TCP Server 页选中时量的是它的可见槽）。
    const headHeight = async () => {
      const head = await vis(page, '.send-area .options-row').boundingBox()
      expect(head, '数据发送顶行量不到高度').not.toBeNull()
      return head!.height
    }
    const base = await headHeight()

    // 「+」菜单建一条收发页（选中）、⋯ 弹层里切 TCP Server 连上（监听打开
    // 即建立；建页与连接分离，plus-direct-create/01）：它选中后顶行多出
    // 「断开」按钮——高度不变，按钮与编码下拉同高同位。多页同挂，页面体
    // 控件按可见槽取。
    await openPlusMenu(page)
    await page.locator('.tab-menu').getByRole('menuitem', { name: '收发页' }).click()
    await expect(page.locator('.tabbar .tab', { hasText: '收发 2' })).toHaveClass(/tab-current/)
    await openConnPop(page, '收发 2')
    const pop = connPop(page)
    await pop.locator('.conn-type').selectOption('tcp-server')
    await pop.locator('[data-conn-form="tcp-server"] .conn-port').fill('25800')
    await pop.locator('.conn-toggle').click()
    await waitPageState(page, 'gui:1', 'open')
    await expect(page.locator('.tabbar .tab', { hasText: '收发 2' })).toBeVisible()
    const now = await headHeight()
    expect(now, '顶行高度随「断开」按钮变了').toBeCloseTo(base, 0)
    const encoding = await vis(page, '.tx-encoding').boundingBox()
    const disconnect = await vis(page, '.client-disconnect').boundingBox()
    expect(encoding, '编码下拉量不到').not.toBeNull()
    expect(disconnect, '「断开」按钮量不到').not.toBeNull()
    expect(disconnect!.height, '「断开」按钮与编码下拉不同高').toBeCloseTo(encoding!.height, 0)
    expect(disconnect!.y, '「断开」按钮与编码下拉没对齐').toBeCloseTo(encoding!.y, 0)
  })
})

test.describe('人机共享屏幕（票 17 留给 M4 的一条）', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('AI 经接口发送后界面发送框可见原文（票 17 映射表第 6 条；票 25 起发送框绑定页面状态，send_text 经轮询读回）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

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
