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
import { expect, test as base, type Page } from '@playwright/test'

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const DEBUG_PORT = join(REPO_ROOT, 'target', 'debug', 'debug-port')
const FAKE_BOARD = join(REPO_ROOT, 'target', 'debug', 'examples', 'fake_board')

const WAIT = (ms: number) => new Promise<void>((done) => setTimeout(done, ms))

/** 一条场景要的启动页：不带页、带 --serial 启动页、带 --ssh 启动页（板子接假板子）。 */
export type Startup = { kind: 'plain' } | { kind: 'serial' } | { kind: 'ssh' }

/** 自己起一个实例的抓手：重启恢复的场景要连着起两回（票 19）。 */
export interface ServeOptions {
  /** 设置目录（XDG_CONFIG_HOME）：两回共用同一份，重启才恢复得出来。 */
  configDir: string
  instanceDir: string
  startup: Startup
}

export interface ServeHandle {
  /** 实例的带令牌地址（# 片段里是令牌）。 */
  url: string
  /** 假板子的 SSH 地址和密码（--ssh 启动才有）；界面经接口连它用。 */
  ssh: { target: string; password: string } | null
  /** 收尾：先 TERM 后 KILL，假板子跟着一起收。 */
  stop: () => Promise<void>
}

/** 起一个真的 `serve` 实例：临时实例目录、地址和令牌从发现文件读。 */
export async function startServe(options: ServeOptions): Promise<ServeHandle> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DEBUG_PORT_INSTANCE_DIR: options.instanceDir,
    XDG_CONFIG_HOME: options.configDir,
    RUST_LOG: 'warn',
  }
  // 收尾先杀核心：它退了，假板子跟着没人管，一起收。
  const procs: ChildProcess[] = []
  const args = ['serve', '--listen', '127.0.0.1:0']
  let sshTarget: string | null = null

  if (options.startup.kind === 'ssh') {
    // --say-every 让板子每两秒报一次时：外壳加入之前的字节流不回放，
    // 晚到的外壳靠它和新键入看得到数据在流。
    sshTarget = `root@${await startFakeBoard(procs, env)}`
    args.push('--ssh', sshTarget)
    env.DEBUG_PORT_SSH_PASSWORD = 'secret'
  }
  if (options.startup.kind === 'serial') {
    // 设备路径是编的：启动页不挑设备在不在，页面照开、连接如实回已关闭。
    args.push('--serial', '/dev/ttyNOSUCH9:115200')
  }

  const core = spawn(DEBUG_PORT, args, { env, stdio: ['ignore', 'ignore', 'pipe'] })
  procs.unshift(core)
  core.stderr?.on('data', (chunk: Buffer) => {
    stderrTail += chunk.toString()
  })
  let stderrTail = ''
  core.stderr?.on('data', (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString()).slice(-4000)
  })

  const info = await readDiscovery(options.instanceDir, core, stderrTail)
  const url = `http://${info.addr}/#${info.token}`
  return {
    url,
    ssh:
      sshTarget === null
        ? null
        : {
            target: sshTarget.replace(/^root@/, ''),
            password: String(env.DEBUG_PORT_SSH_PASSWORD),
          },
    stop: async () => {
      if (stderrTail.trim() !== '') {
        try {
          const fs = await import('node:fs')
          fs.appendFileSync('/tmp/opencode/m4-notes/serve-e2e.log', `==== ${new Date().toISOString()} ====\n${stderrTail}\n`)
        } catch { /* 排障用 */ }
      }
      await stop(procs)
    },
  }
}

export interface Shell {
  /** 开到带令牌地址上的页面。 */
  page: Page
  /** 实例的带令牌地址（# 片段里是令牌）。 */
  url: string
  /** 假板子的 SSH 地址和密码（--ssh 启动页才有）；界面经接口连它用。 */
  ssh: { target: string; password: string } | null
}

export const test = base.extend<{ startup: Startup; shell: Shell }>({
  startup: [{ kind: 'plain' }, { option: true }],

  shell: async ({ startup, page }, use) => {
    const work = mkdtempSync(join(tmpdir(), 'dbg-e2e-'))
    let served: ServeHandle | null = null
    try {
      served = await startServe({
        configDir: join(work, 'config'),
        instanceDir: join(work, 'instances'),
        startup,
      })
      await page.goto(served.url)
      await use({ page, url: served.url, ssh: served.ssh })
    } finally {
      await served?.stop()
      rmSync(work, { recursive: true, force: true })
    }
  },
})

/** 经界面的页面调一个本地接口方法（另开一条 WebSocket，不碰外壳自己的那条）。 */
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
          resolve(JSON.parse(String(event.data)))
          ws.close()
        }
        ws.onerror = () => reject(new Error('接口连不上'))
      }),
    { method, params },
  )
}

/** 轮询某个页面的连接三态，等它落到 `want`（开连接是异步的）。 */
export async function waitPageState(
  page: Page,
  pageRef: string,
  want: string,
): Promise<void> {
  await expect
    .poll(async () => {
      const answer = await callMethod<{ pages: { id: string; state: string }[] }>(
        page,
        'pages',
        {},
      )
      return answer.result?.pages?.find((p) => p.id === pageRef)?.state
    })
    .toBe(want)
}

/** 起一块假板子（临时端口），把它的 ssh 地址要回来。 */
async function startFakeBoard(procs: ChildProcess[], env: NodeJS.ProcessEnv): Promise<string> {
  const board = spawn(FAKE_BOARD, ['--port', '0', '--say-every', '2'], {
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
      return match[1]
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
