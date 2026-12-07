// 外壳骨架（票 18）：标签栏、页面区（按页面种类挂组件的插槽）、状态栏。
// 状态栏有核心连接的三态文案（照搬 M0 语义）、临时提示槽（机制在 shell/notice，
// 触发源由 19/20 接）和「退出」入口（调 exit，核心收尾退出）。
// 标签的交互语义（加号菜单、关闭确认、拖动、恢复）是票 19 的，这里是骨架。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Response } from './generated/Response'
import type { PageInfo } from './generated/PageInfo'
import { CoreConnection, readToken, type Status } from './protocol/connection'
import { NoticeSlot } from './shell/notice'
import { pageKindOf, resolveSelection } from './shell/pageArea'
import { TerminalPage } from './shell/TerminalPage'
import { SendReceivePage } from './shell/sendReceive/SendReceivePage'
import './App.css'

const STATUS_TEXT: Record<Status, string> = {
  connecting: '正在连接核心…',
  connected: '已连接',
  disconnected: '和核心的连接断了。重新启动 debug-port，再刷新这一页。',
}

export default function App() {
  // 地址的 `#` 片段里就是令牌，第一帧渲染前就知道了。
  const token = readToken(window.location.hash)

  const [status, setStatus] = useState<Status>('connecting')
  const [pages, setPages] = useState<PageInfo[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const notices = useMemo(() => {
    const slot = new NoticeSlot()
    slot.onChange = setNotice
    return slot
  }, [])
  // 页面（收发页、终端页）往状态栏送的临时提示都走这一个槽：新提示顶掉旧的。
  const notify = useCallback((text: string) => notices.show(text), [notices])
  const connectionRef = useRef<CoreConnection | null>(null)

  // 外壳自己的连接：调方法用（页面列表、退出）。每个终端页有它自己的连接
  // （TerminalPage 里），M0 的键入路径就是这么跑通的，不动。
  useEffect(() => {
    if (token === null) {
      return
    }
    const connection = new CoreConnection({ host: window.location.host, token })
    connectionRef.current = connection
    connection.onStatus = setStatus
    const start = async () => {
      const answer: Response = await connection.call('pages', {})
      if (!answer.ok) {
        setProblem(`核心没有给出页面列表：${answer.error ?? '没说原因'}`)
        return
      }
      const list = ((answer.result as { pages?: PageInfo[] } | null)?.pages ?? []) as PageInfo[]
      setPages(list)
    }
    start().catch((error: unknown) => setProblem(`连不上核心：${String(error)}`))
    // 页面状态核心里一直在变（连接三态、计数、客户端列表），接口还没有页面
    // 列表事件（票 19 的重排一起落），外壳按旧版信号驱动的观感定时取：500 毫秒。
    const poll = setInterval(() => {
      start().catch(() => {})
    }, 500)

    return () => {
      clearInterval(poll)
      connectionRef.current = null
      connection.close()
    }
  }, [token])

  // 选中的页面：`selected` 是用户的偏好（点哪个标签），`current` 是现在真正
  // 选中的页面——偏好没了（页面被关）落回第一个，一个页面都没有就是 null。
  // 每次渲染现算，不同步进状态：标签高亮、页面槽、终端焦点都看 `current`。
  const current = resolveSelection(pages, selected)

  if (token === null) {
    return <p className="problem">地址里没有令牌。请从 debug-port 打印的那个地址进来。</p>
  }

  const exit = () => {
    // 「退出」只有一条行为：调 exit，核心收尾退出（连接断开、记录文件写完整）。
    // 回答到手（或者连接先断）就把自己的套接字关掉——核心收尾不替外壳关连接，
    // 外壳如实落到已断开态靠的是这条。挂着的提示已经没有意义，顺手清掉。
    notices.clear()
    const connection = connectionRef.current
    if (connection === null) {
      return
    }
    connection
      .call('exit', {})
      .then(() => connection.close())
      .catch(() => connection.close())
  }

  const renderPage = (page: PageInfo, active: boolean) => {
    switch (pageKindOf(page.plugin)) {
      case 'terminal':
        return (
          <TerminalPage
            page={page}
            token={token}
            active={active}
            notify={(text, durationMs) => notices.show(text, durationMs)}
          />
        )
      case 'send_receive':
        return <SendReceivePage page={page} token={token} active={active} notify={notify} />
      case 'unknown':
        return <p className="problem">页面种类「{page.plugin}」没有界面。</p>
    }
  }

  return (
    <main className="shell">
      <header className="tabbar">
        {pages.map((page) => (
          <button
            key={page.id}
            className={`tab${page.id === current ? ' tab-current' : ''}`}
            onClick={() => setSelected(page.id)}
          >
            {page.title}
          </button>
        ))}
        {/* 加号是占位：新建页面的种类菜单是票 19 的语义。 */}
        <button className="tab-add" disabled title="新建页面（还没接上）" aria-label="新建页面">
          +
        </button>
      </header>
      <section className="page-area">
        {current === null ? (
          problem !== null ? (
            <p className="problem">{problem}</p>
          ) : (
            <p className="problem">没有页面。启动 debug-port 时用 --ssh 或 --serial 开一个。</p>
          )
        ) : (
          // 页面都挂着（没选中的隐藏）：终端页看过的画面不因切标签而丢。
          pages.map((page) => (
            <div key={page.id} className="page-slot" hidden={page.id !== current}>
              {renderPage(page, page.id === current)}
            </div>
          ))
        )}
      </section>
      <footer className="statusbar">
        <span className={`status status-${status}`}>{STATUS_TEXT[status]}</span>
        {notice !== null && <span className="notice">{notice}</span>}
        <button className="exit" onClick={exit}>
          退出
        </button>
      </footer>
    </main>
  )
}
