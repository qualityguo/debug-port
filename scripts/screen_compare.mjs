// M0 关卡的 vt100 / xterm.js 屏幕比对：同一条字节流喂两边，比对屏幕内容。
//
//   just screen-compare
//
// 生成一段确定的 ANSI 字节流（清屏、光标定位、全屏重绘、滚动、256 色、
// 宽字符、行尾折行），一边喂给 Rust 的 vt100 库（examples/vt100_screen），
// 一边喂给本机无头 Edge 里的 xterm.js，逐行比对文本和颜色网格。
// vt100 够不够用（方案附录 D）就看这份比对。

import { spawn, spawnSync } from 'node:child_process'
import { writeFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import WebSocket from '../ui/node_modules/ws/index.js'

const ROWS = 24
const COLS = 80
const HTTP_PORT = 9400 + Math.floor(Math.random() * 90)
const CDP_PORT = 9500 + Math.floor(Math.random() * 90)
const EDGE = '/usr/bin/microsoft-edge'
const WAIT = (ms) => new Promise((r) => setTimeout(r, ms))
const log = (...a) => console.error('[compare]', ...a)

const work = mkdtempSync(join(tmpdir(), 'dbg-screen-'))
const streamFile = join(work, 'screen.bin')
let server, edge
function cleanup() {
  try { edge?.kill() } catch {}
  try { server?.close() } catch {}
  try { rmSync(work, { recursive: true, force: true }) } catch {}
}
process.on('exit', cleanup)
const die = () => process.exit(1)
process.on('SIGINT', die)
process.on('SIGTERM', die)

// 1) 字节流。每一段都在测一类序列，比对失败时能按行号对回段落。
//    宽字符只用不致歧义的 CJK（U+2588、U+00B7 这类 ambiguous 宽度的不用）。
function buildStream() {
  const parts = []
  // 第 1 屏：标题、颜色、宽字符混排。
  parts.push('\x1b[2J\x1b[H')
  parts.push('\x1b[38;5;196m M0 终端比对 \x1b[0m\r\n')
  parts.push('\x1b[38;5;46m行2 ASCII abcdefghij\x1b[0m\r\n')
  parts.push('普通行，宽字符：，。！？xyz\r\n')
  parts.push('\x1b[48;5;21;38;5;226m蓝底黄字\x1b[0m混合行\r\n')
  // 光标定位覆盖旧内容。
  parts.push('\x1b[7;10H已覆盖')
  // 第 2 屏：全屏重绘，每行不同的 256 色前景。
  parts.push('\x1b[2J\x1b[H')
  for (let r = 0; r < 10; r++) parts.push(`\x1b[38;5;${40 + r}m第${r}行--内容\x1b[0m\r\n`)
  // 滚动：不清屏，连写 40 行（屏高 24，顶部丢 16 行）。
  parts.push('\x1b[38;5;201m滚动开始\x1b[0m\r\n')
  for (let r = 0; r < 40; r++) parts.push(`滚动行 ${r}\r\n`)
  // 终屏：清屏，色块（宽字符）、宽标点、整 80 列行 + 折行。
  parts.push('\x1b[2J\x1b[H')
  for (let r = 0; r < 4; r++) parts.push('\x1b[38;5;' + (16 + r * 20) + 'm' + '满'.repeat(10) + '\x1b[0m\r\n')
  parts.push('，。！？「」『』宽标点占两格\r\n')
  parts.push('L'.repeat(80))
  parts.push('X')
  parts.push('\r\n最后一行带\x1b[38;5;208m颜色\x1b[0m')
  // 备用屏幕缓冲：vim/htop 这类全屏程序的标志行为。进去画一屏，退出来主屏要原样恢复。
  parts.push('\x1b[?1049h\x1b[2J\x1b[H')
  parts.push('\x1b[38;5;118m备用屏幕\x1b[0m退出即恢复主屏\r\n')
  parts.push('\x1b[?1049l')
  return Buffer.from(parts.join(''), 'utf8')
}
const stream = buildStream()
writeFileSync(streamFile, stream)
log(`字节流 ${stream.length} 字节`)

// 2) Rust 这边：vt100 吃同一条流。
const vt = spawnSync('./target/debug/examples/vt100_screen', ['--rows', String(ROWS), '--cols', String(COLS), streamFile], { encoding: 'utf8' })
if (vt.status !== 0) throw new Error(`vt100_screen 失败：${vt.stderr}`)
const rust = JSON.parse(vt.stdout)

// 3) xterm.js 这边：临时 http 服务喂页面，无头 Edge 打开。
server = createServer((req, res) => {
  const root = 'ui/node_modules/@xterm/xterm'
  if (req.url === '/xterm.js') {
    res.setHeader('content-type', 'text/javascript')
    res.end(readFileSync(join(root, 'lib', 'xterm.js')))
  } else if (req.url === '/xterm.css') {
    res.setHeader('content-type', 'text/css')
    res.end(readFileSync(join(root, 'css', 'xterm.css')))
  } else {
    res.setHeader('content-type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/xterm.css"></head><body><div id="t"></div><script src="/xterm.js"></script><script>
const term = new Terminal({ rows: ${ROWS}, cols: ${COLS} })
term.open(document.getElementById('t'))
window.__ready = true
window.run = (base64) => new Promise((resolve) => {
  const bin = atob(base64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  term.write(bytes, () => {
    setTimeout(() => {
      const rows = []
      const attrs = {}
      const buf = term.buffer.active
      const top = buf.length - ${ROWS}
      for (let r = 0; r < ${ROWS}; r++) {
        const line = buf.getLine(top + r)
        rows.push(line ? line.translateToString(true) : '')
        for (let c = 0; c < ${COLS}; c++) {
          const cell = line.getCell(c)
          // 宽字符的 lead 格宽度是 2，颜色记在它身上；占位格宽度是 0，跳过。
          if (!cell || cell.getWidth() === 0) continue
          const fg = colorName(cell.isFgDefault(), cell.isFgPalette(), cell.isFgRGB(), cell.getFgColor())
          const bg = colorName(cell.isBgDefault(), cell.isBgPalette(), cell.isBgRGB(), cell.getBgColor())
          if (fg === 'default' && bg === 'default') continue
          attrs[r + ',' + c] = [fg, bg]
        }
      }
      resolve(JSON.stringify({ rows, attrs }))
    }, 100)
  })
})
function colorName(isDefault, isPalette, isRGB, value) {
  if (isDefault) return 'default'
  if (isPalette) return 'idx:' + value
  if (isRGB) return 'rgb:' + ((value >> 16) & 255) + ',' + ((value >> 8) & 255) + ',' + (value & 255)
  return 'other:' + value
}
</script></body></html>`)
  }
})
await new Promise((r) => server.listen(HTTP_PORT, '127.0.0.1', r))
const url = `http://127.0.0.1:${HTTP_PORT}/`
edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${join(work, 'edge-profile')}`, '--window-size=1100,800', '--no-sandbox', url], { stdio: 'ignore' })

let targets
for (let i = 0; i < 30; i++) {
  await WAIT(1000)
  try {
    targets = await fetch(`http://localhost:${CDP_PORT}/json`).then((r) => r.json())
    if (targets.some((t) => t.type === 'page' && t.url.includes(String(HTTP_PORT)))) break
  } catch {}
}
const page = targets.find((t) => t.type === 'page' && t.url.includes(String(HTTP_PORT)))
if (!page) throw new Error('页面没起来')
const cdp = new WebSocket(page.webSocketDebuggerUrl, { maxPayload: 64 * 1024 * 1024 })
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
for (let i = 0; i < 30; i++) {
  const r = await send('Runtime.evaluate', { expression: 'window.__ready === true', returnByValue: true })
  if (r.result?.result?.value) break
  if (i === 29) throw new Error('xterm.js 没起来')
  await WAIT(500)
}
log('xterm.js 就绪')

const base64 = stream.toString('base64')
const r = await send('Runtime.evaluate', { expression: `window.run('${base64}')`, returnByValue: true, awaitPromise: true })
if (r.result?.exceptionDetails) throw new Error(`页面里出错：${JSON.stringify(r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails)}`)
const js = JSON.parse(r.result.result.value)

// 4) 比对：逐行文本 + 颜色网格。
let rowMismatches = 0
for (let i = 0; i < ROWS; i++) {
  if (rust.rows[i] !== js.rows[i]) {
    rowMismatches++
    if (rowMismatches <= 5) {
      console.error(`第 ${i} 行不一致：`)
      console.error(`  vt100 : ${JSON.stringify(rust.rows[i])}`)
      console.error(`  xterm : ${JSON.stringify(js.rows[i])}`)
    }
  }
}
const attrKeys = new Set([...Object.keys(rust.attrs), ...Object.keys(js.attrs)])
const attrMismatches = []
for (const key of attrKeys) {
  const a = rust.attrs[key]
  const b = js.attrs[key]
  if (JSON.stringify(a) !== JSON.stringify(b)) attrMismatches.push({ key, vt100: a ?? 'default', xterm: b ?? 'default' })
}

const verdict = { rowMismatches, attrMismatches: attrMismatches.length, match: rowMismatches === 0 && attrMismatches.length === 0 }
if (attrMismatches.length > 0) {
  console.error('颜色不一致（前 10 处）：')
  for (const m of attrMismatches.slice(0, 10)) console.error(`  ${m.key}: vt100=${JSON.stringify(m.vt100)} xterm=${JSON.stringify(m.xterm)}`)
}
console.log(JSON.stringify(verdict, null, 2))
process.exit(verdict.match ? 0 : 1)
