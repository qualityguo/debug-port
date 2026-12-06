// M0 关卡的量测：20 MB 无缺口、持续吞吐、按键回显延迟。
//
//   node scripts/measure.mjs
//
// 自己生成 20 MB 数据、起假板子和核心，调起 Windows 的无头 Chrome 打开界面，
// 往终端里键入 cat（界面自己的连接负责显示），页面里另开的一条连接数流帧的
// 字节和缺口（它和终端收到的字节流一模一样，量的就是同一条传输）。
// 回显延迟：真实键入一个字符，轮询终端的 DOM 等它出现。

import { spawn, execSync } from 'node:child_process'
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WebSocket from '../ui/node_modules/ws/index.js'

const MEGABYTES = 20
const DEBUG_PORT = 9300 + Math.floor(Math.random() * 90)
const CHROME_WSL = '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe'
const CHROME_WIN = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
const WAIT = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.error('[measure]', ...a)

const work = mkdtempSync(join(tmpdir(), 'dbg-measure-'))
const dataFile = join(work, 'big.bin')
let board, core
function killChrome(marker) {
  const ps = `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -match '${marker}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
  const encoded = Buffer.from(ps, 'utf16le').toString('base64')
  try { execSync(`powershell.exe -NoProfile -EncodedCommand ${encoded}`, { stdio: 'ignore' }) } catch {}
}
function cleanup() {
  try { core?.kill() } catch {}
  try { board?.kill() } catch {}
  killChrome('dbg-measure-profile')
}
process.on('exit', cleanup)
const die = () => process.exit(1)
process.on('SIGINT', die)
process.on('SIGTERM', die)

// 1) 数据：80 列加换行的行，重复到 20 MB。内容确定，vt100 比对也用它。
{
  const line = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz!@#$%^&*() 0123456789\r\n'
  const buf = Buffer.from(line.repeat(Math.ceil((MEGABYTES * 1024 * 1024) / line.length)))
  writeFileSync(dataFile, buf.subarray(0, MEGABYTES * 1024 * 1024))
  log(`数据文件 ${MEGABYTES} MB`)
}

// 2) 假板子 + 核心。
board = spawn('./target/debug/examples/fake_board', ['--port', '2222', '--serve-file', dataFile, '--say-every', '2'], { stdio: 'ignore' })
await WAIT(1500)
core = spawn('./target/debug/debug-port', ['serve', '--listen', '127.0.0.1:8765', '--ssh', 'root@127.0.0.1:2222'], {
  stdio: 'ignore',
  env: { ...process.env, DEBUG_PORT_SSH_PASSWORD: 'secret', DEBUG_PORT_INSTANCE_DIR: join(work, 'instances'), RUST_LOG: 'warn' },
})
await WAIT(2500)
const info = JSON.parse(execSync(`cat ${join(work, 'instances')}/instance.json`).toString())
const url = `http://127.0.0.1:8765/#${info.token}`
log('页面地址拿到了')

// 3) 无头 Chrome，挂调试口。
killChrome('dbg-measure-profile')
const profile = `C:\\Users\\Public\\dbg-e2e\\dbg-measure-profile-${Date.now()}`
const chrome = spawn(CHROME_WSL, ['--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, '--window-size=1100,800', url], { stdio: 'ignore' })

let chromeVersion = ''
{
  const ps = `(Get-Item '${CHROME_WIN}').VersionInfo.ProductVersion`
  const encoded = Buffer.from(ps, 'utf16le').toString('base64')
  try { chromeVersion = execSync(`powershell.exe -NoProfile -EncodedCommand ${encoded}`).toString().trim() } catch {}
}
let networkMode = '未知'
{
  const ps = `(Get-Content $env:USERPROFILE\\.wslconfig -ErrorAction SilentlyContinue | Select-String networkingMode).Line`
  const encoded = Buffer.from(ps, 'utf16le').toString('base64')
  try { networkMode = execSync(`powershell.exe -NoProfile -EncodedCommand ${encoded}`).toString().trim() || '默认（NAT）' } catch {}
}

let targets
for (let i = 0; i < 30; i++) {
  await WAIT(1000)
  try {
    targets = await fetch(`http://localhost:${DEBUG_PORT}/json`).then((r) => r.json())
    if (targets.some((t) => t.type === 'page' && t.url.includes('8765'))) break
  } catch {}
}
const page = targets.find((t) => t.type === 'page' && t.url.includes('8765'))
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
await WAIT(3000)

// 终端就绪：界面自己的连接收到了报时行。
for (let i = 0; i < 30; i++) {
  const r = await send('Runtime.evaluate', { expression: `document.querySelector('.xterm-rows')?.textContent.includes('报时')`, returnByValue: true })
  if (r.result?.result?.value) break
  if (i === 29) {
    const d = await send('Runtime.evaluate', { expression: "JSON.stringify({status: document.querySelector('.status')?.textContent, url: location.href.slice(-14), rows: document.querySelectorAll('.xterm-rows > div').length, wsHost: location.host})", returnByValue: true })
    throw new Error(`终端一直没出现输出；页面：${d.result?.result?.value}`)
  }
  await WAIT(500)
}
log('终端就绪')

async function typeChar(ch, enter = false) {
  if (enter) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter' })
    return
  }
  await send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, unmodifiedText: ch })
  await send('Input.dispatchKeyEvent', { type: 'keyUp' })
}

// 页面里另开一条连接，数同一条字节流的帧、字节和缺口。
const counterReady = send('Runtime.evaluate', { expression: `
  (async () => {
    const ws = new WebSocket(\`ws://\${location.host}/ws?token=\${location.hash.slice(1)}\`);
    ws.binaryType = 'arraybuffer';
    window.__m = { bytes: 0, frames: 0, gaps: 0, next: null, t0: 0, tEnd: 0, catStart: 0, catBytes0: 0 };
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('ws 打不开')) });
    ws.onmessage = (e) => {
      if (!(e.data instanceof ArrayBuffer)) return;
      const b = new Uint8Array(e.data);
      if (b[0] !== 1) return;
      const v = new DataView(e.data);
      if (v.getUint32(1, true) !== 1) return;
      const offset = v.getBigUint64(5, true);
      if (window.__m.next !== null && offset !== window.__m.next) window.__m.gaps++;
      window.__m.next = offset + BigInt(b.length - 13);
      window.__m.bytes += b.length - 13;
      window.__m.frames++;
      if (window.__m.t0 === 0) window.__m.t0 = performance.now();
    };
    return 'counting';
  })()
`, returnByValue: true, awaitPromise: true }).then((r) => r.result?.result?.value)
log('计数连接：', await counterReady)

// 空闲回显：打一串不会撞上普通输出的字符，轮询 DOM 等它出现。
async function echoLatency(marker) {
  const t0 = Date.now()
  for (const ch of marker) await typeChar(ch)
  for (let i = 0; i < 500; i++) {
    const r = await send('Runtime.evaluate', { expression: `document.querySelector('.xterm-rows')?.textContent.includes('${marker}')`, returnByValue: true })
    if (r.result?.result?.value) return Date.now() - t0
    await WAIT(2)
  }
  return null
}
const idleEchoMs = await echoLatency('q7z')
log(`空闲回显 ${idleEchoMs} ms`)
await typeChar('', true)
await WAIT(500)

// 计数基线（cat 之前），触发 cat，测进行中的回显，等字节停稳再采一次。
async function sample() {
  const r = await send('Runtime.evaluate', { expression: `window.__m ? JSON.stringify({b: window.__m.bytes, g: window.__m.gaps, f: window.__m.frames, now: performance.now()}) : 'null'`, returnByValue: true })
  return JSON.parse(r.result.result.value)
}
const baseline = await sample()
await typeChar('c'); await typeChar('a'); await typeChar('t')
await typeChar('', true)
await WAIT(2000)
const busyEchoMs = await echoLatency('w8k')
log(`繁忙回显 ${busyEchoMs} ms`)
// 忙碌期间打的字符混在洪流里，清行再说，免得影响下一次判断。
await typeChar('', true)

let last = -1
let final
while (true) {
  final = await sample()
  if (final === null || final.b === last) break
  last = final.b
  await WAIT(3000)
}

const receivedBytes = final.b - baseline.b
const elapsedS = (final.now - baseline.now) / 1000
const throughputMBps = receivedBytes / 1024 / 1024 / elapsedS
const expected = MEGABYTES * 1024 * 1024

console.log(JSON.stringify({
  chromeVersion,
  networkMode,
  expectedBytes: expected,
  receivedBytes,
  gaps: final.g,
  frames: final.f,
  seconds: Number(elapsedS.toFixed(2)),
  throughputMBps: Number(throughputMBps.toFixed(2)),
  idleEchoMs,
  busyEchoMs,
  pass: {
    noGaps: final.g === 0 && receivedBytes >= expected,
    throughput: throughputMBps >= 5,
    idleEcho: idleEchoMs !== null && idleEchoMs <= 50,
    busyEcho: busyEchoMs !== null && busyEchoMs <= 200,
  },
}, null, 2))
process.exit(0)
