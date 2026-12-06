import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import type { Response } from './generated/Response'
import type { PageInfo } from './generated/PageInfo'
import { CoreConnection, readToken, type Status } from './protocol/connection'
import { choosePage, pageNumberOf } from './protocol/pages'
import './App.css'

// SSH 的伪终端现在是固定 80×24：界面跟着窗口改大小、再同步给核心是 M3 的事。
const COLS = 80
const ROWS = 24

const STATUS_TEXT: Record<Status, string> = {
  connecting: '正在连接核心…',
  connected: '已连接',
  disconnected: '和核心的连接断了。重新启动 debug-port，再刷新这一页。',
}

export default function App() {
  const host = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<Status>('connecting')
  const [showing, setShowing] = useState('')
  // 地址的 `#` 片段里就是令牌，第一帧渲染前就知道了。
  const [problem, setProblem] = useState<string | null>(() => {
    const token = readToken(window.location.hash)
    return token === null ? '地址里没有令牌。请从 debug-port 打印的那个地址进来。' : null
  })

  useEffect(() => {
    const token = readToken(window.location.hash)
    if (token === null) {
      return
    }

    const terminal = new Terminal({
      cols: COLS,
      rows: ROWS,
      fontFamily: 'Consolas, "Cascadia Mono", "Courier New", monospace',
      fontSize: 15,
      scrollback: 5000,
    })
    terminal.open(host.current!)

    const connection = new CoreConnection({ host: window.location.host, token })
    const encoder = new TextEncoder()
    connection.onStatus = setStatus
    // 核心来的字符直接交给终端：颜色、光标定位这些控制序列由它解释。
    connection.onOutput = (text) => terminal.write(text)
    // 键入的字符编成 UTF-8 发给页面，等同敲在板子的键盘上。
    terminal.onData((data) => connection.send(encoder.encode(data)))

    const start = async () => {
      const answer: Response = await connection.call('pages', {})
      if (!answer.ok) {
        setProblem(`核心没有给出页面列表：${answer.error ?? '没说原因'}`)
        return
      }
      const pages = ((answer.result as { pages?: PageInfo[] } | null)?.pages ?? []) as PageInfo[]
      const page = choosePage(pages)
      if (page === undefined) {
        setProblem('没有页面。启动 debug-port 时用 --ssh 或 --serial 开一个。')
        return
      }
      const number = pageNumberOf(page.id)
      if (number === null) {
        setProblem(`页面的 id 看不懂：${page.id}`)
        return
      }
      connection.watchPage(number)
      setShowing(page.target)
      terminal.focus()
    }
    start().catch((error: unknown) => setProblem(`连不上核心：${String(error)}`))

    return () => {
      connection.close()
      terminal.dispose()
    }
  }, [])

  return (
    <main className="app">
      <header className="bar">
        <strong>debug-port</strong>
        {showing !== '' && <span className="target">{showing}</span>}
        <span className={`status status-${status}`}>{STATUS_TEXT[status]}</span>
      </header>
      {problem === null ? (
        <div ref={host} className="terminal" />
      ) : (
        <p className="problem">{problem}</p>
      )}
    </main>
  )
}
