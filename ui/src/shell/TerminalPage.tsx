// 终端页占位组件（票 18）：M0 原型的 xterm 键入路径原样搬进来——watchPage、
// 流帧、onData 一行没改，只是从「整个应用就是一个终端」变成「页面区里的一个
// 页面组件」。连接表单、快捷键、行列同步是票 21 的。
import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import type { PageInfo } from '../generated/PageInfo'
import { CoreConnection } from '../protocol/connection'
import { pageNumberOf } from '../protocol/pages'

// SSH 的伪终端现在是固定 80×24：行列随窗口变化并同步给核心是票 21 的事。
const COLS = 80
const ROWS = 24

interface Props {
  page: PageInfo
  /** 地址 `#` 片段里的令牌，App 那里已经验过不是 null。 */
  token: string
  /** 这个页面是不是当前选中的：选中时才挂连接、才抢焦点。 */
  active: boolean
}

export function TerminalPage({ page, token, active }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  const [everActive, setEverActive] = useState(active)
  // 「看过」闩上就不放：切走再切回来，终端的画面和连接都还在。
  // 渲染期按条件调一次 setState 是 React 文档认可的「跟着 props 调状态」写法。
  if (active && !everActive) {
    setEverActive(true)
  }

  useEffect(() => {
    if (!everActive) {
      return
    }
    const number = pageNumberOf(page.id)
    if (number === null) {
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
    terminalRef.current = terminal

    const connection = new CoreConnection({ host: window.location.host, token })
    const encoder = new TextEncoder()
    // 核心来的字符直接交给终端：颜色、光标定位这些控制序列由它解释。
    connection.onOutput = (text) => terminal.write(text)
    // 键入的字符编成 UTF-8 发给页面，等同敲在板子的键盘上。
    terminal.onData((data) => connection.send(encoder.encode(data)))
    connection.watchPage(number)

    return () => {
      terminalRef.current = null
      connection.close()
      terminal.dispose()
    }
  }, [everActive, page.id, token])

  // 选中了就抢焦点：键入路径从这里开始。
  useEffect(() => {
    if (active) {
      terminalRef.current?.focus()
      // 从隐藏的槽里回来：容器 hidden 期间 xterm 不画，回来也不会把缓冲里
      // 的画面整个重排出来，按原行列再喊一次 resize 让它重画（票 19：
      // 切标签是常态了，画面不许因为切走再切回而丢）。
      terminalRef.current?.resize(COLS, ROWS)
    }
  }, [active, everActive])

  return <div ref={host} className="terminal" />
}
