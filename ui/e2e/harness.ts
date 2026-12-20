// e2e 夹具（票 18 立的地基）：一条场景一个真的 `serve` 实例。
//
// - 实例是单独的进程（target/debug/debug-port serve），监听 127.0.0.1:0 让系统挑
//   临时端口；地址和令牌从实例发现文件读（DEBUG_PORT_INSTANCE_DIR 指临时目录），
//   不靠进程打印的那行。
// - 设置目录（XDG_CONFIG_HOME）也指临时目录：测试不碰真实的用户配置（spec 测试隔离）。
// - 调试机那一头用假调试机充当（接缝 4）：--port 0 起在临时端口，地址从它的打印里读；
//   串口场景用 PTY 回声调试机。重启恢复的场景要连着起两回，起实例的抓手单独成函数。
// - 导航地址带令牌 # 片段（ADR 0003）：从核心自己的地址进来，来源天然合法，
//   不绕访问控制。

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test as base, type Page } from '@playwright/test'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEBUG_PORT = join(REPO_ROOT, 'target', 'debug', 'debug-port')
const FAKE_BOARD = join(REPO_ROOT, 'target', 'debug', 'examples', 'fake_board')

const WAIT = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** 场景要的启动页：不带页、带 --serial 启动页、带 --ssh 启动页（调试机接假调试机；
 *  SSH 那格可选拒收密码，认证失败的场景用，默认来者不拒）、收发页（票 20 的场景用；
 *  serve 还没有按种类开启动页的参数，夹具经接口开一页）。 */
export type Startup =
  | { kind: 'plain' }
  | { kind: 'serial' }
  | { kind: 'ssh'; rejectPasswords?: boolean }
  | { kind: 'send-receive' }
  | { kind: 'send-receive-pty' }

/** PTY 回声调试机：写到调试机那头的字节原样回来，给收发页的串口场景充当真调试机。 */
export interface PtyBoard {
  /** 串口设备路径（从端），页面连它。 */
  path: string
  /** 拔掉调试机：杀掉调试机进程，核心那头的串口连接随之报错收场。 */
  unplug: () => void
}

/** 自己起一个实例的抓手：重启恢复的场景要连着起两回（票 19）。 */
export interface ServeOptions {
  /** 设置目录（XDG_CONFIG_HOME）：两回共用同一份，重启才恢复得出来。 */
  configDir: string
  instanceDir: string
  startup: Startup
  /** 额外的进程环境（票 23 的主题强制场景用：DEBUG_ASSISTANT_THEME）。
   *  同名变量盖过外面的，没给的就照外面的环境。 */
  env?: Record<string, string>
}

export interface ServeHandle {
  /** 实例的带令牌地址（# 片段里是令牌）。 */
  url: string
  /** 实例进程的家目录：夹具造的小目录，不碰真用户的家（list_dir 等默认
   *  路径的场景据此断言，CI 家目录大小/内容不受控，照实列会慢或空）。 */
  home: string
  /** 假调试机的 SSH 地址和密码（--ssh 启动页才有）；界面经接口连它用。 */
  ssh: { target: string; password: string } | null
  /** 假调试机的地址（ssh://root@host:port；serial 启动页没有调试机，是 null）。 */
  boardAddr: string | null
  /** 挂断调试机那一头（远端断开的场景用它）。 */
  killBoard: () => void
  /** 实例的临时配置目录（设置文件在 debug-port/settings.json）。 */
  configDir: string
  /** send-receive-pty 启动时的 PTY 回声调试机。 */
  board?: PtyBoard
  /** 收尾：先 TERM 后 KILL，假调试机跟着一起收。 */
  stop: () => Promise<void>
}

/** 起一个真的 `serve` 实例：临时实例目录、地址和令牌从发现文件读。 */
export async function startServe(options: ServeOptions): Promise<ServeHandle> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DEBUG_PORT_INSTANCE_DIR: options.instanceDir,
    XDG_CONFIG_HOME: options.configDir,
    RUST_LOG: 'warn',
    ...options.env,
  }
  // 收尾先杀核心：它退了，假调试机跟着没人管，一起收。
  const procs: ChildProcess[] = []
  let fakeBoardProc: ChildProcess | null = null
  let boardAddr: string | null = null
  let board: PtyBoard | undefined
  const args = ['serve', '--listen', '127.0.0.1:0']

  if (options.startup.kind === 'ssh') {
    // --say-every 让调试机每两秒报一次时：外壳加入之前的字节流不回放，
    // 晚到的外壳靠它和新键入看得到数据在流。--echo-keys/--demo-ansi 是
    // 票 21 场景要的回显与演示能力（键入路径的断言照样成立）。
    const boardArgs = ['--port', '0', '--say-every', '2', '--echo-keys', '--demo-ansi']
    if (options.startup.rejectPasswords === true) {
      boardArgs.push('--reject-passwords')
    }
    const started = await startFakeBoard(procs, env, boardArgs)
    fakeBoardProc = started.proc
    boardAddr = started.addr
    args.push('--ssh', `root@${started.addr}`)
    env.DEBUG_PORT_SSH_PASSWORD = 'secret'
  }
  if (options.startup.kind === 'serial') {
    // 设备路径是编的：启动页不挑设备在不在，页面照开、连接如实回已关闭。
    args.push('--serial', '/dev/ttyNOSUCH9:115200')
  }

  if (options.startup.kind === 'send-receive' || options.startup.kind === 'send-receive-pty') {
    // 收发页场景要一张空白的收发页当起点（票 20 的场景按单页写的定位器）。
    // 首启默认两页（票 19）会让全局定位器撞上第二份，所以这里以「存下来的
    // 标签」的方式起：恢复归核心（ADR 0002），重建出恰好一条收发页，
    // 开在外壳进来之前，首屏就有。已有的档案不盖（票 23 的分隔条场景连起
    // 两回：第二回的档案带着第一回落盘的 window.splitter，盖掉就不叫重启了）。
    const settingsDir = join(options.configDir, 'debug-port')
    mkdirSync(settingsDir, { recursive: true })
    const settingsFile = join(settingsDir, 'settings.json')
    if (!existsSync(settingsFile)) {
      writeFileSync(
        settingsFile,
        JSON.stringify({
          tabs: { keys: ['send_receive'], titles: ['收发 1'], current: 0 },
        }),
      )
    }
    if (options.startup.kind === 'send-receive-pty') {
      board = await startPtyBoard(procs)
    }
  }

  const core = spawn(DEBUG_PORT, args, { env, stdio: ['ignore', 'ignore', 'pipe'] })
  procs.unshift(core)
  let stderrTail = ''
  core.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-4000)
  })

  const info = await readDiscovery(options.instanceDir, core, stderrTail)

  const url = `http://${info.addr}/#${info.token}`
  return {
    url,
    home: env.HOME ?? '',
    ssh:
      boardAddr === null
        ? null
        : { target: boardAddr, password: String(env.DEBUG_PORT_SSH_PASSWORD) },
    boardAddr,
    killBoard: () => {
      if (fakeBoardProc === null) {
        throw new Error('这个启动页没有假调试机可挂断')
      }
      fakeBoardProc.kill('SIGKILL')
    },
    configDir: options.configDir,
    board,
    stop: async () => {
      await stop(procs)
    },
  }
}

export interface Shell {
  /** 开到带令牌地址上的页面。 */
  page: Page
  /** 实例进程的家目录（夹具造的小目录，见 ServeHandle.home）。 */
  home: string
  /** 实例的带令牌地址（# 片段里是令牌）。 */
  url: string
  /** 假调试机的 SSH 地址和密码（--ssh 启动页才有）；界面经接口连它用。 */
  ssh: { target: string; password: string } | null
  /** 假调试机的地址（ssh://root@host:port；serial 启动页没有调试机，是 null）。 */
  boardAddr: string | null
  /** 挂断调试机那一头（远端断开的场景用它）。 */
  killBoard: () => void
  /** 实例的临时配置目录（设置文件在 debug-port/settings.json）。 */
  configDir: string
  /** send-receive-pty 启动时的 PTY 回声调试机。 */
  board?: PtyBoard
  /** 页面发出的本地接口帧（夹具从导航前就录着，页面自己的连接也在内；票 02
   *  钉「选完即重连」的两步 connect 载荷用）。 */
  wire: Array<{ method: string; params: Record<string, unknown> }>
}

export const test = base.extend<{ startup: Startup; shell: Shell }>({
  startup: [{ kind: 'plain' }, { option: true }],

  shell: async ({ startup, page }, use) => {
    const work = mkdtempSync(join(tmpdir(), 'dbg-e2e-'))
    // 给实例一个小而受控的家目录：核心 list_dir 的默认起点在这，不碰真用户
    // 的家（CI 的家目录可能巨大或为空，列目录会慢或列不出东西）。
    const home = join(work, 'home')
    mkdirSync(home, { recursive: true })
    // 家目录里放一个文件：对话框列目录有东西可列（空目录也行，但有个条目
    // 能顺带验出「列出了内容」）。
    writeFileSync(join(home, 'readme.txt'), '')
    // 页面发出的接口帧从导航前就录（票 02：页面自己的连接在导航那拍就建，
    // 后装的监听听不到它）。
    const wire: Shell['wire'] = []
    page.on('websocket', (ws) => {
      ws.on('framesent', (data) => {
        try {
          const message = JSON.parse(String(data.payload)) as {
            method?: string
            params?: Record<string, unknown>
          }
          if (message.method !== undefined) {
            wire.push({ method: message.method, params: message.params ?? {} })
          }
        } catch {
          // 非 JSON 的帧不记。
        }
      })
    })
    let served: ServeHandle | null = null
    try {
      served = await startServe({
        configDir: join(work, 'config'),
        instanceDir: join(work, 'instances'),
        startup,
        env: { HOME: home },
      })
      if (served.board !== undefined) {
        // PTY 调试机要先让扫描看得见再开页面（票 sr-side-groups/02 的 PTY 夹具）：
        // 设备的原生下拉（终端页与收发页同款）只能选清单里有的路径，
        // routeWebSocket 要赶在页面建连接之前装。
        await routeSerialScanWithBoard(page, served.board.path)
      }
      await page.goto(served.url)
      await use({
        page,
        url: served.url,
        home,
        ssh: served.ssh,
        boardAddr: served.boardAddr,
        killBoard: served.killBoard,
        configDir: served.configDir,
        board: served.board,
        wire,
      })
    } finally {
      await served?.stop()
      rmSync(work, { recursive: true, force: true })
    }
  },
})

/** 经界面的页面调一个本地接口方法（另开一条 WebSocket，不碰外壳自己的那条）。
 *  按回答的 id 认：核心的事件走在回答前面（票 19），事件帧没有 id——跳过它们
 *  等带 id 的那条，免得 pages_changed 抢在回答前时接错（评审修复把三处
 *  「按 id 认回答」的写法收拢进夹具，reorder-ownership 的自备 rpc 与
 *  shell.spec 的内联版都归这里）。 */
export function callMethod<R = unknown>(
  page: Page,
  method: string,
  params: Record<string, unknown>,
): Promise<{ ok: boolean; error: string | null; result: R }> {
  return page.evaluate(
    ({ method, params }) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://${location.host}/ws?token=${location.hash.slice(1)}`)
        ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }))
        ws.onmessage = (event) => {
          const message = JSON.parse(String(event.data)) as {
            id?: number
            ok?: boolean
            error?: string | null
            result?: R
          }
          if (message.id !== 1) {
            return
          }
          resolve({
            ok: message.ok === true,
            error: message.error ?? null,
            result: message.result as R,
          })
          ws.close()
        }
        ws.onerror = () => reject(new Error('接口连不上'))
      }),
    { method, params },
  )
}

/** 轮询某个页面的连接三态，等它落到 `want`（开连接是异步的）。 */
export async function waitPageState(page: Page, pageRef: string, want: string, timeout?: number): Promise<void> {
  await expect
    .poll(
      async () => {
        const answer = await callMethod<{ pages: { id: string; state: string }[] }>(
          page,
          'pages',
          {},
        )
        return answer.result?.pages?.find((p) => p.id === pageRef)?.state
      },
      timeout === undefined ? undefined : { timeout },
    )
    .toBe(want)
}

/** 新建一条不连的页面：建页入口是页签栏右端的「+」菜单（plus-direct-create/
 *  01 点选直建），但夹具要的「不连的页」与「不惊动外壳视图态」仍走本地接口
 *  （票 18 借接口开页的先例）。新页签随 pages_changed 事件出现在界面上；
 *  「+」菜单本身的建页流归 tab-shell/config-popup 的专属场景钉，这里不碰。 */
export async function createPage(page: Page, kind: '收发页' | '终端页'): Promise<void> {
  await callMethod(page, 'new_page', { plugin: kind === '收发页' ? 'send_receive' : 'terminal' })
}

/** 经页签栏右端的「+」开种类菜单（plus-direct-create/01：建页回归加号直建）；
 *  已开着就不再点——加号是开关，再点会收起。菜单在页签栏里（CSS 锚在加号
 *  正下方），点外收起豁免页签栏。 */
export async function openPlusMenu(page: Page): Promise<void> {
  if ((await page.locator('.tab-menu').count()) === 0) {
    await page.locator('.tab-add').click()
  }
}

/** 点某页签上的「⋯」开它的连接弹层（票 panel-create-draft/02：这一页的连接
 *  ——状态药丸 + 参数表单 + 脚部按钮）；已开着就不再点——连接点是开关，再点
 *  会收起。非当前页也能开（不切页）。 */
export async function openConnPop(page: Page, title: string): Promise<void> {
  if ((await page.locator('.conn-pop').count()) === 0) {
    await page
      .locator('.tabbar .tab', { hasText: title })
      .locator('.tab-conn')
      .click()
  }
}

/** 收发页连串口：走本地接口直接 connect（建页入口是「+」菜单、连接段住页签
 *  「⋯」弹层——plus-direct-create/01 与票 panel-create-draft/02 的形态，夹具的
 *  「连上再断言数据」与界面路径解耦；connect 的界面语义归 tab-shell/config-
 *  popup 与 sr 的弹层表单场景钉）。
 *  页面认启动页 gui:0（send-receive* 启动的唯一一条），开连接是异步的，等轮询
 *  落到已打开再回来。设备路径要进扫描清单（连接段的下拉与页面表单都吃扫描）：
 *  PTY 调试机由 routeSerialScanWithBoard 补进扫描回答（票 sr-side-groups/02）。 */
export async function connectSerial(page: Page, device: string): Promise<void> {
  await callMethod(page, 'connect', { page: 'gui:0', conn_type: 'serial', open: true, device })
  await waitPageState(page, 'gui:0', 'open')
}

/**
 * 收发页默认编码是 HEX（f0c0ae0，2026-12-20 用户口径）：按「可读文本」发/
 * 看的场景先切回 ASCII——两处「编码」下拉（数据日志显示、数据发送编码）
 * 各一格，update_options 现值即生效。控件按可见页面槽取（多页并存时不误中
 * 隐藏那份）。
 */
export async function pickAsciiEncoding(page: Page): Promise<void> {
  await page.locator('.page-slot:not([hidden]) .rx-encoding').selectOption('ascii')
  await page.locator('.page-slot:not([hidden]) .tx-encoding').selectOption('ascii')
}

/**
 * 起一块 PTY 回声调试机（接缝 4 的替身）：python3 开一对伪终端，从端路径打印出来
 * 当串口设备，写到主端的字节原样写回去。核心那头把从端设成原始模式
 * （serial 连接自己的事），字节两个方向都不走线路规程。
 */
async function startPtyBoard(procs: ChildProcess[]): Promise<PtyBoard> {
  const script = [
    'import os, pty, time',
    'master, slave = pty.openpty()',
    'print(os.ttyname(slave), flush=True)',
    'while True:',
    '    try:',
    '        data = os.read(master, 4096)',
    '        if data:',
    '            os.write(master, data)',
    '    except OSError:',
    '        time.sleep(0.05)',
  ].join('\n')
  const board = spawn('python3', ['-c', script], { stdio: ['ignore', 'pipe', 'ignore'] })
  procs.push(board)
  let printed = ''
  board.stdout?.on('data', (chunk: Buffer) => {
    printed += chunk.toString()
  })
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const path = printed.split('\n').find((line) => line.startsWith('/dev/pts/'))
    if (path !== undefined && path !== '') {
      return {
        path,
        unplug: () => {
          board.kill('SIGKILL')
        },
      }
    }
    if (board.exitCode !== null || board.signalCode !== null) {
      throw new Error(`PTY 调试机退出了（code=${board.exitCode}）：${printed}`)
    }
    await WAIT(50)
  }
  throw new Error(`PTY 调试机 10 秒内没报出设备路径：${printed}`)
}

/** 起一块假调试机（临时端口），把它的 ssh 地址和进程要回来。场景自己也能起：
 *  假调试机的输出只伺候先到的会话（SshTestServer 的输出通道只接第一条），
 *  第二条要有自己的回声就得再起一块（票 reorder-stable-identity/03）；
 *  进程交给调用方收尾（procs 里自己 kill）。 */
export async function startFakeBoard(
  procs: ChildProcess[],
  env: NodeJS.ProcessEnv,
  boardArgs: string[],
): Promise<{ addr: string; proc: ChildProcess }> {
  const board = spawn(FAKE_BOARD, boardArgs, {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  procs.push(board)
  let printed = ''
  board.stdout?.on('data', (chunk: Buffer) => {
    printed += chunk.toString()
  })
  board.stderr?.resume()
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    const match = /ssh:\/\/root@(\d+\.\d+\.\d+\.\d+:\d+)/.exec(printed)
    if (match?.[1] !== undefined) {
      return { addr: match[1], proc: board }
    }
    if (board.exitCode !== null || board.signalCode !== null) {
      throw new Error(`假调试机退出了（code=${board.exitCode}, signal=${board.signalCode}）：${printed}`)
    }
    await WAIT(100)
  }
  throw new Error(`假调试机 10 秒内没报出地址：${printed}`)
}

/** 让扫描清单含 PTY 调试机（票 sr-side-groups/02）：serialport 在本机的回退扫描
 *  （/sys/class/tty，无 libudev）够不到 openpty 的从端，设备的原生下拉没有这条
 *  就选不了。装一条 WebSocket 路由（要赶在页面建连接之前），把 list_serial_ports
 *  的回答补上调试机路径，其余消息双向原样转发——PTY 调试机在这里充当「扫得见的
 *  串口设备」。 */
async function routeSerialScanWithBoard(page: Page, boardPath: string): Promise<void> {
  await page.routeWebSocket(/\/ws/, (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((message) => {
      server.send(typeof message === 'string' ? message : message.toString())
    })
    server.onMessage((message) => {
      const text = typeof message === 'string' ? message : message.toString()
      try {
        const answer = JSON.parse(text) as {
          result?: { ports?: Array<{ port: string; description: string | null }> }
        }
        const ports = answer.result?.ports
        if (ports === undefined) {
          ws.send(text)
          return
        }
        if (!ports.some((info) => info.port === boardPath)) {
          ports.push({ port: boardPath, description: null })
        }
        ws.send(JSON.stringify(answer))
      } catch {
        ws.send(text)
      }
    })
  })
}

/** 从实例发现文件读地址和令牌（票 18：不靠进程打印的那行）。 */
async function readDiscovery(
  instanceDir: string,
  core: ChildProcess,
  stderrTail: string,
): Promise<{ addr: string; token: string }> {
  const path = join(instanceDir, 'instance.json')
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (core.exitCode !== null || core.signalCode !== null) {
      throw new Error(`serve 提前退了（code=${core.exitCode}, signal=${core.signalCode}）：${stderrTail}`)
    }
    if (existsSync(path)) {
      const text = readFileSync(path, 'utf8')
      const info = JSON.parse(text) as { addr: string; token: string }
      if (info.addr === undefined || info.token === undefined) {
        throw new Error(`发现文件不像样：${text}`)
      }
      return info
    }
    await WAIT(100)
  }
  throw new Error(`实例发现文件 10 秒内没出现（${path}）：${stderrTail}`)
}

/** 收尾：先 TERM 后 KILL，别把实例和调试机留给下一个场景。 */
async function stop(procs: ChildProcess[]): Promise<void> {
  for (const proc of procs) {
    proc.kill('SIGTERM')
  }
  const deadline = Date.now() + 2000
  for (const proc of procs) {
    while (
      proc.exitCode === null &&
      proc.signalCode === null &&
      Date.now() < deadline
    ) {
      await WAIT(10)
    }
    proc.kill('SIGKILL')
  }
}
