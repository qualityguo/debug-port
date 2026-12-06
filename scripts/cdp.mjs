// 量测脚本共用的无头 Edge + CDP 管线：起浏览器、开页面、挂调试口。
// 两个脚本各自只留自己的量测逻辑；export 的三样东西见下。

import { spawn } from 'node:child_process'
import { join } from 'node:path'
import WebSocket from '../ui/node_modules/ws/index.js'

export const EDGE = '/usr/bin/microsoft-edge'

export const WAIT = (ms) => new Promise((r) => setTimeout(r, ms))

/// 起无头 Edge 打开 url，等页面出现在调试口上。work 是资料目录所在的临时目录。
/// 回来 { edge, send }：edge 归调用方收尾（kill），send 直接发 CDP 命令（已 Runtime.enable）。
/// match 是页面 url 里该有的字样，用来认出自己开的那个标签页。
export async function openHeadlessPage({ cdpPort, url, match, work }) {
  const edge = spawn(EDGE, [
    '--headless=new',
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${join(work, 'edge-profile')}`,
    '--window-size=1100,800',
    '--no-sandbox',
    url,
  ], { stdio: 'ignore' })

  let targets
  for (let i = 0; i < 30; i++) {
    await WAIT(1000)
    try {
      targets = await fetch(`http://localhost:${cdpPort}/json`).then((r) => r.json())
      if (targets.some((t) => t.type === 'page' && t.url.includes(match))) break
    } catch {}
  }
  const page = targets.find((t) => t.type === 'page' && t.url.includes(match))
  if (!page) throw new Error('页面没起来')

  const cdp = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 256 * 1024 * 1024 })
  await new Promise((r) => cdp.on('open', r))
  let nextId = 1
  const pending = new Map()
  cdp.on('message', (raw) => {
    const m = JSON.parse(raw)
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id) }
  })
  const send = (method, params) => new Promise((resolve) => {
    const id = nextId++
    pending.set(id, resolve)
    cdp.send(JSON.stringify({ id, method, params }))
  })
  await send('Runtime.enable')
  return { edge, send }
}
