// 外壳骨架（票 18）：页签栏、页面区（按页面种类挂组件的插槽）、状态栏。
// 状态栏有核心连接的三态文案（照搬 M0 语义）、临时提示槽（机制在 shell/notice）
// 「AI 写」toggle（票 ai-input-visibility/05，机制在 shell/aiWrite）
// 和「退出」入口（调 exit，核心收尾退出）。
// 页签栏一排管页面（票 panel-create-draft/02 立的形态、plus-direct-create/01
// 定稿）：页签 = [状态点] [标题] [⋯] [×]——「⋯」的弹层管这一页的连接（断开、
// 改参数重连），右端「+」的种类菜单管新建（点选即 new_page，建页与连接分离，
// 首连走该页的「⋯」；草稿面板退役，panel-create-draft/01 的草稿流整体退场）。
// 弹层与菜单都是页签栏的兄弟/孩子节点（带输入件的弹层不得切页签），一次只开
// 一个，开合是外壳纯视图态、不持久化（ADR 0002）。
// 页签的交互语义是票 19 的：关闭确认、拖动排序、写回设置；页面清单跟着核心
// 的 pages_changed 事件走。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Response } from './generated/Response'
import type { JsonValue } from './generated/serde_json/JsonValue'
import type { PageInfo } from './generated/PageInfo'
import type { CoreEvent } from './generated/CoreEvent'
import type { Settings } from './generated/Settings'
import type { ThemeResult } from './generated/ThemeResult'
import type { AiWriteAllowedResult } from './generated/AiWriteAllowedResult'
import { CoreConnection, readToken, type Status } from './protocol/connection'
import type { NoticeTone } from './shell/notice'
import { AiWriteToggle } from './shell/aiWrite'
import type { PendingApproval } from './shell/approval'
import { NoticeSlot } from './shell/notice'
import { pageKindOf, resolveSelection } from './shell/pageArea'
import { pageOfKey } from './shell/pagePos'
import { initialSelectedIndex, tabsFor } from './shell/tabs'
import { applyTheme, resolveTheme, type ThemePreference } from './shell/theme'
import type { PanelSlots } from './shell/panelSlots'
import { Tabbar } from './shell/tabbar'
import { popupLeft } from './shell/popPosition'
import { useOutsideDismiss } from './shell/useOutsideDismiss'
import { usePopRegistry } from './shell/usePopRegistry'
import { useApprovals } from './shell/useApprovals'
import { serializeSettingsWrite } from './shell/serializeSettingsWrite'
import { TerminalPage } from './shell/TerminalPage'
import { SendReceivePage } from './shell/sendReceive/SendReceivePage'
import './App.css'

/** 弹层在页签栏下方的间隙（px）：弹层挂在页签栏正下方。 */
const POPUP_GAP = 4

const STATUS_TEXT: Record<Status, string> = {
  connecting: '正在连接核心…',
  connected: '已连接',
  disconnected: '和核心的连接断了。重新启动 debug-port，再刷新这一页。',
}
/** 断连态在文案旁给一枚可点的「刷新」（ui-polish2/04：指引变成一步动作）。 */

/** 状态栏三态折算成圆点药丸的三态（ui-polish2/02：连接状态全界面一种表达）。 */
const STATUS_PILL: Record<Status, 'open' | 'connecting' | 'closed'> = {
  connecting: 'connecting',
  connected: 'open',
  disconnected: 'closed',
}

/** 当前页连接药丸的三态文案（2026-12-19 用户口径：常驻最下行正中，与外壳↔
 *  内核的那颗拉开——两类连接各说各的；页签与窗口标题都不再带状态）。词与
 *  弹层头部的 STATE_TEXT 同一套（已打开/连接中…/已关闭，界面一种表达）。 */
const PAGE_STATUS_TEXT: Record<PageInfo['state'], string> = {
  open: '已打开',
  connecting: '连接中…',
  closed: '已关闭',
}

/** pages 回答里的页面清单；字段缺了就空（评审 D：同一形状此前抄了两处）。 */
const pagesOf = (result: unknown): PageInfo[] =>
  ((result as { pages?: PageInfo[] } | null)?.pages ?? []) as PageInfo[]

export default function App() {
  // 地址的 `#` 片段里就是令牌，第一帧渲染前就知道了。
  const token = readToken(window.location.hash)

  const [status, setStatus] = useState<Status>('connecting')
  const [pages, setPages] = useState<PageInfo[]>([])
  // 选中认的是稳定 key（票 reorder-stable-identity/02）：拖拽换位后 gui:N 按
  // 新位置重编、key 不改号，选中跟着页面走，不跟着槽位走。
  const [selected, setSelected] = useState<number | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; tone: NoticeTone } | null>(null)
  // 弹层的落点与槽（「+」菜单留在页签栏里 CSS 锚定，不走这份折算；连接弹层
  // 是页签栏的兄弟节点，量锚点后给）：popPos 是视口坐标（第一拍量出来之前
  // 不显形，免得闪一下旧位置）；connSlot 是页签「⋯」弹层的容器——页面连接段
  // portal 进这个槽（PanelSlots.conn 是真实 DOM 元素）。
  const [popPos, setPopPos] = useState<{ top: number; left: number } | null>(null)
  const [connSlot, setConnSlot] = useState<HTMLDivElement | null>(null)
  const barRef = useRef<HTMLElement | null>(null)
  /** 点了 ×、等确认的页面：连接还没断，先弹确认（未连接的直接关，不进这里）。 */
  const [confirmClose, setConfirmClose] = useState<PageInfo | null>(null)
  /** 「退出」是杀核心的全局操作（所有页、所有连接、记录文件），弹一次确认
      （ui-polish2/02：危险操作的防呆对称——关页都确认，退出更该确认）。 */
  const [confirmExit, setConfirmExit] = useState(false)
  /** 拖拽排序的视觉反馈（ui-polish2/03）：拖动中的标签置灰，落点标签出插入线。 */
  const [dragKey, setDragKey] = useState<number | null>(null)
  const [dropKey, setDropKey] = useState<number | null>(null)
  /** 第一份页面清单到手了：在这之前不写回设置，别把存着的 tabs 清成空。 */
  const [ready, setReady] = useState(false)
  // 主题（票 23）：进程偏好（theme 方法的回答）加系统深浅色，折算出生效主题。
  // 回答到手前按 system 对待——首屏就用系统的深浅色，不用等接口。
  const [themePreference, setThemePreference] = useState<ThemePreference>('system')
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches,
  )

  const notices = useMemo(() => {
    const slot = new NoticeSlot()
    slot.onChange = (text, tone) => setNotice(text === null ? null : { text, tone })
    return slot
  }, [])
  // 页面（收发页、终端页）往状态栏送的临时提示都走这一个槽：新提示顶掉旧的。
  const notify = useCallback(
    (text: string, durationMs?: number, tone?: NoticeTone) =>
      notices.show(text, durationMs, tone),
    [notices],
  )
  // 「AI 写」开关（票 ai-input-visibility/05）：状态存核心，外壳这份只画——
  // 初值连上查一次，之后跟着 ai_write_changed 事件走；点击乐观翻转（机制在
  // shell/aiWrite）。实例在外壳层起一份，不在任何页面里，所有标签共用。
  const [aiAllowed, setAiAllowed] = useState<boolean | null>(null)
  const aiWrite = useMemo(() => {
    const toggle = new AiWriteToggle()
    toggle.onChange = setAiAllowed
    return toggle
  }, [])
  // 外壳自己的连接现查：审批框 module 的裁决（resolve_approval）与免问清单的
  // 查/清走它；连接本身在下面那条 effect 里起（页面列表、新建、退出同路）。
  const connectionRef = useRef<CoreConnection | null>(null)
  const getConnection = useCallback(() => connectionRef.current, [])

  // 选中的页面：`selected` 是用户的偏好（点哪个标签），`current` 是现在真正
  // 选中的页面——偏好没了（页面被关）落回第一个，一个页面都没有就是 null。
  // 每次渲染现算，不同步进状态：标签高亮、页面槽、终端焦点都看 `current`。
  const current = resolveSelection(pages, selected)
  const selectedIndex = pages.findIndex((page) => page.key === current)
  // 状态栏计数的「当前页」（config-popup/01）：收发计数紧跟当前选中的页面。
  // （入口状态点随菜单栏退役——每个页签自己的状态点在 Tabbar 里画。）
  const currentPage = pages.find((page) => page.key === current) ?? null

  // 弹层互斥集（票 arch-deepening-2/04，spec 决定 3）：外壳与页面两台互斥机
  // 收成一台 registry——「+」菜单、页签「⋯」连接弹层、页面卡头弹层（收发页
  // 「⋯」/定时发送）、免问白名单面板，谁开着、谁让位、互斥纪元，都在这一个
  // hook 里。非模态浮层的开合是纯视图态，归外壳本地 state——默认关、开关不
  // 持久化（配置值仍全在核心，ADR 0002）。切页签收连接弹层、弹层开着的那一
  // 页没了就收，两条渲染期对齐也归它（selectedKey/pageKeys 递进去）。
  const pops = usePopRegistry({
    selectedKey: current,
    pageKeys: pages.map((page) => page.key),
  })
  // App 内部读值走这份本地量（依赖数组认得住）；把手整体照票面下发给页面。
  const popCurrent = pops.current

  // 审批框 module（票 arch-deepening-2/05，spec 决定 4）：单据、框的开合
  // （一键化）、整单落定的裁决（批准后自动切目标页 + 键盘）、免问白名单面板
  // （互斥集 'exemptions' 位的开合与查/清接线）——同一个审批域收拢在
  // shell/useApprovals。纯件清单存核心（shell/approval、shell/exemptions），
  // 实例在 module 里起；App 只留 JSX（框体与状态栏入口）和事件路（下面
  // effect 里的 followPending/followResolved 喂单据）。
  const approvalBox = useApprovals({
    connection: getConnection,
    pages,
    selectPage: setSelected,
    notify,
    pops,
  })
  // 事件路的三个稳定入口解出来（连接 effect 的依赖数组认它们，不认整个
  // 把手——把手随渲染重建，挂进去连接要跟着重开）。
  const { followPending, followResolved, init: initApprovals } = approvalBox

  // 确认框还开着、那个页面却没了（MCP 远程关闭不等人）：随事件自己收起。
  // 对账按 key：开着的时候清单换过位也不误收（页面还在，只是挪了位置）。
  const dismissConfirmForGonePages = (list: PageInfo[]) => {
    setConfirmClose((open) =>
      open !== null && !list.some((page) => page.key === open.key) ? null : open,
    )
  }

  // 外壳自己的连接：调方法用（页面列表、新建、退出）。每个终端页有它自己的
  // 连接（TerminalPage 里），M0 的键入路径就是这么跑通的，不动。
  useEffect(() => {
    if (token === null) {
      return
    }
    const connection = new CoreConnection({ host: window.location.host, token })
    connectionRef.current = connection
    connection.onStatus = setStatus
    // 页面清单跟着核心走（票 19）：新建、关闭、排序、连接三态的变化都从
    // pages_changed 事件来，MCP 远程关页也在其中——标签直接移除，不弹确认。
    // 连接开的反馈归页面自己（票 20：notify 带着目标报「已连接」），这里不抢。
    connection.onEvent = (event: CoreEvent) => {
      if (event.event === 'pages_changed') {
        setPages(event.pages)
        dismissConfirmForGonePages(event.pages)
        return
      }
      // 「AI 写」开关跟着核心走（票 ai-input-visibility/05）：别的壳翻的、
      // 自己点击的回答带起的事件，都从这条路就地更新按钮。
      if (event.event === 'ai_write_changed') {
        aiWrite.follow(event.allowed)
      }
      // 审批框跟着核心走（票 ai-operation-modes/01）：待批的单据入队，有了
      // 结果的收起。别的壳点的框，这边照样跟着。
      if (event.event === 'approval_pending') {
        followPending(event.info)
      }
      if (event.event === 'approval_resolved') {
        followResolved(event.request)
      }
    }
    const start = async () => {
      const answer: Response = await connection.call('pages', {})
      if (!answer.ok) {
        setProblem(`核心没有给出页面列表：${answer.error ?? '核心没有说明原因'}`)
        return
      }
      // 主题偏好（票 23）：进程定下的那份。失败的回答不拦页面——按 system 走。
      const themeAnswer: Response = await connection.call('theme', {})
      if (themeAnswer.ok) {
        const result = themeAnswer.result as ThemeResult | null
        if (result?.theme !== undefined) {
          setThemePreference(result.theme)
        }
      }
      // 「AI 写」开关的初值（票 ai-input-visibility/05）：连上查一次，之后只听
      // 事件。失败的回答不拦页面——按钮不画，等哪条事件把它带起来。
      const aiAnswer: Response = await connection.call('get_ai_write_allowed', {})
      if (aiAnswer.ok) {
        const result = aiAnswer.result as AiWriteAllowedResult | null
        if (result !== null) {
          aiWrite.init(result.allowed)
        }
      }
      // 挂着的审批单（票 ai-operation-modes/01）：连上补查一次，之后只听事件。
      // 失败的回答不拦页面——框不画，等哪条事件把它带起来。
      const pendingAnswer: Response = await connection.call('list_pending_approvals', {})
      if (pendingAnswer.ok) {
        const result = pendingAnswer.result as { requests?: PendingApproval[] } | null
        initApprovals(result?.requests ?? [])
      }
      const list = pagesOf(answer.result)
      // 重启后的初始选中：存下的 tabs.current 落回现在的清单（页面归核心重建，
      // 选中是外壳自己的事）。
      const settings: Response = await connection.call('get_settings', {})
      const tabs = settings.ok
        ? ((settings.result as { settings?: Settings } | null)?.settings?.tabs ?? null)
        : null
      setPages(list)
      dismissConfirmForGonePages(list)
      if (tabs !== null) {
        setSelected(list[initialSelectedIndex(list, tabs)]?.key ?? null)
      }
      setReady(true)
    }
    start().catch((error: unknown) => setProblem(`连不上核心：${String(error)}`))
    // 结构性的清单变化（增删、排序、连接三态）走 pages_changed 事件（票 19）；
    // 计数这类高频数值不在事件里（字节一跳一跳地变，广播不起），按票 20 的
    // 观感定时取一次清单——只刷数据，不动选中的页面。
    const poll = setInterval(() => {
      connection
        .call('pages', {})
        .then((answer: Response) => {
          if (!answer.ok) {
            return
          }
          const list = pagesOf(answer.result)
          setPages(list)
          dismissConfirmForGonePages(list)
        })
        .catch(() => {})
    }, 500)

    return () => {
      clearInterval(poll)
      connectionRef.current = null
      connection.close()
    }
  }, [token, notices, aiWrite, followPending, followResolved, initApprovals])

  // 弹层开着时点别处收起、Esc 收起（收层机制收拢在 shell/useOutsideDismiss，
  // 评审修复；语义照旧版种类菜单的「点外收起」）：弹层内与页签栏上的按下不算
  // 外点——「+」菜单留在页签栏里，页签栏豁免外点收起；「⋯」弹层里的输入、
  // 下拉不误关，页签栏也豁免：开着弹层切页签不必反复开关，「⋯」弹层随切
  // 页签收起另有一条明路（registry 的 selectedKey 守卫）；页签栏上另一枚入口
  // （「⋯」/「+」）点了是换弹层，不是外点。
  // 只看外壳自己的两枚（「+」菜单/页签「⋯」弹层）：页面卡头弹层的外点/Esc
  // 收层在页面手里（锚点更细），免问白名单没有外点收层（互斥只在打开那一拍
  // 显式做）。registry 的 close 收「当前开着的成员」，谁开着收谁。
  // Esc 那半边原先与两个确认框合用一条 effect，行为等价地归了
  // 钩子——同一拍 Esc 弹层与确认框照旧一起收。
  const shellPopOpen = popCurrent?.kind === 'add' || popCurrent?.kind === 'conn'
  useOutsideDismiss(shellPopOpen, '.tab-menu, .conn-pop, .tabbar', pops.close)

  /** 「+」是开关（plus-direct-create/01，旧 menuOpen 的互斥位）：收起，或开
   *  （registry 让位）。菜单纯视图态，没有要重置的形态。 */
  const toggleAddMenu = () => pops.toggle({ kind: 'add' })
  /** 页签「⋯」是开关：同一页再点收起，别的页点了换过去（不切页）。 */
  const toggleConnPopup = (key: number) => pops.toggle({ kind: 'conn', key })

  // 弹层落点（票 02；plus-direct-create/01 起只管页签「⋯」的连接弹层——
  // 「+」菜单留在页签栏里 CSS 锚定）：弹层是页签栏的兄弟节点（CSS 锚不到页签
  // ——弹层里的按键不得切页签，draggable 页签会抢输入框选字），量锚点后给：
  // 垂直恒在页签栏正下方，水平左缘对齐锚点并钳在视口内（折算在 shell/
  // popPosition，纯逻辑）；宽度量弹层自己。
  const placePop = useCallback(() => {
    if (popCurrent?.kind !== 'conn') {
      return
    }
    const bar = barRef.current
    if (bar === null) {
      return
    }
    const anchor = bar.querySelector<HTMLElement>('.tab-conn[aria-expanded="true"]')
    const pop = connSlot
    if (anchor === null || pop === null) {
      return
    }
    const next = {
      top: Math.round(bar.getBoundingClientRect().bottom) + POPUP_GAP,
      left: popupLeft(anchor.getBoundingClientRect(), pop.offsetWidth, window.innerWidth),
    }
    setPopPos((prev) =>
      prev !== null && prev.top === next.top && prev.left === next.left ? prev : next,
    )
  }, [popCurrent, connSlot])
  // 每次提交后重量（清单轮询、页签换位/改名都会挪锚点）；useLayoutEffect：
  // 量完、落位都在绘制之前，不闪旧位置——第一拍（popPos 还是 null）不显形。
  useLayoutEffect(() => {
    placePop()
  })
  // 窗口伸缩时钳制要重算（视口宽度变了）。
  useEffect(() => {
    if (popCurrent === null) {
      return
    }
    window.addEventListener('resize', placePop)
    return () => window.removeEventListener('resize', placePop)
  }, [popCurrent, placePop])

  // 草稿的供线随草稿退役（plus-direct-create/01）：外壳自己的连接现在只供
  // 外壳自己的调用；页面段落要发请求仍走各页自己的连接。

  // 确认框开着时 Esc 收起（ui-polish2/02）：模态框 Esc 取消是桌面软件的肌肉记忆。
  // 弹层的 Esc 收起归 useOutsideDismiss（上一条）。
  useEffect(() => {
    if (!confirmClose && !confirmExit) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setConfirmClose(null)
        setConfirmExit(false)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [confirmClose, confirmExit])

  // 系统深浅色实时跟随（票 23）：matchMedia 的 change 事件，不刷新就切。
  // 进程强制（light/dark）时这段状态照样更新，折算那边不看它。
  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (event: MediaQueryListEvent) => setSystemDark(event.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  // 生效主题落到根元素的 data-theme 上（CSS 只对 dark 覆盖，浅色是基准）。
  useEffect(() => {
    applyTheme(resolveTheme(themePreference, systemDark))
  }, [themePreference, systemDark])

  // 模态框的 Tab 焦点圈禁（ui-polish2/04）：圈在对话框里，不漏到背后的元素。
  const trapFocus = (event: React.KeyboardEvent) => {
    if (event.key !== 'Tab') {
      return
    }
    const container = event.currentTarget as HTMLElement
    const focusables = container.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea',
    )
    if (focusables.length === 0) {
      return
    }
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (first === undefined || last === undefined) {
      return
    }
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  }

  // 标签栏的方向键切换（ui-polish2/04）：双手不离键盘能换页，循环走。
  const moveSelection = (delta: number) => {
    if (current === null || pages.length === 0) {
      return
    }
    const index = pages.findIndex((page) => page.key === current)
    const next = pages[(index + delta + pages.length) % pages.length]
    if (next !== undefined) {
      setSelected(next.key)
    }
  }

  // 浏览器标签的标题跟当前页走：`页名 — debug-port`。2026-12-19 用户口径：
  // 连接状态不再进标题（ui-polish2/03 的 ⚠/… 状态符退役）——外壳↔内核的
  // 三态住状态栏（药丸+文案，断连另有「刷新」一步动作）。
  useEffect(() => {
    const pageTitle = pages.find((page) => page.key === current)?.title
    document.title = (pageTitle !== undefined ? `${pageTitle} — ` : '') + 'debug-port'
  }, [pages, current])

  // 审批框的焦点礼让（票 approval-vs-typing/01，框不再无条件抢焦点）：框弹出
  // 时人可能正在终端里敲字——密码无回显，抢焦点就是丢键入，登录就挂。焦点在
  // 终端上就不抢：键入继续进板子，xterm 的输入框是 textarea，全局 Enter/Esc
  // 裁决也自动让路，不会把密码的回车当成「批准」。焦点在别处才落到框上，
  // 键盘批准照旧。框关掉（批完/暂不处理）时按钮随框卸载、焦点常落到 body，
  // 这时送回终端让人接着敲——「抢走不还」的另一半。礼让时状态栏说一声，
  // 人知道框在等、键盘还在自己手里。
  const approvalDialogRef = useRef<HTMLDivElement | null>(null)
  const approvalOpen = approvalBox.approvals[0] !== undefined && approvalBox.open
  const approvalOpenWas = useRef(false)
  useEffect(() => {
    const was = approvalOpenWas.current
    approvalOpenWas.current = approvalOpen
    if (approvalOpen && !was) {
      const active = document.activeElement
      if (active instanceof HTMLElement && active.closest('.terminal') !== null) {
        notify('AI 写待审批弹出：终端焦点没动，点框里的按钮处理', undefined, 'warn')
        return
      }
      approvalDialogRef.current?.focus()
    }
    if (!approvalOpen && was) {
      // 框关掉了：焦点若跟着框一起没了（点了按钮、按钮随框卸载——Chromium
      // 这一刻 activeElement 还指着已脱钩的节点），都算「无处可去」，送回
      // 终端让人接着敲；焦点真的在别的活元素上就不动它。
      const active = document.activeElement
      const orphaned =
        active === null ||
        active === document.body ||
        !(active instanceof Node && active.isConnected)
      if (orphaned) {
        document
          .querySelector<HTMLElement>('.page-slot:not([hidden]) .terminal textarea')
          ?.focus()
      }
    }
  }, [approvalOpen, notify])

  // 设置写回（票 19）：新建、关闭、排序、选中变化都把 tabs 折算好写回
  // `set_settings`——先读全量再改 tabs，别动别的键。写回时机：清单或选中
  // 一变就写，经得起刷新与重启。恢复归核心（ADR 0002），外壳只做这一半。
  useEffect(() => {
    if (!ready || status !== 'connected') {
      return
    }
    const connection = connectionRef.current
    if (connection === null) {
      return
    }
    const write = async () => {
      const answer: Response = await connection.call('get_settings', {})
      if (!answer.ok) {
        return
      }
      const settings = (answer.result as { settings?: Settings } | null)?.settings
      if (settings === undefined) {
        return
      }
      await connection.call('set_settings', {
        settings: { ...settings, tabs: tabsFor(pages, selectedIndex) },
      })
    }
    // 过跨写者串行队列：与页面的 saver 写同
    // 一条全序，读/写两拍不再被别的写者从中间插进去。
    void serializeSettingsWrite(write).catch(() => {})
  }, [ready, status, pages, selectedIndex])

  if (token === null) {
    return <p className="problem">地址里没有令牌。请从 debug-port 打印的那个地址进来。</p>
  }

  const exit = () => {
    setConfirmExit(false)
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

  // 「AI 写」toggle（票 ai-input-visibility/05）：点击即翻（乐观更新，机制在
  // shell/aiWrite），set 失败回滚并把原因送状态栏提示。
  const toggleAiWrite = () => {
    const connection = connectionRef.current
    if (connection === null) {
      return
    }
    aiWrite
      .toggle(async (allowed) => {
        const answer: Response = await connection.call('set_ai_write_allowed', { allowed })
        if (!answer.ok) {
          throw new Error(answer.error ?? '没说原因')
        }
        const result = answer.result as AiWriteAllowedResult | null
        return result?.allowed ?? allowed
      })
      .then((reason) => {
        if (reason !== null) {
          notices.show(`AI 开关没翻过去：${reason}`, undefined, 'danger')
        }
      })
  }

  // 页面命令的通用收发（评审 D）：回答不 ok 提示核心原话，连接断了也提示一声；
  // 成功的后续（选中新页等）归 onOk。reorder 与设置写回的形状不同，不硬套。
  // 失败走 danger 档（ui-polish2/02：错误红、成功绿、提示黄）。
  const callNotifying = (
    method: 'new_page' | 'close_page',
    params: JsonValue,
    label: string,
    onOk?: (answer: Response) => void,
  ): void => {
    const connection = connectionRef.current
    if (connection === null) {
      return
    }
    connection
      .call(method, params)
      .then((answer: Response) => {
        if (!answer.ok) {
          notices.show(`${label}：${answer.error ?? '核心没有说明原因'}`, undefined, 'danger')
          return
        }
        onOk?.(answer)
      })
      .catch(() => notices.show(`${label}：和核心的连接断了`, undefined, 'danger'))
  }

  // 「+」菜单点选建页（旧版 addPage 自 cc614cc~1 移植，plus-direct-create/01
  // 的裁定：点选即 new_page——新页签自动选中、菜单随手收起（建完即用）。
  // 页面未连接（建页与连接分离），首连走这页页签的「⋯」弹层；连接失败不回滚
  // 建页，页签保留。
  const addPage = (kind: 'send_receive' | 'terminal') => {
    // 菜单随手收起（建完即用；「点选即建」的裁定，plus-direct-create/01）。
    pops.close()
    callNotifying('new_page', { plugin: kind }, '新建失败', (answer) => {
      const created = answer.result as { key?: number; title?: string } | null
      if (created?.key !== undefined) {
        setSelected(created.key)
      }
      if (created?.title !== undefined) {
        notices.show(`已新建「${created.title}」`, undefined, 'ok')
      }
    })
  }

  // 关页：close_page 发出去，标签随 pages_changed 事件消失（MCP 远程关闭也是
  // 这条事件路——不经外壳的 ×，自然不弹确认），状态栏提示一声。page 参数要的
  // 是此刻的位置引用——确认框开着的时候清单可能换过位，按 key 现查现用。
  const closePage = (page: PageInfo) => {
    setConfirmClose(null)
    const live = pageOfKey(pages, page.key) ?? page
    callNotifying('close_page', { page: live.id }, '关闭失败', () => {
      notices.show(`已关闭「${page.title}」`, undefined, 'ok')
    })
  }

  // 标签上的 ×：未连接直接关（少点一步）；连接还没断（已打开或在路上）先弹确认，
  // 确认才断开并关，取消不动。
  const requestClose = (page: PageInfo) => {
    if (page.state !== 'closed') {
      setConfirmClose(page)
      return
    }
    closePage(page)
  }

  // 标签拖动排序（旧版 setMovable 的语义：标签可拖，页面随之移动）：拖起时记下
  // 起手的位置，落在哪个标签上就挪到那个位置。真正动手的是核心的 reorder_pages
  // ——引用按位置重算，标签次序随 pages_changed 事件回来。
  const reorderPages = (from: number, to: number) => {
    if (from === to) {
      return
    }
    const connection = connectionRef.current
    const page = pages[from]
    if (connection === null || page === undefined) {
      return
    }
    connection.call('reorder_pages', { page: page.id, to }).catch(() => {
      notices.show('排序没成：和核心的连接断了', undefined, 'danger')
    })
  }

  // 收发计数清零（票 config-popup/03）：走现有 clear_counters 通路零改动，
  // 整栏（票 04 分栏后两栏）计数一起清。置灰沿用可用性矩阵（清零属操作区，
  // 只在当前页已打开时可点）。
  const clearCounters = () => {
    const page = currentPage
    const connection = connectionRef.current
    if (page === null || connection === null) {
      return
    }
    connection
      .call('clear_counters', { page: page.id })
      .then((answer: Response) => {
        if (!answer.ok) {
          notices.show(`清零没成：${answer.error ?? '核心没有说明原因'}`, undefined, 'danger')
        }
      })
      .catch(() => notices.show('清零没成：和核心的连接断了', undefined, 'danger'))
  }

  /** 某页的连接段有没有宿主：本页页签「⋯」的弹层开着、且容器已挂上（票 02）。 */
  const slotsFor = (page: PageInfo): PanelSlots | null =>
    connSlot !== null && pops.isOpen({ kind: 'conn', key: page.key })
      ? { conn: connSlot }
      : null

  const renderPage = (page: PageInfo, active: boolean) => {
    // 页面连接段的宿主是本页页签「⋯」的弹层（票 panel-create-draft/02：职责
    // 分离——新建归页签栏右端的「+」菜单（plus-direct-create/01），已存在
    // 页面的连接归页签「⋯」）：
    // 弹层开着的那一页拿到槽位，其余页面恒传 null，连接段不渲染。
    switch (pageKindOf(page.plugin)) {
      case 'terminal':
        return (
          <TerminalPage
            page={page}
            token={token}
            active={active}
            panelSlots={slotsFor(page)}
            notify={(text, durationMs, tone) => notices.show(text, durationMs, tone)}
          />
        )
      case 'send_receive':
        return (
          <SendReceivePage
            page={page}
            token={token}
            active={active}
            panelSlots={slotsFor(page)}
            notify={notify}
            pops={pops}
          />
        )
      case 'unknown':
        return <p className="problem">页面种类「{page.plugin}」没有界面。</p>
    }
  }

  const approval = approvalBox.approvals[0]
  // 弹层的落点（票 02）：第一拍量出来之前不显形——免得闪一下旧位置或 0,0。
  const popStyle: CSSProperties =
    popPos === null ? { visibility: 'hidden' } : { top: popPos.top, left: popPos.left }
  return (
    <main className="shell">
      {/* 页签栏一排管页面（票 panel-create-draft/02 立的形态、plus-direct-create/
          01 定稿）：页签 = [状态点] [标题] [⋯] [×]，右端「+」种类菜单。 */}
      <Tabbar
        pages={pages}
        currentKey={current}
        connOpenKey={popCurrent?.kind === 'conn' ? popCurrent.key : null}
        menuOpen={popCurrent?.kind === 'add'}
        dragKey={dragKey}
        dropKey={dropKey}
        onSelect={setSelected}
        onMove={moveSelection}
        onToggleConn={toggleConnPopup}
        onToggleMenu={toggleAddMenu}
        onAddPage={addPage}
        onClose={requestClose}
        onDragStart={(key) => setDragKey(key)}
        onDragEnter={(key) => setDropKey(key)}
        onDragEnd={() => {
          setDragKey(null)
          setDropKey(null)
        }}
        onDrop={(from, to) => {
          setDragKey(null)
          setDropKey(null)
          reorderPages(from, to)
        }}
        barRef={barRef}
      />
      {/* 「+」的种类菜单在 Tabbar 里（plus-direct-create/01，旧 tab-menu 回归）：
          开合状态是互斥集的 'add' 位（票 arch-deepening-2/04 起归
          usePopRegistry），落点归 CSS（锚加号正下方），外壳
          不管几何。页签「⋯」的弹层：空容器，这一页的连接段 portal 进来
          （PanelSlots.conn）。切到别的页签的弹层时容器不重挂（同一个节点），
          内容随槽位换主。 */}
      {popCurrent?.kind === 'conn' && (
        <div className="conn-pop" id="conn-pop" ref={setConnSlot} style={popStyle} />
      )}
      <section className="page-area">
        {current === null ? (
          problem !== null ? (
            <p className="problem">{problem}</p>
          ) : (
            <p className="problem">
              没有页面。点页签栏的加号新建一个，或启动 debug-port 时用 --ssh / --serial 开一个。
            </p>
          )
        ) : (
          // 页面都挂着（没选中的隐藏）：终端页看过的画面不因切标签而丢。
          // 槽位的 React key 用稳定 key：拖拽换位后组件不重挂——xterm 的
          // 画面跟着组件走（票 reorder-stable-identity/02），页面组件自己
          // 按 key 重指位置（同票）。
          pages.map((page) => (
            <div key={page.key} className="page-slot" hidden={page.key !== current}>
              {renderPage(page, page.key === current)}
            </div>
          ))
        )}
      </section>
      <footer className="statusbar">
        <span className={`status state-pill state-pill-${STATUS_PILL[status]}`}>
          {STATUS_TEXT[status]}
        </span>
        {status === 'disconnected' && (
          <button className="btn-ghost" onClick={() => window.location.reload()}>
            刷新
          </button>
        )}
        {/* 当前页的连接状态（2026-12-19 用户口径：常驻最下行，紧跟外壳↔内核
            的那颗——顺序先是内核、再是页签对应的连接，两类连接各说各的；页签
            与窗口标题都不再带状态）。皮走 .state-pill 同一份三态（点+文字）；
            已打开带目标（已打开 /dev/ttyUSB0），长目标串 CSS 截断、悬停全文。
            没有页面时不渲染（没有「这一页」可说）；状态跟当前选中的页走。 */}
        {currentPage && (
          <span
            className={`page-status state-pill state-pill-${currentPage.state}`}
            title={
              currentPage.target !== ''
                ? `${PAGE_STATUS_TEXT[currentPage.state]} ${currentPage.target}`
                : undefined
            }
          >
            {PAGE_STATUS_TEXT[currentPage.state]}
            {currentPage.target !== '' ? ` ${currentPage.target}` : ''}
          </span>
        )}
        {/* 临时提示（2026-12-19 用户口径：钉在最下行正中的固定槽位——左簇
            是两颗常驻连接药丸，正中只给「只显示一会」的提示）。异步进的
            界面，aria-live 让屏幕阅读器也听得到（web-design-guidelines 审查）。 */}
        {notice !== null && (
          <span aria-live="polite" className={`notice notice-${notice.tone}`}>
            {notice.text}
          </span>
        )}
        {/* 右簇容器（2026-12-19 用户口径）：待批 → 计数/清零 → 免问白名单 →
            AI 写 → 退出，整簇吃 auto 边距贴右端。成员全是条件渲染（收发页
            才有计数、有单据才有待批），推手挂容器上就不怕成员缺席——此前
            auto 在计数组上，终端页没有计数，右簇就瘪回左边。容器内间距照
            状态栏的 10px。 */}
        <div className="statusbar-right">
          {/* 一键化（票 01 评审）：框收起了单据还在挂——状态栏常驻待批提示，
              点击唤回审批框。 */}
          {approvalBox.approvals.length > 0 && !approvalBox.open && (
            <button
              className="approval-summon"
              onClick={() => approvalBox.summon()}
              aria-label={`唤起审批框，${approvalBox.approvals.length} 条待批`}
            >
              ⏳ {approvalBox.approvals.length} 条待批
            </button>
          )}
          {/* 收发计数回状态栏（票 config-popup/03；2026-12-19 用户口径定址：右簇、
              免问白名单左边——临时提示钉正中，计数理论上在它右边）。只显当前
              收发页的「收 N · 发 M」+ 清零，终端页（与没有页面）时整组不渲染
              ——不显示无意义的数字（spec story 37）。计数取核心既有
              rx_count/tx_count（轮询的页面清单带着来，通路零改动），清零走现有
              clear_counters。 */}
          {currentPage?.plugin === 'send_receive' && (
            <span className="counters">
              收 <span className="rx-count">{currentPage.rx_count}</span> · 发{' '}
              <span className="tx-count">{currentPage.tx_count}</span>
              <button
                className="clear-counters btn-ghost"
                disabled={currentPage.state !== 'open'}
                title="收发计数清零"
                onClick={clearCounters}
              >
                清零
              </button>
            </span>
          )}
          {/* 豁免白名单的独立入口（票 ai-write-waiting）：不再挂在审批框里——
              没有待批、总闸开着时也能查看与清理本会话授权过的豁免。开合的
              真相是互斥集的 'exemptions' 位（票 arch-deepening-2/04 起归
              registry，票 arch-deepening-2/05 起开关由 shell/useApprovals
              接线）；清单存核心，查询与清除的时机也在 module。 */}
          <div className="exemptions-standalone">
            <button
              className="btn-ghost approval-exemptions-toggle"
              onClick={() => approvalBox.toggleExemptions()}
              aria-expanded={approvalBox.exemptionsOpen}
              title="本会话内免审批的命令类别（重启清空）"
            >
              免问白名单（{approvalBox.exemptions.length}）
            </button>
            {approvalBox.exemptionsOpen && (
              <div className="exemptions-popover">
                <ExemptionsList classes={approvalBox.exemptions} onClear={approvalBox.clearExemption} />
              </div>
            )}
          </div>
          {/* 两个全局开关归一处（原在页签行）：AI 写是安全总闸，退出是全局
              操作，作用域都是整个应用，归状态栏。页签行只放页签。 */}
          {aiAllowed !== null && (
            <button
              className={`ai-toggle btn-ghost${aiAllowed ? '' : ' ai-toggle-blocked'}`}
              onClick={toggleAiWrite}
              aria-pressed={!aiAllowed}
              title="全局屏蔽 AI 对调试机的写操作（send 类工具）；只挡 AI，人的操作不受影响"
            >
              {aiAllowed ? 'AI 写：允许' : 'AI 写：已屏蔽'}
            </button>
          )}
          <button className="exit btn-ghost" onClick={() => setConfirmExit(true)}
                  title="退出 debug-port（会关闭所有页面和连接）">
            退出
          </button>
        </div>
      </footer>
      {confirmClose !== null && (
        <div className="confirm-backdrop">
          <div className="confirm" role="dialog" aria-modal="true" onKeyDown={trapFocus}>
            <p>该标签的连接尚未断开，确认关闭？</p>
            <div className="confirm-actions">
              {/* 打开即聚焦安全键（web-design-guidelines 审查）：危险操作
                  默认落在不破坏的那颗上（视觉次序不变）。 */}
              <button className="confirm-yes" onClick={() => closePage(confirmClose)}>
                确认
              </button>
              <button className="confirm-no" onClick={() => setConfirmClose(null)} autoFocus>
                取消
              </button>
            </div>
          </div>
        </div>
      )}
      {/* 审批框（票 ai-operation-modes/01）：AI 的写默认必问。挂着单据就画框，
          一屏一张、批完下一张。原文照抄（hex 标注 HEX），黑名单命中加红警示行。
          一键化（评审）：键盘 Enter 批、Esc 拒；框可收起，收起后状态栏
          的待批提示唤回。Tab 焦点圈禁与退出确认框同一套（ui-polish2/04）。 */}
      {approval !== undefined && approvalBox.open && (
        <div className="confirm-backdrop">
          {/* 打开即聚焦框体改为「焦点礼让」（票 approval-vs-typing/01，见上面
              的 effect）：焦点在终端上时框不抢——人敲的键继续进板子；焦点在
              别处时框照旧拿焦点，Enter/Esc 全局快捷键仍由聚焦的框体接（聚焦
              在三选按钮上任一颗都会让 Enter 双触发，聚焦框体最稳）。这里只
              挂 ref 与 Tab 圈禁；聚焦动作在 effect 里按焦点在哪决定。 */}
          <div
            ref={approvalDialogRef}
            className="confirm approval-dialog"
            role="dialog"
            aria-modal="true"
            aria-label="AI 写待审批"
            onKeyDown={trapFocus}
            tabIndex={-1}
          >
            {/* 目标页带标题（票 approval-follow-page/01）：框上原来的数字是
                页面 key，人读不出对应哪个页签——标题取外壳的页面清单，批前
                就对上号；清单里对不上号（批准前页面刚被关）退回裸序号兜底。
                HEX 写的标注保留：原文怎么读是批准的关键信息，标题替代的只是
                那个裸序号。 */}
            <p>
              写入页面：{pageOfKey(pages, approval.page)?.title ?? `第 ${approval.page} 页`}
              {approval.is_hex ? '（HEX）' : ''}：
            </p>
            <pre className="approval-text">{approval.text}</pre>
            {/* AI 申报的意图（票 ai-operation-modes/02）：有就显示，把盲批变知情批。 */}
            {approval.intent && <p className="approval-intent">🤖 意图：{approval.intent}</p>}
            {approval.danger !== null && <p className="approval-danger">{approval.danger}</p>}
            <p className="approval-hint">
              还有 {approvalBox.approvals.length - 1} 条待批（Enter 批准，Esc 拒绝）
            </p>
            {/* 「本次不再询问」（ui-polish3）：勾上后点允许即折算成 allow-class
                （折算归 shell/useApprovals 的 resolve——三条批准路一处折），
                但按钮文字保持「允许」不变（人工反馈：避免误读为全局永久放行）。
                class 亮在勾选文案上；新单据来到时回默认不勾。 */}
            <label className="approval-again">
              <input
                type="checkbox"
                checked={approvalBox.again}
                onChange={(event) => approvalBox.setAgain(event.target.checked)}
              />
              本次不再询问（「{approval.class}」类）
            </label>
            {/* 白名单格子已撤（approval-dialog-polish 人工反馈）：审批框只管
                「批不批这一条」，免问白名单只在状态栏右下角的独立入口。 */}
            <div className="confirm-actions">
              <button
                className="approval-allow-once btn-primary"
                onClick={() => approvalBox.resolve(approval, 'allow-once')}
              >
                允许
              </button>
              <button
                className="approval-deny"
                onClick={() => approvalBox.resolve(approval, 'deny')}
              >
                拒绝
              </button>
              {/* 暂不处理不表态：单据仍存核心，状态栏的待批提示唤回。 */}
              <button
                className="approval-collapse btn-ghost"
                onClick={() => approvalBox.collapse()}
                aria-label="暂不处理，稍后从状态栏的待批提示唤回"
                title="单据先挂着，稍后从状态栏的「N 条待批」唤回"
              >
                暂不处理
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmExit && (
        <div className="confirm-backdrop">
          <div className="confirm" role="dialog" aria-modal="true" onKeyDown={trapFocus}>
            <p>退出会关闭所有页面和连接，确认退出？</p>
            <div className="confirm-actions">
              <button className="confirm-yes confirm-danger" onClick={exit}>
                退出
              </button>
              <button className="confirm-no" onClick={() => setConfirmExit(false)} autoFocus>
                取消
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}

// 豁免白名单面板的本体（票 ai-write-waiting）：审批框里那一格与状态栏的独立
// 入口共用同一份清单画法——条目列表（单条清除、全部清除）。清单存核心，这里
// 只画；查询与清除的时机归 App（面板开着查一次，清完重查）。
function ExemptionsList({
  classes,
  onClear,
}: {
  classes: string[]
  onClear: (classToClear?: string) => void
}) {
  if (classes.length === 0) {
    return <p className="approval-exemptions-empty">暂无豁免条目</p>
  }
  return (
    <ul className="approval-exemptions-list">
      {classes.map((name) => (
        <li key={name}>
          <span className="approval-exemption-class">{name}</span>
          <button className="approval-exemption-clear" onClick={() => onClear(name)}>
            清除
          </button>
        </li>
      ))}
      <li>
        <button className="approval-exemptions-clear-all" onClick={() => onClear()}>
          全部清除
        </button>
      </li>
    </ul>
  )
}

// 审批框里那一格已撤（approval-dialog-polish）：ExemptionsBody 随审批框里的
// 白名单格子一并退场，清单画法 ExemptionsList 由状态栏独立入口继续用。
