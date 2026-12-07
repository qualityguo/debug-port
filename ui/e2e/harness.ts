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

/** 场景要的启动页：不带页、带 --serial 启动页、带 --ssh 启动页（板子接假板子）。
 *  SSH 那格可选拒收密码（认证失败的场景用），默认来者不拒。 */
export type Startup =
  | { kind: 'plain' }
  | { kind: 'serial' }
  | { kind: 'ssh'; rejectPasswords?: boolean }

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
    let board: ChildProcess | null = null
    let boardAddr: string | null = null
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
        board = started.proc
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
      const url = `http://${info.addr}/#${info.token}`
      await page.goto(url)
      await use({
        page,
        url,
        boardAddr,
        killBoard: () => {
          if (board === null) {
            throw new Error('这个启动页没有假板子可挂断')
          }
          board.kill('SIGKILL')
        },
        configDir: join(work, 'config'),
      })
    } finally {
      await stop(procs)
      rmSync(work, { recursive: true, force: true })
    }
  },
})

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
