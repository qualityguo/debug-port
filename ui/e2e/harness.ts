// e2e 夹具（票 18 立的地基）：一条场景一个真的 `serve` 实例。
//
// - 实例是单独的进程（target/debug/debug-port serve），监听 127.0.0.1:0 让系统挑
//   临时端口；地址和令牌从实例发现文件读（DEBUG_PORT_INSTANCE_DIR 指临时目录），
//   不靠进程打印的那行。
// - 设置目录（XDG_CONFIG_HOME）也指临时目录：测试不碰真实的用户配置（spec 测试隔离）。
// - 板子那一头用假板子充当（接缝 4）：--port 0 起在临时端口，地址从它的打印里读。
// - 导航地址带令牌 # 片段（ADR 0003）：从核心自己的地址进来，来源天然合法，
//   不绕访问控制。

import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test as base, type Page } from '@playwright/test'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEBUG_PORT = join(REPO_ROOT, 'target', 'debug', 'debug-port')
const FAKE_BOARD = join(REPO_ROOT, 'target', 'debug', 'examples', 'fake_board')

const WAIT = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** 场景要的启动页：不带页、带 --serial 启动页、带 --ssh 启动页（板子接假板子；
 *  SSH 那格可选拒收密码，认证失败的场景用，默认来者不拒）、收发页（票 20 的场景用；
 *  serve 还没有按种类开启动页的参数，夹具经接口开一页）。 */
export type Startup =
  | { kind: 'plain' }
  | { kind: 'serial' }
  | { kind: 'ssh'; rejectPasswords?: boolean }
  | { kind: 'send-receive' }
  | { kind: 'send-receive-pty' }

/** PTY 回声板子：写到板子那头的字节原样回来，给收发页的串口场景充当真板子。 */
export interface PtyBoard {
  /** 串口设备路径（从端），页面连它。 */
  path: string
  /** 拔掉板子：杀掉板子进程，核心那头的串口连接随之报错收场。 */
  unplug: () => void
}

export interface Shell {
  /** 开到带令牌地址上的页面。 */
  page: Page
  /** 实例的带令牌地址（# 片段里是令牌）。 */
  url: string
  /** 假板子的地址（ssh://root@host:port；serial 启动页没有板子，是 null）。 */
  boardAddr: string | null
  /** 挂断板子那一头（远端断开的场景用它）。 */
  killBoard: () => void
  /** 实例的临时配置目录（设置文件在 debug-port/settings.json）。 */
  configDir: string
  /** send-receive-pty 启动时的 PTY 回声板子。 */
  board?: PtyBoard
}

export const test = base.extend<{ startup: Startup; shell: Shell }>({
  startup: [{ kind: 'plain' }, { option: true }],

  shell: async ({ startup, page }, use) => {
    const work = mkdtempSync(join(tmpdir(), 'dbg-e2e-'))
    const instanceDir = join(work, 'instances')
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      DEBUG_PORT_INSTANCE_DIR: instanceDir,
      XDG_CONFIG_HOME: join(work, 'config'),
      RUST_LOG: 'warn',
    }
    // 收尾先杀核心：它退了，假板子跟着没人管，一起收。
    const procs: ChildProcess[] = []
    let fakeBoardProc: ChildProcess | null = null
    let boardAddr: string | null = null
    let board: PtyBoard | undefined
    const args = ['serve', '--listen', '127.0.0.1:0']

    try {
      if (startup.kind === 'ssh') {
        // --say-every 让板子每两秒报一次时：外壳加入之前的字节流不回放，
        // 晚到的外壳靠它和新键入看得到数据在流。--echo-keys/--demo-ansi 是
        // 票 21 场景要的回显与演示能力（键入路径的断言照样成立）。
        const boardArgs = ['--port', '0', '--say-every', '2', '--echo-keys', '--demo-ansi']
        if (startup.rejectPasswords === true) {
          boardArgs.push('--reject-passwords')
        }
        const started = await startFakeBoard(procs, env, boardArgs)
        fakeBoardProc = started.proc
        boardAddr = started.addr
        args.push('--ssh', `root@${started.addr}`)
        env.DEBUG_PORT_SSH_PASSWORD = 'secret'
      }
      if (startup.kind === 'serial') {
        // 设备路径是编的：启动页不挑设备在不在，页面照开、连接如实回已关闭。
        args.push('--serial', '/dev/ttyNOSUCH9:115200')
      }

      const core = spawn(DEBUG_PORT, args, { env, stdio: ['ignore', 'ignore', 'pipe'] })
      procs.unshift(core)
      let stderrTail = ''
      core.stderr?.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-4000)
      })

      const info = await readDiscovery(instanceDir, core, stderrTail)

      if (startup.kind === 'send-receive' || startup.kind === 'send-receive-pty') {
        // 收发页场景：serve 的启动页只有终端两种（M0 的 --serial/--ssh），收发页
        // 经接口开（new_page 默认种类就是收发页），开在外壳进来之前，首屏就有。
        await callMethod(info, 'new_page', { plugin: 'send_receive' })
        if (startup.kind === 'send-receive-pty') {
          board = await startPtyBoard(procs)
        }
      }

      const url = `http://${info.addr}/#${info.token}`
      await page.goto(url)
      await use({
        page,
        url,
        boardAddr,
        killBoard: () => {
          if (fakeBoardProc === null) {
            throw new Error('这个启动页没有假板子可挂断')
          }
          fakeBoardProc.kill('SIGKILL')
        },
        configDir: join(work, 'config'),
        board,
      })
    } finally {
      await stop(procs)
      rmSync(work, { recursive: true, force: true })
    }
  },
})

/** 在实例上打一条方法调用并等回答（夹具自用：开收发页）。 */
async function callMethod(
  info: { addr: string; token: string },
  method: string,
  params: unknown,
): Promise<void> {
  const ws = new WebSocket(`ws://${info.addr}/ws?token=${info.token}`)
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify({ id: 1, method, params }))
    })
    ws.addEventListener('message', (event) => {
      const answer = JSON.parse(String(event.data)) as { ok: boolean; error: string | null }
      if (answer.ok) {
        resolve()
      } else {
        reject(new Error(`${method} 没成功：${answer.error ?? '没说原因'}`))
      }
      ws.close()
    })
    ws.addEventListener('error', () => reject(new Error('接口连不上')))
  })
}

/**
 * 起一块 PTY 回声板子（接缝 4 的替身）：python3 开一对伪终端，从端路径打印出来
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
      throw new Error(`PTY 板子退出了（code=${board.exitCode}）：${printed}`)
    }
    await WAIT(50)
  }
  throw new Error(`PTY 板子 10 秒内没报出设备路径：${printed}`)
}

/** 起一块假板子（临时端口），把它的 ssh 地址和进程要回来。 */
async function startFakeBoard(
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
      throw new Error(`假板子退出了（code=${board.exitCode}, signal=${board.signalCode}）：${printed}`)
    }
    await WAIT(100)
  }
  throw new Error(`假板子 10 秒内没报出地址：${printed}`)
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

/** 收尾：先 TERM 后 KILL，别把实例和板子留给下一个场景。 */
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
