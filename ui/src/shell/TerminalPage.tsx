// 终端页的完整界面（票 21）：左侧连接表单（串口/SSH 双模式）、右侧 xterm 终端
// 与「保存」面板（2026-12-19 用户口径：记录勾选框换下载图标——保存当前数据、
// 实时保存可按大小拆分）。M0 保住的键入路径原样在（watchPage、流帧、onData），这一版
// 补上：连接语义走 connect（票 11 全语义，回答就是页面信息）、SSH 凭据记忆
// （设置 terminal 键，密码不落盘，连接成功后核心写回）、逐键与快捷键
// （Tab/Shift+Tab 由 xterm 送进板子不被焦点导航吃掉；Ctrl+Shift+C 复制、
// Ctrl+V 粘贴换行统一转回车）、右键菜单（复制/粘贴/清屏）、行列随窗口变化
// 同步 set_term_size、重连同目标不清屏（核心只广播清屏帧，界面照帧清）、
// 空态提示。右键菜单的清屏走 clear_screen，人和 AI 看到同一份。
import { useCallback, useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import type { PageInfo } from '../generated/PageInfo'
import type { ListDirResult } from '../generated/ListDirResult'
import type { Response } from '../generated/Response'
import type { SerialPortInfo } from '../generated/SerialPortInfo'
import type { CoreConnection } from '../protocol/connection'
import { FileDialog } from './FileDialog'
import { pageOfKey } from './pagePos'
import { useEchoHighlight } from './echoHighlight'
import { IntentStatus, type IntentEntry } from './intentStatus'
import { useOutsideDismiss } from './useOutsideDismiss'
import { SPLIT_OPTIONS, dumpLines, terminalLogName } from './termSave'
import { usePageShell } from './usePageShell'
import { mountInPanel, type PanelSlots } from './panelSlots'
import { tabSummaryText } from './tabSummary'
import { seedFromTarget, seedSerialParams, type ConnTargetSeed } from './connTarget'
import { DeviceSelect, SerialParamRows } from './connFields'
import {
  deviceOptions,
  DEFAULT_BAUD,
  DEFAULT_DATA_BITS,
  DEFAULT_FLOW_CONTROL,
  DEFAULT_PARITY,
  DEFAULT_STOP_BITS,
} from './serialOptions'
import type { SerialConnectForm } from './sendReceive/logic'
import { serialConnectParams } from './sendReceive/logic'
import { parseSshPort, unifyNewlines } from './terminalForm'
import { usabilityOf } from './usability'
import { gridFromContentBox, xtermCellHeight } from './termGrid'
import { terminalTheme } from './terminalTheme'
import type { NoticeTone } from './notice'

// 与 xterm 实例一致的字号与行高（票 ui-polish/04）：行列换算、格子探针都用它。
// 等宽栈的单一来源在 App.css 主题块的 --font-mono 变量里（ui-polish2/01）：
// 构造与探针现读同一份，CSS 的 .terminal、收发页文本域、文件对话框路径引的是
// 同一个变量，四处不再漂移。字号取票面 13–14px 的上档（从 15 收一档），行高 1.3。
const FONT_SIZE = 14
const LINE_HEIGHT = 1.3
/** 读主题的 --font-mono：App.css 已随模块加载，取不到就落回通用等宽兜底。 */
const fontMono = (): string =>
  getComputedStyle(document.documentElement).getPropertyValue('--font-mono').trim() ||
  'monospace'
// 拖动窗口停下 150 毫秒后才重算行列（旧版 RESIZE_DELAY_MS）。
const RESIZE_DELAY_MS = 150
// 页面状态还没有事件广播（票 19）：已打开的页面按秒轮询 pages，
// 远端断开、串口拔出这些「核心自己知道」的变化才能到界面上。
const POLL_MS = 1000

/** 连接三态的药丸文案（旧版 ● 已关闭 / ● 连接中… / ● 已打开；圆点改由 CSS
 *  画成主题色色点，见 .term-state::before——票 ui-polish/04）。 */
const STATE_TEXT: Record<string, string> = {
  closed: '已关闭',
  connecting: '连接中…',
  open: '已打开',
}

interface Props {
  page: PageInfo
  /** 地址 `#` 片段里的令牌，App 那里已经验过不是 null。 */
  token: string
  /** 这个页面是不是当前选中的：选中时才挂连接、才抢焦点。 */
  active: boolean
  /** 状态栏的临时提示（旧版 status_message 信号，槽在外壳）。 */
  notify: (text: string, durationMs?: number, tone?: NoticeTone) => void
  /** 面板内容槽（票 config-popup/02 立的承载）：undefined = 没给槽位（renderToString
   *  的单测环境，连接段落内直渲染）；null = 没有宿主，不渲染；对象 = 连接段
   *  portal 进槽。三态折算收口在 panelSlots 的 mountInPanel（评审修复，两页面
   *  共用一份）。票 panel-create-draft/02 起宿主是本页页签「⋯」的弹层：外壳
   *  只给弹层开着的那一页传槽，其余页面恒传 null。 */
  panelSlots?: PanelSlots | null
}

/** 量一个字符格子的尺寸：同字体的探针，量完就摘。高度按 xterm 6 的取整链
 *  折算（xtermCellHeight）：行高进了 Terminal 的 lineHeight 之后行距归它算，
 *  探针必须折出同一个数，行列换算才和它画的屏幕一致。 */
function measureCell(): { width: number; height: number } {
  const probe = document.createElement('span')
  probe.style.position = 'absolute'
  probe.style.visibility = 'hidden'
  probe.style.whiteSpace = 'pre'
  probe.style.font = `${FONT_SIZE}px ${fontMono()}`
  // font 简写会把 line-height 归位 normal，显式写一遍，和 xterm 的量法对齐。
  probe.style.lineHeight = 'normal'
  probe.textContent = 'W'
  document.body.appendChild(probe)
  const width = probe.getBoundingClientRect().width
  probe.textContent = 'W\nW'
  const natural = probe.getBoundingClientRect().height / 2
  probe.remove()
  return {
    width,
    height: xtermCellHeight(natural, LINE_HEIGHT, window.devicePixelRatio || 1),
  }
}

/** 容器内容盒换算行列：衬垫（.terminal 的 10px 呼吸感）不算格子。量不到内容
 *  尺寸（宽或高 ≤10px：隐藏槽位量出来是 0、窗口拖得太小）返回 null——
 *  「不可量则不动」，调用方保持当前行列：不 resize、不发 set_term_size
 *  （评审修复恢复的旧守卫口径，issue term-hidden-resize/01）。 */
function gridForHost(host: HTMLElement, cell: { width: number; height: number }) {
  const style = getComputedStyle(host)
  const padX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
  const padY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
  return gridFromContentBox(host.clientWidth, host.clientHeight, padX, padY, cell.width, cell.height)
}

export function TerminalPage({ page, token, active, notify, panelSlots }: Props) {
  const host = useRef<HTMLDivElement>(null)
  const terminalRef = useRef<Terminal | null>(null)
  // 连接句柄：骨架（usePageShell）与页面共用一份，页体里的调用都读它。
  const connectionRef = useRef<CoreConnection | null>(null)
  const encoderRef = useRef(new TextEncoder())
  // 通知的入口跟着最新的 props 走（效果里只抓 ref，不重挂连接）。
  const notifyRef = useRef(notify)
  useEffect(() => {
    notifyRef.current = notify
  })

  const [everActive, setEverActive] = useState(active)
  // 「看过」闩上就不放：切走再切回来，终端的画面和连接都还在。
  // 渲染期按条件调一次 setState 是 React 文档认可的「跟着 props 调状态」写法。
  if (active && !everActive) {
    setEverActive(true)
  }
  // active 的镜像，给只挂一次的连接效果读：隐藏的槽位量出来是 0 尺寸，
  // ResizeObserver 不能在切走后把行列缩到下限（远端 pty 会真的按 4 列折行，
  // 提示符碎成竖条，切回来也还原不了——issue 01）。
  const activeRef = useRef(active)
  useEffect(() => {
    activeRef.current = active
  }, [active])

  // 本页页签「⋯」的弹层开着（票 panel-create-draft/02）：弹层里的「连接」
  // 走本页自己的连接——没看过一眼的页面也得有外壳（见下面 usePageShell 的
  // enabled）。
  const popupOpen = panelSlots !== null && panelSlots !== undefined
  // 表单从核心报的目标播种（票 02）：弹层管的是这一页的连接，表单至少得显示
  // 核心连的那个目标（PageInfo.target）。挂载时播一次（mountSeed），之后在
  // 核心报的目标「变了」的沿上跟随（下面的效果）；折算收口在 shell/connTarget。
  // 与 SendReceivePage 的同名段同形：一处改动两处同改。
  const [mountSeed] = useState(() => seedFromTarget(page.conn_type, page.target))
  // SSH 的主机/端口/用户是不是这页自己的目标：是的话全局记忆（最后一次连
  // 成的那份，ready 里读回）不许盖它。
  const [sshSeeded, setSshSeeded] = useState(mountSeed?.host !== undefined)

  // 身份只认稳定 key（票 reorder-stable-identity/02）：App 的槽位 React key
  // 已按 key，换位时这个组件不重挂，key 终生不变；位置引用（gui:N 与流帧
  // 页号）在这里现查现用，跟着最新清单走，任何地方不存位置号。接线骨架
  // （连接生命周期、watchPage、pages_changed→follow、ai_input 认领）收拢在
  // usePageShell（票 arch-deepening/02），换位重指的公共部分收拢在
  // usePageFollow（评审修复）：按 key 认领、同一条连接重指 watchPage；
  // 终端页自己的补发是按终端当下的行列再喊一次 set_term_size。其余带页
  // 参数的调用（清屏、连接、记录、选路径）都走渲染闭包里的最新 page.id
  // ——点用现查，不归这条管。
  // AI 回显高亮（票 03 的空闲编排，票 arch-deepening/02 抽 hook）：输出先过
  // 匹配，命中的整段包色再交给终端；流停 150ms 由 hook 的空闲定时器冲半截。
  const echo = useEchoHighlight({ onFlush: (text) => terminalRef.current?.write(text) })
  // 意图状态行（票 ai-operation-modes/02）：ai_input 带意图才动，聚合逻辑在
  // IntentStatus（纯逻辑可 vitest）；这里存快照供渲染，点开看近期带意图的命令。
  const intent = useRef(new IntentStatus())
  const [intentView, setIntentView] = useState<{
    active: string | null
    entries: readonly IntentEntry[]
  }>({ active: null, entries: [] })
  const [intentOpen, setIntentOpen] = useState(false)
  const { follow, pageId } = usePageShell({
    page,
    token,
    connectionRef,
    // 「看过闩」之外，本页的弹层开着也算（票 panel-create-draft/02）：没被选中
    // 过的页面原本不建连接，弹层里的「连接」会静默落空。
    enabled: everActive || popupOpen,
    // 核心来的字符先过回显匹配（票 03）：命中的整段包好颜色码再交给终端，
    // 失配静默降级原样，绝不阻断显示。颜色码只进 xterm 显示——统计在这里
    // 之前（connection.stats 吃的是原始帧）、记录在核心（scrub），都不经过它。
    onOutput: (text) => {
      const terminal = terminalRef.current
      if (terminal !== null) {
        terminal.write(echo.feed(text))
      }
    },
    // 清屏帧：核心那半边的屏幕被清了（clear_screen 或换目标重开），界面这
    // 半边跟着清——人和 AI 看到同一份；重连同目标没有清屏帧，画面保留。
    // 待匹配一并丢掉：屏幕都清了，旧回显不再有着色的意义。
    onClear: () => {
      echo.reset()
      terminalRef.current?.clear()
    },
    // ai_input 事件（票 03）：核心广播的 AI 输入原文记为「待匹配的 AI 输入」，
    // 随后的回显字节里 best-effort 找出来整段染青。事件已由骨架按帧页号认领
    // （别的页的不认，页号跟着换位重指翻新）；事件走在写入的回答之前（票 02
    // 的广播路），所以待匹配记下之后才轮到回显字节。
    onPageEvent: (event) => {
      if (event.event !== 'ai_input') {
        return
      }
      echo.setPending(event.text)
      // 意图跟着同一拍走（票 ai-operation-modes/02）：带意图才动状态行，
      // 缺的保持上一条；回显着色与意图互不干扰，事件只消费一次。
      intent.current.follow(event)
      setIntentView({ active: intent.current.active, entries: intent.current.entries })
    },
    refollow: (connection, mine) => {
      const terminal = terminalRef.current
      if (terminal !== null) {
        void connection.call('set_term_size', {
          page: mine.id,
          cols: terminal.cols,
          rows: terminal.rows,
        })
      }
    },
    ready: (connection) => {
      // 行列起步就是页面的真实大小（量不到的兜底 80×24），报给核心；
      // SSH 时核心会把它同步给远端伪终端。
      // 行列起步就是页面的真实大小；量不到内容尺寸（≤10px）就「不可量则不动」：
      // xterm 落在兜底 80×24、核心先不报，等量得到的那一拍（ResizeObserver）再
      // 报真值。行列从内容盒起算（衬垫不算格子，黑屏四边留的呼吸感是真的——
      // 票 ui-polish/04）。
      const cell = measureCell()
      const measured = host.current !== null ? gridForHost(host.current, cell) : null
      const startGrid = measured ?? { cols: 80, rows: 24 }
      const terminal = new Terminal({
        cols: startGrid.cols,
        rows: startGrid.rows,
        fontFamily: fontMono(),
        fontSize: FONT_SIZE,
        // 行高与探针（xtermCellHeight）走同一条 xterm 6 取整链，行列换算才和它
        // 画的屏幕一致；光标闪烁（票面的「轮廓或闪烁」取闪烁）；主题色从变量
        // 现折（terminalTheme）；滚动条细一档（10px，粗细挂在 overviewRuler
        // .width 上——xterm 6 的自绘滚动条从它取粗细）。（票 ui-polish/04）
        lineHeight: LINE_HEIGHT,
        cursorBlink: true,
        theme: terminalTheme(),
        overviewRuler: { width: 10 },
        scrollback: 5000,
      })
      if (host.current === null) {
        return
      }
      terminal.open(host.current)
      terminalRef.current = terminal
      // 量得到才报起步行列（不可量则不动：≤10px 的 80×24 是 xterm 的显示兜底，
      // 不是报给核心的行列——评审修复）；SSH 时核心会把它同步给远端伪终端。
      if (measured !== null) {
        void connection.call('set_term_size', { page: pageId(), ...startGrid })
      }

      // 中途切主题（系统深浅色翻转、核心的 theme 偏好变了都落在 data-theme 上）
      // 时把 xterm 的主题重灌一遍：色值是构造时现读的，不跟着翻就留在旧档。
      const themeWatcher = new MutationObserver(() => {
        terminal.options.theme = terminalTheme()
      })
      themeWatcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

      // 键入的字符编成 UTF-8 发给页面，等同敲在调试机的键盘上（M0 的路径，
      // 一字未改）。每键即发：xterm 对每个按键当场给 onData（Tab、方向键、
      // F1–F4、Ctrl 加字母的对应字节也是它编的），这里只管发出去。
      terminal.onData((data) => connection.send(encoderRef.current.encode(data)))
      // 快捷键里属于剪贴板的两条拦在 xterm 之前：Ctrl+Shift+C 复制选中内容
      // （Ctrl+C 仍是中断信号 \x03）、Ctrl+V 粘贴且换行统一转回车。
      terminal.attachCustomKeyEventHandler((event) => {
        if (event.type !== 'keydown') {
          return true
        }
        const key = event.key.toLowerCase()
        if (event.ctrlKey && event.shiftKey && key === 'c') {
          event.preventDefault()
          copySelection()
          return false
        }
        if (event.ctrlKey && key === 'v') {
          event.preventDefault()
          void pasteFromClipboard()
          return false
        }
        return true
      })

      // SSH 记忆读回来（主机/端口/用户；密码从不落盘）与本机串口枚举。
      // 记忆只补没连过 SSH 的页面（票 02）：这页自己连过的，表单显示的是
      // 它的目标（挂载时从 page.target 播过种），不被「最后一次连成的」盖掉。
      void (async () => {
        const answer = await connection.call('get_settings', {})
        if (answer.ok && !sshSeeded) {
          const settings = (answer.result as { settings?: { terminal?: { ssh_host?: string; ssh_port?: number; ssh_user?: string } } })
            ?.settings
          if (settings?.terminal !== undefined) {
            setSshHost(settings.terminal.ssh_host ?? '127.0.0.1')
            setSshPort(String(settings.terminal.ssh_port ?? 22))
            setSshUser(settings.terminal.ssh_user ?? 'root')
          }
        }
      })()
      void refreshPorts()

      // 页面状态按秒轮询（还没有事件广播，票 19）：远端断开、串口拔出、
      // MCP 那头动的连接，都要在界面看到。认领按 key（票 reorder-stable-identity/02）
      // ——换位在这里兜一遍：pages_changed 那条路万一错过，最迟一秒跟上。
      const poll = setInterval(() => {
        void (async () => {
          const answer = await connection.call('pages', {})
          if (!answer.ok) {
            return
          }
          const list = ((answer.result as { pages?: PageInfo[] } | null)?.pages ?? []) as PageInfo[]
          const mine = pageOfKey(list, page.key)
          if (mine !== null) {
            setAndNoteInfo(mine)
          }
          follow(list)
        })()
      }, POLL_MS)

      // 窗口大小变化：停下 150 毫秒重算行列，xterm 和核心各一份（SSH 时核心
      // 再同步远端 pty）。行列没变就不动。
      let resizeTimer: ReturnType<typeof setTimeout> | null = null
      const observer = new ResizeObserver(() => {
        if (resizeTimer !== null) {
          clearTimeout(resizeTimer)
        }
        resizeTimer = setTimeout(() => {
          resizeTimer = null
          if (host.current === null) {
            return
          }
          // 切走的页面（hidden 槽位量出来是 0 尺寸）不重算行列：xterm 和核心
          // 的行列保持切走前的值，远端 pty 不会被缩成 4 列把输出折成碎条；
          // 切回来时槽位恢复尺寸，这里的守卫放行，照常落到新行列（issue 01）。
          if (!activeRef.current || host.current.clientWidth <= 10 || host.current.clientHeight <= 10) {
            return
          }
          const next = gridForHost(host.current, cell)
          // 量不到内容尺寸（≤10px）不动：行列保持切走前的值、不上报——xterm 和
          // 远端 pty 都不被缩（「不可量则不动」，issue 01 的旧守卫口径）；量得出
          // 且行列有变才落到新行列。
          if (next !== null && (next.cols !== terminal.cols || next.rows !== terminal.rows)) {
            terminal.resize(next.cols, next.rows)
            void connection.call('set_term_size', { page: pageId(), ...next })
          }
        }, RESIZE_DELAY_MS)
      })
      observer.observe(host.current)

      return () => {
        if (resizeTimer !== null) {
          clearTimeout(resizeTimer)
        }
        themeWatcher.disconnect()
        observer.disconnect()
        clearInterval(poll)
        terminalRef.current = null
        terminal.dispose()
      }
    },
  })

  // 页面信息自己留一份：connect 的回答、按秒轮询的 pages 都更新它。
  // props.page 只管初值（App 的页面列表还没有事件，见 poll）。
  const [info, setInfo] = useState(page)
  const infoRef = useRef(page)
  const setAndNoteInfo = (next: PageInfo, forceReason = false) => {
    const previous = infoRef.current
    infoRef.current = next
    setInfo(next)
    // 回到已关闭还带着原因（认证失败、远端断开、串口拔出）：照旧版的弹窗
    // 文案形状落到状态栏提示上，页面信息里也如实亮出来。只在原因「新」的
    // 那一刻提示——按秒轮询拿到的同一份原因不重复报；connect 的回答走
    // forceReason（人再试一次同样的错，也该再听到一次）。
    const freshClose =
      next.state === 'closed' &&
      next.reason !== null &&
      next.reason !== undefined &&
      (forceReason ||
        previous.state !== 'closed' ||
        previous.reason !== next.reason)
    if (freshClose) {
      const title = next.conn_type === 'ssh' ? 'SSH 错误' : '串口错误'
      notifyRef.current(`${title}：${next.reason}`, undefined, 'danger')
    }
  }

  // 表单状态：模式与两个子面板。初值从页面信息来（启动页带着连过的目标）。
  const [mode, setMode] = useState<'serial' | 'ssh'>(page.conn_type === 'ssh' ? 'ssh' : 'serial')
  const [ports, setPorts] = useState<SerialPortInfo[]>([])
  const [device, setDevice] = useState(mountSeed?.device ?? '')
  // 串口五参数收成一个表单对象（票 panel-create-draft/01：与收发页/新建草稿
  // 共用 SerialParamRows 的形状，serialConnectParams 的形参也是它）。五样随
  // connect 生效（票 panel-create-draft/05：旧版 open_port 就用表单五样，
  // 此前只发设备是回归）——挂载时从核心读回播种（票 panel-create-draft/06），
  // 之后表单是「下次连接用哪套参数」的事实来源。
  const [serialParams, setSerialParams] = useState<SerialConnectForm>(
    seedSerialParams(page) ?? {
      baud: DEFAULT_BAUD,
      dataBits: DEFAULT_DATA_BITS,
      stopBits: DEFAULT_STOP_BITS,
      parity: DEFAULT_PARITY,
      flowControl: DEFAULT_FLOW_CONTROL,
    },
  )
  // SSH 凭据：默认 127.0.0.1 / 22 / root / 空（旧版输入框的缺省）；这页自己连过
  // 的从目标播种（票 02），其余等设置读回来覆盖前三样（ready）。
  const [sshHost, setSshHost] = useState(mountSeed?.host ?? '127.0.0.1')
  const [sshPort, setSshPort] = useState(mountSeed?.port ?? '22')
  const [sshUser, setSshUser] = useState(mountSeed?.user ?? 'root')
  const [sshPassword, setSshPassword] = useState('')
  /** 核心报的目标落进表单（挂载播种与沿上跟随共用一份落法）。 */
  const applySeed = (seed: ConnTargetSeed): void => {
    if (seed.device !== undefined) {
      setDevice(seed.device)
    }
    if (seed.host !== undefined) {
      setSshHost(seed.host)
      setSshSeeded(true)
    }
    if (seed.port !== undefined) {
      setSshPort(seed.port)
    }
    if (seed.user !== undefined) {
      setSshUser(seed.user)
    }
  }
  // 表单改动标记（票 panel-create-draft/02）：模式/设备/SSH 凭据被人改过、还没
  // 按它连上——已连接时脚部出「按新参数重连」；连接/重连成功后清，核心报的
  // 目标变了也清（表单跟着核心走）。纯视图态（ADR 0002）。
  const [dirty, setDirty] = useState(false)
  // 核心报的目标变了，表单跟着走（票 02）：只在「变了」的沿上采纳，类型空着
  // （还没连过）不盖表单。setState 挪微任务（沿上对齐的同款写法，收发页同款）。
  const lastCoreConnType = useRef(page.conn_type)
  const lastCoreTarget = useRef(page.target)
  useEffect(() => {
    if (lastCoreConnType.current === page.conn_type && lastCoreTarget.current === page.target) {
      return
    }
    lastCoreConnType.current = page.conn_type
    lastCoreTarget.current = page.target
    if (page.conn_type === '') {
      return
    }
    const seed = seedFromTarget(page.conn_type, page.target)
    const wantMode: 'serial' | 'ssh' = page.conn_type === 'ssh' ? 'ssh' : 'serial'
    void Promise.resolve().then(() => {
      setMode(wantMode)
      if (seed !== null) {
        applySeed(seed)
      }
      setDirty(false)
    })
  }, [page.conn_type, page.target])
  const [recording, setRecording] = useState(false)
  // 记录开着没有绑定页面状态（票 26）：核心报的就是图标的状态，外壳刷新后
  // 核心还开着记录时如实亮着（只在 recording 变化的沿上对齐，流程里的乐观
  // 更新不受影响）。
  useEffect(() => {
    void Promise.resolve().then(() => setRecording(info.recording))
  }, [info.recording])
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  const closed = info.state === 'closed'

  // 可用性（票 ui-availability/03）：判定收口在 usabilityOf（票 01 的纯函数模块），
  // 页面只消费判定结果挂 disabled——不在组件里手写条件。保存入口只在已连接可用
  // （actions）；串口/SSH 表单只在断开可编辑（params：connecting 置灰是
  // sr-side-groups/03 的追认照 spec 原文——本页 connecting 走摘要分支不渲染
  // 表单，这层置灰视觉不可见）。断开遮罩、未连接药丸、右键交互全禁（票
  // ui-polish/04 的成果）照旧，走的还是上面的 closed。
  const usability = usabilityOf(info.state, mode)

  /** 本机串口枚举（旧版 refresh_ports）：页面挂上时来一遍，点开下拉框再来一遍。 */
  const refreshPorts = async () => {
    const connection = connectionRef.current
    if (connection === null) {
      return
    }
    const answer = await connection.call('list_serial_ports', {})
    if (answer.ok) {
      setPorts(((answer.result as { ports?: SerialPortInfo[] } | null)?.ports ?? []) as SerialPortInfo[])
    }
  }

  const clipboardOrExplain = (): Clipboard | null => {
    if (navigator.clipboard === undefined) {
      notifyRef.current('浏览器没有给剪贴板（要用 localhost 的地址打开）', undefined, 'danger')
      return null
    }
    return navigator.clipboard
  }

  /** 复制选中内容：没有选中就什么都不做（旧版 self.copy）。 */
  const copySelection = () => {
    const selected = terminalRef.current?.getSelection() ?? ''
    if (selected === '') {
      return
    }
    const clipboard = clipboardOrExplain()
    if (clipboard !== null) {
      void clipboard.writeText(selected)
    }
  }

  /** 粘贴：换行统一转成回车再发（旧版 paste_to_device 的字节换算）。 */
  const pasteFromClipboard = async () => {
    const clipboard = clipboardOrExplain()
    if (clipboard === null) {
      return
    }
    let text: string
    try {
      text = await clipboard.readText()
    } catch {
      notifyRef.current('读不到剪贴板', undefined, 'danger')
      return
    }
    const data = unifyNewlines(text)
    if (data !== '') {
      connectionRef.current?.send(encoderRef.current.encode(data))
    }
  }

  // 选中了就抢焦点：键入路径从这里开始。
  useEffect(() => {
    if (active) {
      terminalRef.current?.focus()
      // 从隐藏的槽里回来：容器 hidden 期间 xterm 不画，回来也不会把缓冲里
      // 的画面整个重排出来，按当前行列再喊一次 resize 让它重画（票 19：
      // 切标签是常态了，画面不许因为切走再切回而丢）。
      const terminal = terminalRef.current
      if (terminal !== null) {
        terminal.resize(terminal.cols, terminal.rows)
      }
    }
  }, [active, everActive])

  // 右键菜单开着时，点别处（click，别用 mousedown——菜单按钮自己也是先按下
  // 再抬起）、Esc 把它收掉；右键不收，免得和打开菜单的那次右键打架。
  useEffect(() => {
    if (menu === null) {
      return
    }
    const close = () => setMenu(null)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close()
      }
    }
    window.addEventListener('click', close)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [menu])

  // 意图历史浮层（ui-polish3）：点开合、Esc 兜底收掉；键盘聚焦后回车同样
  // 走按钮的 click（aria-expanded 语义在按钮上）。
  useEffect(() => {
    if (!intentOpen) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIntentOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [intentOpen])

  /** 清屏走接口：核心屏幕清空、广播清屏帧，界面照帧清自己的画面。 */
  const clearScreen = async () => {
    const connection = connectionRef.current
    if (connection === null) {
      return
    }
    const answer = await connection.call('clear_screen', { page: page.id })
    if (!answer.ok) {
      notifyRef.current(answer.error ?? '清屏没成功', undefined, 'danger')
    }
  }

  const applyAnswer = (answer: Response) => {
    if (!answer.ok) {
      notifyRef.current(`打开失败：${answer.error ?? '核心没有说明原因'}`, undefined, 'danger')
      return
    }
    const next = answer.result as PageInfo
    setAndNoteInfo(next, true)
    if (next.state === 'open') {
      notifyRef.current(`已打开 ${next.target}`, undefined, 'ok')
    }
  }

  /** 断开这页的连接（「断开连接」）。quiet = 重连两步里的第一步：紧挨着会按
   *  新参数连回去，断开的原因不重复报。 */
  const closeConnection = async (quiet: boolean): Promise<boolean> => {
    const connection = connectionRef.current
    if (connection === null) {
      return false
    }
    const answer = await connection.call('connect', { page: pageId(), open: false })
    if (!answer.ok) {
      notifyRef.current(`断开失败：${answer.error ?? '核心没有说明原因'}`, undefined, 'danger')
      return false
    }
    setAndNoteInfo(answer.result as PageInfo, !quiet)
    return true
  }

  /** 按表单连接（「连接」；页签「⋯」弹层的脚部按钮，票 panel-create-draft/02）。
   *  串口带设备与五样参数（票 panel-create-draft/05：参数随 connect 生效），
   *  SSH 带凭据。回答 ok 即成功，清表单改动标记。 */
  const connectWithForm = async (): Promise<void> => {
    const connection = connectionRef.current
    if (connection === null) {
      return
    }
    if (mode === 'serial') {
      if (device === '') {
        notifyRef.current('打开失败：未选择串口设备')
        return
      }
      // 五样参数照表单进 connect（票 panel-create-draft/05）：数值类的换数在
      // serialConnectParams。只改参数时核心自己断旧重连（票 04 的判定）。
      const answer = await connection.call('connect', {
        page: pageId(),
        open: true,
        conn_type: 'serial',
        device,
        ...serialConnectParams(serialParams),
      })
      applyAnswer(answer)
      if (answer.ok) {
        setDirty(false)
      }
      return
    }
    const host0 = sshHost.trim()
    const port = parseSshPort(sshPort)
    if (host0 === '') {
      notifyRef.current('打开失败：请输入主机地址')
      return
    }
    if (port === null) {
      notifyRef.current('打开失败：请输入有效端口号(1~65535)')
      return
    }
    notifyRef.current(`SSH 连接 ${host0}:${port} …`)
    const answer = await connection.call('connect', {
      page: pageId(),
      open: true,
      conn_type: 'ssh',
      host: host0,
      port,
      user: sshUser.trim(),
      password: sshPassword,
    })
    applyAnswer(answer)
    if (answer.ok) {
      setDirty(false)
    }
  }

  /** 「按新参数重连」：界面显式两步——先 connect open:false，再带表单 open:true。
   *  终端页开着连接时再 connect 只把凭据记下（M0 起的语义，下次打开才生效），
   *  不断开就不会真重连。与 SendReceivePage 的同名函数同形：一处改动两处同改。 */
  const reconnectWithForm = async () => {
    if (!(await closeConnection(true))) {
      return
    }
    await connectWithForm()
  }

  // ---- 表单的改动入口：都置改动标记。串口五参数自票 panel-create-draft/05
  //  起随 connect 生效，同样算改动（「按新参数重连」为它们出）。 ----
  const editMode = (value: 'serial' | 'ssh') => {
    setMode(value)
    setDirty(true)
  }
  const editDevice = (value: string) => {
    setDevice(value)
    setDirty(true)
  }
  const editSerialParams = (patch: Partial<SerialConnectForm>) => {
    setSerialParams((prev) => ({ ...prev, ...patch }))
    setDirty(true)
  }
  const editSshHost = (value: string) => {
    setSshHost(value)
    setDirty(true)
  }
  const editSshPort = (value: string) => {
    setSshPort(value)
    setDirty(true)
  }
  const editSshUser = (value: string) => {
    setSshUser(value)
    setDirty(true)
  }
  const editSshPassword = (value: string) => {
    setSshPassword(value)
    setDirty(true)
  }

  /** 「保存」面板（2026-12-19 用户口径，记录勾选框退役）：下载图标点开，
   *  两段——「保存当前数据」把终端现有内容一次性写到文件（文件名自动生成，
   *  位置经对话框挑）；「实时保存」挑路径、可按大小拆分，开始/停止走
   *  record / select_path（接口语义不变，只换入口）。纯视图态：面板开合、
   *  路径与拆分档都是本地状态，核心那边仍只认 record 的开与关。 */
  const [savePop, setSavePop] = useState(false)
  const [livePath, setLivePath] = useState('')
  const [split, setSplit] = useState<'' | 'Mb10' | 'Mb50'>('')
  /** 开着的文件对话框：'now' = 保存当前数据，'live' = 实时保存挑路径。 */
  const [saveDialog, setSaveDialog] = useState<null | 'now' | 'live'>(null)
  const closeSavePop = useCallback(() => setSavePop(false), [])
  // 点别处收起、Esc 收起（收层机制归 shell/useOutsideDismiss）：锚点含面板
  // 本体、入口图标与文件对话框——对话框开着时在里面挑位置不算外点（它在
  // pointerdown 那一拍就豁免，click 里收对话框不会把面板顺手收走）。
  useOutsideDismiss(savePop, '.record-pop, .term-download, .file-dialog', closeSavePop)

  /** 打开面板那一下：路径框先吃页面存着的选中路径（刷新后核心还记得的那份）。 */
  const openSavePop = () => {
    if (!savePop && livePath === '' && info.selected_path) {
      setLivePath(info.selected_path)
    }
    setSavePop(!savePop)
  }

  /** 终端现有内容的并排文本（xterm buffer 逐行 translateToString(true)）。 */
  const dumpBuffer = (): string => {
    const terminal = terminalRef.current
    if (terminal === null) {
      return ''
    }
    const buffer = terminal.buffer.active
    return dumpLines({
      length: buffer.length,
      lineAt: (index) => buffer.getLine(index)?.translateToString(true),
    })
  }

  /** 「保存…」：对话框挑完位置就落盘（save_snapshot，一次性，不追加）。 */
  const saveNow = async (path: string) => {
    setSaveDialog(null)
    const connection = connectionRef.current
    if (connection === null) {
      return
    }
    const answer = await connection.call('save_snapshot', {
      page: page.id,
      path,
      text: dumpBuffer(),
    })
    if (!answer.ok) {
      notifyRef.current(answer.error ?? '保存没成', undefined, 'danger')
      return
    }
    notifyRef.current(`已保存：${path}`, undefined, 'ok')
  }

  /** 实时保存挑完路径：只填进路径框，存不存等「开始保存」（那一步才
   *  select_path + record，界面状态和实际一致）。 */
  const pickLivePath = (path: string) => {
    setSaveDialog(null)
    setLivePath(path)
  }

  /** 「开始保存」：select_path 存进核心再开记录（带拆分档）；开不成报错带原因。 */
  const startLive = async () => {
    const connection = connectionRef.current
    if (connection === null) {
      return
    }
    if (livePath === '') {
      notifyRef.current('请先选择保存路径', undefined, 'danger')
      return
    }
    await connection.call('select_path', { page: page.id, path: livePath })
    const answer = await connection.call('record', {
      page: page.id,
      on: true,
      kind: 'log',
      split: split === '' ? null : split,
    })
    if (!answer.ok) {
      notifyRef.current(answer.error ?? '记录没开成', undefined, 'danger')
      return
    }
    setRecording(true)
    notifyRef.current(`记录中：${livePath}`, undefined, 'ok')
  }

  /** 「停止保存」：record 关（界面状态和实际一致，取消就还是没开）。 */
  const stopLive = () => {
    setRecording(false)
    void connectionRef.current
      ?.call('record', { page: page.id, on: false })
      .then(() => notifyRef.current('已停止记录', undefined, 'ok'))
  }

  /** 列目录的通路：对话框用页面自己的连接调 list_dir（ADR 0005）。 */
  const listDir = async (path?: string): Promise<ListDirResult> => {
    const connection = connectionRef.current
    if (connection === null) {
      throw new Error('页面的连接还没开')
    }
    const answer = await connection.call('list_dir', { path: path ?? null })
    if (!answer.ok) {
      throw new Error(answer.error ?? '列目录失败')
    }
    return answer.result as ListDirResult
  }

  // 串口下拉的选项清单收口在 connFields 的 deviceOptions（票 panel-create-draft/01，
  // 收发页同款兜底共享）：页面已经带着的目标（启动页）总在列表里。

  const reason = info.reason !== null && info.reason !== undefined ? info.reason : null

  // ---- 页签「⋯」弹层的承载（票 panel-create-draft/02）：连接段住本页页签的
  //  弹层——外壳只给弹层开着的那一页传槽（panelSlots），其余页面恒传 null。
  //  已连接不再折叠成摘要（ui-polish2/03 的「修改（先断开）」退役）：表单照常
  //  可改，脚部按钮三态——未连接「连接」；已连接「断开连接」，表单改过再加
  //  「按新参数重连」；连接中置灰。与 SendReceivePage 的同名段同形：一处改动
  //  两处同改。 ----

  const connected = info.state === 'open'

  return (
    <div className="term-page">
      {/* ---- 连接段（票 config-popup/02 立的段落，现住页签「⋯」弹层）：头部
          （状态药丸 + 目标）→ 串口/SSH 双模式表单 → 脚部按钮。 ---- */}
      {mountInPanel(
        panelSlots,
        <section
          className="term-conn"
          aria-label="连接区"
          // 弹层里的按键止于弹层（票 02）：portal 在 React 树上仍挂在本页下面，
          // 合成事件顺着 React 树冒泡，页面根上的快捷键不该吃到弹层里的键。
          onKeyDown={(event) => event.stopPropagation()}
        >
        {/* 头部：状态药丸（与页签状态点同源同义）+ 这页连的是什么——连过给
            「类型 · 目标」（类型取核心报的，不取表单的模式），没连过给页名。 */}
        <div className="conn-pop-head">
          <div className={`term-state state-pill state-pill-${info.state}`}>
            {STATE_TEXT[info.state] ?? info.state}
          </div>
          <span className="conn-pop-target">
            {info.target === '' ? info.title : tabSummaryText(info.conn_type, info.target)}
          </span>
        </div>
        {reason !== null && <div className="term-reason">{reason}</div>}
        <label className="term-row">
          <span>连接</span>
          <select
            className="term-mode"
            value={mode}
            disabled={!usability.params}
            onChange={(event) => editMode(event.target.value as 'serial' | 'ssh')}
          >
              <option value="serial">串口</option>
              <option value="ssh">SSH</option>
            </select>
          </label>
          {mode === 'serial' ? (
            <>
              {/* 行标签降级 div：候选弹层进 label 会把候选行按钮的点击转投
                  给触发钮（票 device-pop-cap/01 的自绘候选层）。 */}
              <div className="term-row">
                <span>设备</span>
                <DeviceSelect
                  className="term-port"
                  value={device}
                  options={deviceOptions(ports, device)}
                  disabled={!usability.params}
                  onFocus={() => void refreshPorts()}
                  onChange={editDevice}
                />
              </div>
              {/* 五参数行收口在 connFields 的 SerialParamRows（票
                  panel-create-draft/01：与收发页/新建草稿同一份 JSX，选项表
                  归 serialOptions 的一份）；五样自票 panel-create-draft/05
                  起随 connect 生效（上面 state 处的注释）。 */}
              <SerialParamRows
                value={serialParams}
                disabled={!usability.params}
                onChange={editSerialParams}
              />
            </>
          ) : (
            <>
              <label className="term-row">
                <span>主机</span>
                <input
                  name="ssh-host"
                  autoComplete="off"
                  value={sshHost}
                  disabled={!usability.params}
                  onChange={(event) => editSshHost(event.target.value)}
                />
              </label>
              <label className="term-row">
                <span>端口</span>
                <input
                  name="ssh-port"
                  autoComplete="off"
                  value={sshPort}
                  disabled={!usability.params}
                  onChange={(event) => editSshPort(event.target.value)}
                />
              </label>
              <label className="term-row">
                <span>用户</span>
                <input
                  name="ssh-user"
                  autoComplete="off"
                  value={sshUser}
                  disabled={!usability.params}
                  onChange={(event) => editSshUser(event.target.value)}
                />
              </label>
              <label className="term-row">
                <span>密码</span>
                <input
                  type="password"
                  name="ssh-password"
                  /* new-password 压住密码管理器的自动填充弹窗：这是调试机的
                     SSH 密码，不是要保存的网站登录。 */
                  autoComplete="new-password"
                  value={sshPassword}
                  placeholder="密码"
                  disabled={!usability.params}
                  onChange={(event) => editSshPassword(event.target.value)}
                />
              </label>
            </>
          )}
          {/* 脚部按钮（票 panel-create-draft/02）：未连接只有「连接」；已连接
              「断开连接」，表单改过（改动标记）再加一枚「按新参数重连」（显式
              两步）；连接中置灰。 */}
          <div className="term-conn-footer conn-pop-foot">
            {connected && dirty && (
              <button className="term-reconnect btn-primary" onClick={() => void reconnectWithForm()}>
                按新参数重连
              </button>
            )}
            <button
              className={`term-open ${connected ? 'btn-secondary' : 'btn-primary'}`}
              disabled={info.state === 'connecting'}
              onClick={() => void (connected ? closeConnection(false) : connectWithForm())}
            >
              {connected ? '断开连接' : info.state === 'connecting' ? '连接中' : '连接'}
            </button>
          </div>
        </section>,
      )}
      <div className="term-main">
        {/* 状态行（票 ui-polish3/01，原意图行 ai-operation-modes/02）：常驻渲染——
            「保存」图标（2026-12-19 用户口径，原「记录」勾选框的位置与挂点）
            并入这一行，撤掉原来只放「记录」的 term-bar 行，终端多出一行高度；
            「🤖 正在做：」提示默认态就画（2026-12-19 用户口径：空的提示，格式
            与有意图时同一份），AI 申报了意图才换成可点的按钮，与「保存」同
            容器。点开在下方浮出近期带意图标记的命令——浮层绝对定位盖在终端
            上，不推走这一行与屏幕（ui-polish3）。 */}
        <div className="ai-intent">
          {intentView.active !== null ? (
            <button
              className="ai-intent-line"
              title="AI 申报的当前意图，点开看近期带意图的命令"
              aria-expanded={intentOpen}
              onClick={() => setIntentOpen((open) => !open)}
            >
              🤖 正在做：{intentView.active}
            </button>
          ) : (
            /* 空提示：不可点（没有历史可展开），指针不装手型（CSS 的
               ai-intent-line-empty 档）。 */
            <span className="ai-intent-line ai-intent-line-empty" title="AI 还没申报意图">
              🤖 正在做：
            </span>
          )}
          {intentView.active !== null && intentOpen && intentView.entries.length > 0 && (
            <ul className="ai-intent-history" role="list">
              {intentView.entries.map((entry, index) => (
                <li key={index}>
                  <span className="ai-intent-what">{entry.intent}</span>
                  <code>{entry.text}</code>
                </li>
              ))}
            </ul>
          )}
          {/* 「保存」入口（2026-12-19 用户口径，记录勾选框退役）：下载图标
              钉行右端，点开面板（保存当前数据 / 实时保存）。开合与接口语义
              见上面 savePop 一段。 */}
          <button
            type="button"
            className={`icon-btn term-download${recording ? ' icon-btn-lit' : ''}`}
            title="保存终端数据"
            aria-label="保存终端数据"
            aria-expanded={savePop}
            disabled={!usability.actions}
            onClick={() => openSavePop()}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M7.25 1.5h1.5v6.44l2.47-2.47 1.06 1.06L8 10.81 3.72 6.53l1.06-1.06 2.47 2.47V1.5z"
                fill="currentColor"
              />
              <path d="M2.5 12h11v1.5h-11z" fill="currentColor" />
            </svg>
          </button>
          {savePop && (
            <div className="record-pop" role="dialog" aria-label="保存终端数据">
              <section className="record-now">
                <h3 className="record-pop-title">保存当前数据</h3>
                <div className="record-now-row">
                  <p className="record-pop-note">把终端里现有的内容一次性保存到文件。</p>
                  <button
                    className="record-save-now btn-primary"
                    onClick={() => setSaveDialog('now')}
                  >
                    开始保存
                  </button>
                </div>
              </section>
              <hr className="record-pop-rule" />
              <section className="record-live">
                <h3 className="record-pop-title">实时保存</h3>
                <label className="record-live-row">
                  <span>文件路径</span>
                  <input
                    className="record-live-path"
                    value={livePath}
                    disabled={recording || !usability.actions}
                    onChange={(event) => setLivePath(event.target.value)}
                  />
                  <button
                    type="button"
                    className="icon-btn record-live-browse"
                    title="挑保存位置"
                    aria-label="挑保存位置"
                    disabled={recording || !usability.actions}
                    onClick={() => setSaveDialog('live')}
                  >
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                      <path
                        d="M1.5 4.5A1.5 1.5 0 0 1 3 3h3.2l1.2 1.5H13A1.5 1.5 0 0 1 14.5 6v6A1.5 1.5 0 0 1 13 13.5H3A1.5 1.5 0 0 1 1.5 12V4.5z"
                        fill="currentColor"
                      />
                    </svg>
                  </button>
                </label>
                <div className="record-live-row">
                  <span>按大小拆分</span>
                  <select
                    className="record-split"
                    value={split}
                    disabled={recording || !usability.actions}
                    onChange={(event) => setSplit(event.target.value as '' | 'Mb10' | 'Mb50')}
                  >
                    {SPLIT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  {recording ? (
                    <button
                      className="record-live-stop btn-secondary"
                      onClick={() => stopLive()}
                    >
                      停止保存
                    </button>
                  ) : (
                    <button
                      className="record-live-start btn-primary"
                      disabled={!usability.actions}
                      onClick={() => void startLive()}
                    >
                      开始保存
                    </button>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
        <div
          className="terminal-wrap"
          onContextMenu={(event) => {
            // 断开时终端区盖着遮罩、交互全禁（票 ui-polish/04）：右键菜单
            // 不开，把原生的菜单还给浏览器。
            if (closed) {
              return
            }
            event.preventDefault()
            setMenu({ x: event.clientX, y: event.clientY })
          }}
        >
          <div ref={host} className="terminal" />
          {closed && (
            <div className="terminal-offline">
              <span className="terminal-offline-pill">未连接</span>
            </div>
          )}
          {menu !== null && (
            <div className="term-menu" style={{ left: menu.x, top: menu.y }} role="menu">
              <button
                onClick={() => {
                  copySelection()
                  setMenu(null)
                }}
              >
                复制
              </button>
              <button
                onClick={() => {
                  void pasteFromClipboard()
                  setMenu(null)
                }}
              >
                粘贴
              </button>
              <button
                onClick={() => {
                  void clearScreen()
                  setMenu(null)
                }}
              >
                清屏
              </button>
            </div>
          )}
        </div>
      </div>
      {saveDialog !== null && (
        <FileDialog
          title={saveDialog === 'now' ? '保存当前数据' : '选择保存路径'}
          initialName={
            saveDialog === 'now'
              ? terminalLogName(new Date())
              : livePath !== ''
                ? livePath
                : terminalLogName(new Date())
          }
          listDir={listDir}
          onPick={(path) => void (saveDialog === 'now' ? saveNow(path) : pickLivePath(path))}
          onCancel={() => setSaveDialog(null)}
        />
      )}
    </div>
  )
}
