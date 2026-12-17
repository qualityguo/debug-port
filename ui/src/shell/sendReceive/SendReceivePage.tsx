// 收发页（票 20/25）：连接区、接收区、发送区。界面只做两件事：显示状态、发送
// 操作意图（ADR 0002）——语义都在核心（分片合并、日志模式、HEX、校验、循环
// 发送），界面经 `connect`/`update_options`/`record`/`clear_counters`/
// `disconnect_client` 表达意图，显示日志的增量经 page_log 事件进来。
//
// 连接区的四种类型表单驱动 connect：类型、网络目标、串口全参数都进 connect
// 参数（票 25 的接口语义，核心按它换型/建连接）。发送框绑定页面状态（核心的
// send_text，票 25）：AI 经接口写的原文经轮询读回，界面不再靠 TX 行反推。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { PageInfo } from '../../generated/PageInfo'
import type { ListDirResult } from '../../generated/ListDirResult'
import type { RecordKind } from '../../generated/RecordKind'
import type { SendChecksum } from '../../generated/SendChecksum'
import type { Settings } from '../../generated/Settings'
import type { Window } from '../../generated/Window'
import type { CoreConnection } from '../../protocol/connection'
import { FileDialog } from '../FileDialog'
import { IntentStatus, type IntentEntry } from '../intentStatus'
import { usePageShell } from '../usePageShell'
import type { NoticeTone } from '../notice'
import type { PanelSlots } from '../configPanel'
import { tabSummaryText, connTypeLabel } from '../tabSummary'
import {
  BAUD_RATES,
  DATA_BITS,
  DEFAULT_BAUD,
  DEFAULT_DATA_BITS,
  DEFAULT_FLOW_CONTROL,
  DEFAULT_PARITY,
  DEFAULT_STOP_BITS,
  FLOW_CONTROL,
  PARITY,
  STOP_BITS,
} from '../serialOptions'
import {
  clampSplitter,
  DEFAULT_WRAP,
  escapeForCore,
  fileChipName,
  intervalOr,
  logChunkDirection,
  parsePort,
  receiveSendText,
  rememberHistory,
  serialConnectParams,
  serialScanNotice,
  splitLogColumns,
  splitRemote,
  splitterFromSettings,
  splitterToSettings,
  trimDisplay,
  wrapOptionForReady,
  createSettingsSaver,
  type SendBoxEcho,
  type SerialConnectForm,
  type SettingsSaver,
} from './logic'
import { emptyLogFeed, logFeedSeed, logFeedStep } from './logFeed'
import { EncodingSelect } from './EncodingSelect'
import { SplitLog } from './SplitLog'
import { usabilityOf, type ConnType as UsabilityConnType } from '../usability'

/** 连接三态的文案（照核心 PageInfo.state 的三个值）。 */
const STATE_TEXT: Record<string, string> = {
  closed: '已关闭',
  connecting: '连接中',
  open: '已打开',
}

/** 连接类型下拉的四个值（旧版 conn_type_combo 的四格）；界面标签在
 *  shell/tabSummary 的 connTypeLabel（页签摘要同源，票 config-popup/02）。 */
type ConnType = 'serial' | 'tcp-client' | 'tcp-server' | 'udp'

const CONN_TYPES: ConnType[] = ['serial', 'tcp-client', 'tcp-server', 'udp']

/** 自动换行间隔：默认 200 毫秒，范围 10..=3,600,000（附录 A.3）。 */
const WRAP_INTERVAL = { min: 10, max: 3_600_000, fallback: 200 }
/** 循环周期：默认 3000 毫秒（附录 C 第 4 条的行为修正），范围同上。 */
const LOOP_INTERVAL = { min: 10, max: 3_600_000, fallback: 3000 }
/** 显示文本上限（附录 A.3 的 MAX_TEXT_LEN），界面那份同样裁。 */
const MAX_TEXT_LEN = 2_000_000
/** 串口扫描的定时轮询节奏（旧版就是定时轮询，数值旧码查不到，按 2 秒落地）。 */
const SERIAL_SCAN_MS = 2000
/** 发送框内容同步进核心的节流：人打字不必每键一调。 */
const SEND_TEXT_SYNC_MS = 300

interface Props {
  page: PageInfo
  /** 地址 `#` 片段里的令牌，App 那里已经验过不是 null。 */
  token: string
  /** 这个页面是不是当前选中的：Ctrl+Enter 只作用当前页就看它。 */
  active: boolean
  /** 状态栏的临时提示（App 的 NoticeSlot，新提示顶掉旧的）。 */
  notify: (text: string, durationMs?: number, tone?: NoticeTone) => void
  /** 面板内容槽（票 config-popup/02）：undefined = 没给槽位（renderToString
   *  的单测环境，段落位内直渲染）；null = 本页不是当前页（面板挂的是别页的
   *  段落），不渲染；对象 = portal 进对应槽（只剩连接段——接收段的过渡承载
   *  随票 config-popup/03 撤出进数据日志卡头，发送段的过渡承载随票
   *  config-popup/05 撤出进数据发送卡头行）。 */
  panelSlots?: PanelSlots | null
}

interface SerialPort {
  port: string
  description: string | null
}

/** 设置快照只收发页用得到的键（评审 E：从生成的 Settings 派生，不再手抄一份）。
 *  window.splitter 可缺是读回形状的宽容（旧快照没有这键时也能落）。 */
type SettingsShape = Pick<Settings, 'net' | 'input'> & {
  window?: Partial<Pick<Window, 'splitter'>>
}

export function SendReceivePage({ page, token, active, notify, panelSlots }: Props) {
  // ---- 页面信息（核心所有，随 App 的轮询进来） ----
  const connected = page.state === 'open'

  // ---- 连接区的表单状态 ----
  const [connType, setConnType] = useState<ConnType>(() => asConnType(page.conn_type))
  // 可用性（票 ui-availability/02）：判定收口在 usabilityOf（票 01 的纯函数模块），
  // 页面只消费判定结果挂 disabled，不在组件里手写条件。
  const usability = usabilityOf(page.state, asUsabilityConnType(connType))
  const [device, setDevice] = useState('')
  const [serialParams, setSerialParams] = useState<SerialConnectForm>({
    baud: DEFAULT_BAUD,
    dataBits: DEFAULT_DATA_BITS,
    stopBits: DEFAULT_STOP_BITS,
    parity: DEFAULT_PARITY,
    flowControl: DEFAULT_FLOW_CONTROL,
  })
  const [remoteHost, setRemoteHost] = useState('')
  const [port, setPort] = useState('')
  const [udpRemote, setUdpRemote] = useState('')
  const [listenAddr, setListenAddr] = useState('')
  const [serialPorts, setSerialPorts] = useState<SerialPort[]>([])
  const [addresses, setAddresses] = useState<string[]>([])

  // ---- 接收区 ----
  const [receiveText, setReceiveText] = useState('')
  // 收发分区显示（票 config-popup/04，「⋯」弹层里的开关）：开 = 数据日志并排
  // 拆「收」「发」两栏，关 = 现状单栏混合（默认）。核心只存选项值
  // （rx_tx_split，ADR 0002 的配置值归核心），过滤显示归外壳——两栏内容是
  // 同一条 page_log 流按方向折算滤出来的两份，始终维护（开关即时生效）。
  const [split, setSplit] = useState(false)
  // 两栏各自的内容（增量按方向折算进来，log 快照对账时整段重拆）。
  const [rxLog, setRxLog] = useState('')
  const [txLog, setTxLog] = useState('')
  const rxPaneRef = useRef<HTMLTextAreaElement | null>(null)
  const txPaneRef = useRef<HTMLTextAreaElement | null>(null)
  const [hex, setHex] = useState(false)
  const [logMode, setLogMode] = useState(true)
  // 自动换行默认勾选（票 sr-relayout/03，照预览定稿；核心 wrap 键语义原样，
  // 默认值由界面初始 state 落）。
  const [wrap, setWrap] = useState(DEFAULT_WRAP)
  // ready 同步用的现读窗口（review 修复）：勾选随人操作翻新，ready 落核心的
  // 一直是此刻界面的值——ready 闭包只随连接生命周期重建，可能落后于最新勾选。
  const wrapRef = useRef(DEFAULT_WRAP)
  // 自动换行间隔（review 修复钉单位）：值始终是「毫秒的字符串形」——输入框
  // 中转、落核心的键是 wrap_interval_ms、设置快照 input.wrap_interval 与启动
  // 回读全是毫秒数字的字符串，不再只靠 tooltip 背书。
  const [wrapInterval, setWrapInterval] = useState('200')
  const [paused, setPaused] = useState(false)
  const [locked, setLocked] = useState(false)
  const [rxCharset, setRxCharset] = useState('gbk')
  const [recordOn, setRecordOn] = useState(false)
  /** 类型选择弹窗开着没有（旧版 send_receive.py：勾「记录」先弹这个）。 */
  const [kindDialog, setKindDialog] = useState(false)
  /** 弹窗里选下的类型，进文件对话框后用它开记录。 */
  const [pendingKind, setPendingKind] = useState<RecordKind>('log')
  const receiveRef = useRef<HTMLTextAreaElement | null>(null)

  // ---- 发送区 ----
  const [sendText, setSendText] = useState('')
  const [sendHex, setSendHex] = useState(false)
  const [sendEscape, setSendEscape] = useState(false)
  // 数据源的初始值直接取页面状态（票 config-popup/05：卡头图标与小片的首帧
  // 就要如实——刷新后核心还开着数据源时图标得亮、小片得在场）；随后的沿上
  // 对齐仍走下面的 effect（票 26 的语义不变）。
  const [sendFile, setSendFile] = useState(page.send_file)
  const [sendNewline, setSendNewline] = useState(false)
  const [checksum, setChecksum] = useState<SendChecksum>('off')
  const [autosend, setAutosend] = useState(false)
  const [autosendInterval, setAutosendInterval] = useState('3000')
  // 定时发送弹层的开合（票 config-popup/05）：纯视图态（弹层常驻 DOM、hidden
  // 管显隐），收起机制照面板的点外/Esc。
  const [autosendOpen, setAutosendOpen] = useState(false)
  const [txCharset, setTxCharset] = useState('gbk')
  const sendRef = useRef<HTMLTextAreaElement | null>(null)
  const sendTextRef = useRef('')
  /** 发送框的读回观察（票 25）：框内容、观察到的核心值、在路上的同步。 */
  const echoRef = useRef<SendBoxEcho>({ box: '', known: '', pending: null })

  // ---- 右键菜单 ----
  // `el` 是点出菜单的那块文本域（票 config-popup/04）：全选选中它——分栏后
  // 菜单可以开在「收」「发」任意一栏上。
  const [menu, setMenu] = useState<{
    x: number
    y: number
    target: 'rx' | 'tx'
    el: HTMLTextAreaElement
  } | null>(null)

  // ---- 「⋯」弹层（票 config-popup/03）：自动换行 + 周期（接收设置组的迁居，
  //  面板的过渡承载撤出）；收发分区显示的位留出（功能归票 04）。开合照面板的
  //  收起机制（外壳 pointerdown 外点 + Esc），一次只开一个——弹层就这一份状态。 ----
  const [moreOpen, setMoreOpen] = useState(false)
  useEffect(() => {
    if (!moreOpen) {
      return
    }
    const close = (event: PointerEvent) => {
      const target = event.target as Element | null
      // 锚点（⋯ 按钮与弹层本体）上的按下不算外点：弹层里的输入、勾选不误关
      // （面板同款语义，config-popup/01）。
      if (target?.closest('.sr-more-anchor') === null) {
        setMoreOpen(false)
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMoreOpen(false)
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [moreOpen])

  // ---- 分隔条（票 23）：接收区/发送区之间的高度，全局一份记忆 ----
  // null 是没调过（接收区吃掉剩下的空间，照旧布局）；存了就按像素钉住。
  const [recvHeight, setRecvHeight] = useState<number | null>(null)
  const recvHeightRef = useRef<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null)
  const pageRootRef = useRef<HTMLDivElement | null>(null)
  const receiveAreaRef = useRef<HTMLElement | null>(null)
  const sendAreaRef = useRef<HTMLElement | null>(null)
  const applyRecvHeight = (height: number) => {
    recvHeightRef.current = height
    setRecvHeight(height)
  }

  // ---- 设置快照：惰性建在 state 里（echoHighlight 同款写法，react-hooks/refs
  // 不许渲染期摸 ref）；定义挪到 call 之后（回调闭着它）。 ----
  const [hostHistory, setHostHistory] = useState<string[]>([])
  const [udpHistory, setUdpHistory] = useState<string[]>([])

  // ---- 显示日志的接续：播种状态（logFeed，纯逻辑在 logFeed.ts）、自己连接的句柄 ----
  const logRef = useRef(emptyLogFeed())
  // 身份只认稳定 key（票 reorder-stable-identity/02）：App 的槽位 React key 已按
  // key，换位时组件不重挂，key 终生不变；位置引用（gui:N 与流帧页号）现查现用，
  // 跟着最新清单走，任何地方不存位置号。接线骨架（连接生命周期、watchPage、
  // pages_changed→follow、page_log 认领）收拢在 usePageShell（票 arch-deepening/02），
  // 换位重指的公共部分收拢在 usePageFollow（评审修复）：按 key 认领、同一条连接
  // 重指 watchPage（流帧照旧认领下来防堆积，偏移连续）。显示日志不必重播种——
  // 换位窗口里被页号过滤掉的增量会以 seq 缺口现形，对账路（log 快照重来）自己
  // 接上，logFeed.test.ts 钉住这条。
  // 意图状态行（票 sr-relayout/01）：终端页的机制照搬——ai_input 带意图才动，
  // 聚合逻辑在 IntentStatus（纯逻辑可 vitest）；这里存快照供渲染，点开看近期
  // 带意图的命令。收发页的事件路同一条（usePageShell 的 onPageEvent 按帧页号
  // 认领，页内按 event 分流），与 page_log 的日志接续互不干扰。
  const intent = useRef(new IntentStatus())
  const [intentView, setIntentView] = useState<{
    active: string | null
    entries: readonly IntentEntry[]
  }>({ active: null, entries: [] })
  const [intentOpen, setIntentOpen] = useState(false)
  const connectionRef = useRef<CoreConnection | null>(null)
  // ---- 接收区追加的批量 flush（ui-polish2/06）：page_log 一帧一拼 2MB 字符串
  // 在高吞吐下是每秒几十次的大复制——增量先攒进缓冲，按 rAF 一帧一 flush，
  // trimDisplay 只在 flush 时做一次。「暂停显示」的丢弃路在核心侧，flush 不受
  // 影响；「锁定」只管滚动。票 config-popup/04 起同一批增量按方向折算（块认
  // TX 行前缀，logChunkDirection）分进「收」「发」两栏的缓冲，flush 一并落。 ----
  const pendingAppendRef = useRef('')
  const pendingRxRef = useRef('')
  const pendingTxRef = useRef('')
  const flushTimerRef = useRef<number | null>(null)
  const flushAppend = () => {
    flushTimerRef.current = null
    const chunk = pendingAppendRef.current
    if (chunk === '') {
      return
    }
    const rx = pendingRxRef.current
    const tx = pendingTxRef.current
    pendingAppendRef.current = ''
    pendingRxRef.current = ''
    pendingTxRef.current = ''
    setReceiveText((prev) => trimDisplay(prev + chunk, MAX_TEXT_LEN))
    if (rx !== '') {
      setRxLog((prev) => trimDisplay(prev + rx, MAX_TEXT_LEN))
    }
    if (tx !== '') {
      setTxLog((prev) => trimDisplay(prev + tx, MAX_TEXT_LEN))
    }
  }
  const applyAppend = (text: string) => {
    pendingAppendRef.current += text
    if (logChunkDirection(text) === 'tx') {
      pendingTxRef.current += text
    } else {
      pendingRxRef.current += text
    }
    if (flushTimerRef.current === null) {
      flushTimerRef.current = requestAnimationFrame(flushAppend)
    }
  }
  /** 丢弃攒着的半截（对账重来前、卸载时）：种子盖住它之前的一切增量。 */
  const dropPendingAppend = () => {
    pendingAppendRef.current = ''
    pendingRxRef.current = ''
    pendingTxRef.current = ''
    if (flushTimerRef.current !== null) {
      cancelAnimationFrame(flushTimerRef.current)
      flushTimerRef.current = null
    }
  }
  /** 对账重来（wire/events.rs 的约定）：log 快照盖住它之前的一切增量。 */
  const resync = async () => {
    const connection = connectionRef.current
    if (connection === null) {
      return
    }
    // 页参数现查现用（票 reorder-stable-identity/02）：换位后 log 认的是
    // key 此刻的位置引用。
    const answer = await connection.call('log', { page: pageId() })
    if (!answer.ok) {
      // 一次性重试：seed 失败多半是连接刚断，轮询那边会如实亮出来。
      return
    }
    const result = answer.result as { text?: string } | null
    dropPendingAppend()
    const text = trimDisplay(result?.text ?? '', MAX_TEXT_LEN)
    setReceiveText(text)
    // 两栏是同一段快照按行重拆的（splitLogColumns，纯逻辑在 logic.ts，票
    // config-popup/04）：种子盖住单栏混合的同时也盖住两栏。
    const columns = splitLogColumns(text)
    setRxLog(columns.rx)
    setTxLog(columns.tx)
    // 种子（log 的快照）盖住它之前的一切增量：快照的回答在核心那一侧排在
    // 它盖住的事件后头（同一条套接字按序到达），缓冲里的整段丢弃、序号取
    // 最大（规则在 logFeed.ts，测试钉着）。
    logFeedSeed(logRef.current)
  }
  const { pageId } = usePageShell({
    page,
    token,
    connectionRef,
    // page_log 事件已由骨架按帧页号认领（别的页的不认，页号跟着换位重指翻新）；
    // 序号有缺口就对账重来。
    onPageEvent: (event) => {
      if (event.event === 'ai_input') {
        // 意图行（票 sr-relayout/01）：带意图才动状态行，缺的保持上一条；
        // ai_input 事件已由骨架按帧页号认领（别的页的不认）。
        intent.current.follow(event)
        setIntentView({ active: intent.current.active, entries: intent.current.entries })
        return
      }
      if (event.event !== 'page_log') {
        return
      }
      const step = logFeedStep(logRef.current, event)
      if (step.kind === 'append') {
        applyAppend(step.text)
        return
      }
      if (step.kind === 'resync') {
        void resync()
      }
    },
    ready: () => {
      // 自动换行（票 sr-relayout/03；review 修复）：ready 这拍以界面当前 state
      // 同步核心（wrapOptionForReady，wrapRef 现读）。原先无条件落 wrap:true，
      // 用户取消勾选后重连会被强改回勾选——违反 spec story 19「重布局不改变
      // 任何接口语义」；现在首启落默认勾选、取消后重连不被重置。
      void updateOptions({ wrap: wrapOptionForReady(wrapRef.current) })
      void resync()
      // 节流器里攒着的发送框同步别再往已关的连接上打。
      return () => {
        if (sendSyncTimer.current !== null) {
          clearTimeout(sendSyncTimer.current)
          sendSyncTimer.current = null
        }
        dropPendingAppend()
      }
    },
  })

  const call = useCallback(
    async (method: string, params: unknown): Promise<{ ok: boolean; error: string | null; result: unknown }> => {
      const connection = connectionRef.current
      if (connection === null) {
        return { ok: false, error: '页面的连接还没开', result: null }
      }
      const answer = await connection.call(method, params as never)
      return { ok: answer.ok, error: answer.error, result: answer.result }
    },
    [],
  )

  // ---- 设置快照（get_settings 的回答；写回用全量，写回的回答再当新快照）。
  // 读改写收口到 saver（票 1）：并发写串行排队、快照缺席现读、陈旧播种不采纳。
  // 惰性建在 state 里（ui/src/shell/echoHighlight 同款）：一次建好不再动。
  // 规则误报豁免：初始化器只造闭包，connectionRef 的读取都在闭包被异步调用
  // 的那拍（事件处理器/效果里），渲染期不碰 ref。 ----
  // eslint-disable-next-line react-hooks/refs -- 初始化器不读 ref，见上
  const [settings] = useState<SettingsSaver<SettingsShape>>(() =>
    createSettingsSaver<SettingsShape>(
      async () => {
        const answer = await call('get_settings', {})
        if (!answer.ok) {
          throw new Error('get_settings 失败')
        }
        const value = (answer.result as { settings?: SettingsShape } | null)?.settings
        if (value === undefined) {
          throw new Error('get_settings 没带全量')
        }
        return value
      },
      async (draft) => {
        const answer = await call('set_settings', { settings: draft })
        if (!answer.ok) {
          throw new Error('set_settings 失败')
        }
        const result = (answer.result as { settings?: SettingsShape } | null)?.settings
        return result ?? draft
      },
    ),
  )

  /** 选项更新：错误如实送状态栏（旧版弹窗的提示都在核心的错误文案里）。 */
  const updateOptions = useCallback(
    async (patch: Record<string, unknown>): Promise<boolean> => {
      const answer = await call('update_options', { page: page.id, ...patch })
      if (!answer.ok && answer.error !== null) {
        notify(answer.error, undefined, 'danger')
      }
      return answer.ok
    },
    [call, notify, page.id],
  )

  // ---- 发送框：人打字经节流同步进核心（循环发送按核心那份发）；核心那份变了
  // （AI 经接口写，票 25 的读回）经轮询的 page.send_text 跟过来。 ----
  const sendSyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** 只动框，不同步核心（页面状态读回用：观察值一起翻新）。 */
  const setSendBox = useCallback((text: string) => {
    setSendText(text)
    sendTextRef.current = text
  }, [])
  const syncSendBox = useCallback(
    (text: string) => {
      setSendBox(text)
      echoRef.current = { ...echoRef.current, pending: text }
      if (sendSyncTimer.current !== null) {
        clearTimeout(sendSyncTimer.current)
      }
      sendSyncTimer.current = setTimeout(() => {
        sendSyncTimer.current = null
        void (async () => {
          const answer = await call('update_options', {
            page: page.id,
            send_text: sendTextRef.current,
          })
          if (answer.ok) {
            // 回答是改完之后的页面信息：观察值翻新，随后的轮询就是回声，不再动框。
            const result = answer.result as { send_text?: string } | null
            echoRef.current = {
              box: sendTextRef.current,
              known: result?.send_text ?? sendTextRef.current,
              pending: null,
            }
          } else {
            // 没写进去：核心还持着旧值（观察值不动），在路上的记号摘掉。
            echoRef.current = { ...echoRef.current, pending: null }
          }
        })()
      }, SEND_TEXT_SYNC_MS)
    },
    [call, page.id, setSendBox],
  )

  // ---- 页面状态读回（票 25）：核心的发送框被别人（AI）写了，界面的框跟着走。 ----
  useEffect(() => {
    const next = receiveSendText(echoRef.current, page.send_text)
    if (next === echoRef.current) {
      // 自家同步在路上或自家回声：不跟。注意不能拿 next.box 回写输入框——
      // 被忽略时 next 是旧观察（box 可能还是打字前的值），回写会把刚敲的字清掉。
      return
    }
    echoRef.current = next
    setSendBox(next.box)
  }, [page.send_text, setSendBox])

  // ---- 设置：启动读一次播种表单，改了写回 set_settings（历史类记忆的通路） ----
  useEffect(() => {
    let alive = true
    const load = async () => {
      const answer = await call('get_settings', {})
      if (!alive || !answer.ok) {
        return
      }
      const loaded = answer.result as { settings?: SettingsShape } | null
      const value = loaded?.settings
      if (value === undefined) {
        return
      }
      settings.adopt(value)
      setHostHistory(value.net.remote_hosts ?? [])
      setUdpHistory(value.net.udp_remotes ?? [])
      if (value.net.port !== '') {
        setPort(value.net.port)
      }
      if (value.input.wrap_interval !== '') {
        setWrapInterval(value.input.wrap_interval)
      }
      if (value.input.loop_interval !== '') {
        setAutosendInterval(value.input.loop_interval)
      }
      // 分隔条（票 23）：所有收发页共用 window/splitter 的最后一份，页面起来就落。
      const stored = splitterFromSettings(value.window?.splitter)
      if (stored !== null) {
        applyRecvHeight(stored.recv)
      }
    }
    load()
    return () => {
      alive = false
    }
  }, [call, settings])

  const saveSettings = useCallback(
    (mutate: (value: SettingsShape) => void) =>
      // 票 1：读改写收口到 saver——并发写串行排队，快照缺席现读现写（不再跳过）。
      // 失败静默吞掉与旧实现一致（save 不弹错，历史下次改动再带上）。
      settings.save(mutate).catch(() => {}),
    [settings],
  )

  // ---- 分隔条（票 23）：拖动与记忆 ----
  // 拖完存一份全新的读改写（get_settings → 改 window.splitter → set_settings），
  // 不走 settings.current 的快照——外壳的 tabs 写回随时可能动过全量，陈旧快照
  // 会把别的键顶回去。窗口 resizing 到一半的量法：move 里现量容器。
  const saveSplitter = useCallback(async () => {
    const recv = recvHeightRef.current
    const sendRect = sendAreaRef.current?.getBoundingClientRect()
    if (recv === null || sendRect === undefined) {
      return
    }
    // 现读现写（saveFresh，票 23 起的语义；票 1 起与别的写回串行排队）。
    await settings
      .saveFresh((draft) => {
        draft.window = { ...draft.window, splitter: splitterToSettings(recv, sendRect.height) }
      })
      .catch(() => {})
  }, [settings])

  const onSplitterDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const area = receiveAreaRef.current
    if (area === null) {
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = {
      startY: event.clientY,
      startHeight: area.getBoundingClientRect().height,
    }
    setDragging(true)
  }

  const onSplitterMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (drag === null) {
      return
    }
    const containerHeight = pageRootRef.current?.getBoundingClientRect().height ?? 0
    applyRecvHeight(
      clampSplitter(drag.startHeight + (event.clientY - drag.startY), containerHeight),
    )
  }

  const onSplitterUp = () => {
    if (dragRef.current === null) {
      return
    }
    dragRef.current = null
    setDragging(false)
    void saveSplitter()
  }

  // 所有页面共用最后调的那一次（票 23）：别的页面调过分隔条，这条页面的设置快照
  // 还是旧的——被选中时重读一遍，落最新的那份位置。只在「没选中 → 选中」的沿上
  // 读，不跟正在拖的把手打架。
  const lastActive = useRef(active)
  useEffect(() => {
    if (lastActive.current === active) {
      return
    }
    lastActive.current = active
    if (!active) {
      return
    }
    const load = async () => {
      const answer = await call('get_settings', {})
      if (!answer.ok) {
        return
      }
      const value = (answer.result as { settings?: SettingsShape } | null)?.settings
      if (value === undefined) {
        return
      }
      // 只播种不回退（票 1）：此刻的读可能比刚落盘的写旧，别拿它盖快照。
      settings.adopt(value)
      const stored = splitterFromSettings(value.window?.splitter)
      if (stored !== null && recvHeightRef.current !== stored.recv) {
        applyRecvHeight(stored.recv)
      }
    }
    void load()
  }, [active, call, settings])

  // ---- 串口扫描（票 sr-side-groups/02 起喂原生下拉）：进串口模式先扫一遍、
  //  之后定时轮询（SERIAL_SCAN_MS）；数量变化送状态栏。终端页的「聚焦才扫」
  //  不照搬——这里常驻轮询，下拉的清单至多落后一个周期。 ----
  const scannedCount = useRef<number | null>(null)
  const scanSerial = useCallback(async () => {
    const answer = await call('list_serial_ports', {})
    if (!answer.ok) {
      return
    }
    const result = answer.result as { ports?: SerialPort[] } | null
    const ports = result?.ports ?? []
    setSerialPorts(ports)
    const notice = serialScanNotice(scannedCount.current, ports.length)
    scannedCount.current = ports.length
    if (notice !== null) {
      notify(notice)
    }
  }, [call, notify])

  useEffect(() => {
    if (connType !== 'serial') {
      return
    }
    // 启动时先扫一遍（清单要求）。setState 在 WebSocket 回答回来的异步回调里，
    // 不是同步级联渲染；规则的静态分析够不到那么远，这里明示豁免。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void scanSerial()
    const timer = setInterval(scanSerial, SERIAL_SCAN_MS)
    return () => clearInterval(timer)
  }, [connType, scanSerial])

  // ---- TCP Server 的本机地址：进这个表单时枚举一次 ----
  useEffect(() => {
    if (connType !== 'tcp-server') {
      return
    }
    const load = async () => {
      const answer = await call('list_addresses', {})
      if (!answer.ok) {
        return
      }
      const result = answer.result as { addresses?: string[] } | null
      const list = result?.addresses ?? []
      setAddresses(list)
      setListenAddr((prev) => (prev === '' ? (list[0] ?? '') : prev))
    }
    load()
  }, [connType, call])

  // ---- 连接断开的界面侧弹回：循环发送的勾随核心一起停 ----
  const prevState = useRef(page.state)
  useEffect(() => {
    if (prevState.current === 'open' && page.state === 'closed') {
      setAutosend(false)
      if (page.reason !== null && page.reason !== undefined && page.reason !== '') {
        notify(`连接已断开：${page.reason}`, undefined, 'danger')
      }
    }
    prevState.current = page.state
  }, [page.state, page.reason, notify])

  // ---- 连接开关（旧版 toggle_port） ----
  const toggleConnection = async () => {
    if (connected || page.state === 'connecting') {
      const answer = await call('connect', { page: page.id, open: false })
      if (answer.ok) {
        notify('连接已关闭', undefined, 'ok')
      } else if (answer.error !== null) {
        notify(answer.error, undefined, 'danger')
      }
      return
    }
    // 打开之前先拦非法输入（「非法端口被拦」，拦下的不发请求）。串口没有端口
    // 输入；波特率自票 03 起是下拉框（选项表本就全合法），文本校验的拦截路
    // 随自由文本框一起退场。UDP 的端口是本机 bind 口（双地址模型：远程主机
    // 栏只管发往哪儿，发送时才拦）。
    const host = remoteHost
    let portValue = 0
    if (connType !== 'serial') {
      const parsed = parsePort(port)
      if (parsed === null) {
        notify('端口非法：端口必须是 1..65535 的整数', undefined, 'danger')
        return
      }
      portValue = parsed
    }
    // 记忆写回：主机进历史（≤8 条）、端口记着，下次启动表单还是它们。
    // 端口是网络三型的输入（串口没有端口）；UDP 的远程主机历史照旧写回
    // （≤8 条），它不再是连接目标，但「填了记住」的旧行为保留。
    void saveSettings((value) => {
      if (connType !== 'serial') {
        value.net.port = String(portValue)
      }
      if (connType === 'tcp-client' && host !== '') {
        value.net.remote_hosts = rememberHistory(value.net.remote_hosts, host)
        setHostHistory(value.net.remote_hosts)
      }
      if (connType === 'udp' && udpRemote !== '') {
        value.net.udp_remotes = rememberHistory(value.net.udp_remotes, udpRemote)
        setUdpHistory(value.net.udp_remotes)
      }
    })
    // 类型与参数照表单进 connect（票 25 的接口语义）：核心按 conn_type 换型
    // （换了型旧连接断）、按串口参数建连接、按 host/port 填网络目标。UDP 的
    // host/port 是本机 bind 地址（核心 open_udp 绑定成功即建立）。
    const params: Record<string, unknown> = { page: page.id, conn_type: connType, open: true }
    if (connType === 'serial') {
      if (device !== '') {
        params.device = device
      }
      // 五样参数照表单进 connect（票 25）：数值类的换数在 serialConnectParams。
      Object.assign(params, serialConnectParams(serialParams))
    } else {
      params.host = connType === 'tcp-client' ? remoteHost : listenAddr
      params.port = portValue
    }
    const answer = await call('connect', params)
    if (answer.ok) {
      // 回答是切完之后的页面信息：串口这类打开即建立的，此刻就已打开。
      const info = answer.result as { state?: string } | null
      notify(
        info?.state === 'open' ? `已连接 ${describeTarget()}` : `正在打开 ${describeTarget()}`,
        undefined,
        info?.state === 'open' ? 'ok' : 'warn',
      )
      // UDP 的发送目标同步给核心（页面状态随连接建，重开后得重推；人接着在
      // 远程主机栏改就随 onChange 推）。
      if (connType === 'udp') {
        void updateOptions({ udp_remote: udpRemote })
      }
    } else if (answer.error !== null) {
      notify(answer.error, undefined, 'danger')
    }
  }

  const describeTarget = (): string => {
    switch (connType) {
      case 'serial':
        return device === '' ? '串口' : device
      case 'tcp-client':
        return `${remoteHost}:${port}`
      case 'tcp-server':
        return `${listenAddr}:${port}`
      case 'udp':
        return `绑定 ${listenAddr}:${port}`
    }
  }

  // ---- 发送（人点按钮 / Ctrl+Enter）：与人工点击同一条接口路（send 命令） ----
  const doSend = async () => {
    // UDP 先拦发送目标（双地址模型：远程主机栏只管发往哪儿；核心侧也会权威拦一遍）。
    if (connType === 'udp' && splitRemote(udpRemote) === null) {
      notify('远程主机要填成 IP:端口', undefined, 'danger')
      return
    }
    const text = sendTextRef.current
    const params: Record<string, unknown> = {
      page: page.id,
      text: sendHex ? null : escapeForCore(text, sendEscape),
      hex: sendHex ? text : null,
      append_newline: sendNewline,
    }
    const answer = await call('send', params)
    if (!answer.ok) {
      if (answer.error !== null) {
        notify(answer.error, undefined, 'danger')
      }
      return
    }
    // 观察值翻新成这次发给核心的那份：随后的轮询是回声，不动框。HEX 发送核心
    // 回填显示格式，轮询会把框对齐成显示格式（与接口语义一致）。
    echoRef.current = { ...echoRef.current, known: String(params.text ?? params.hex ?? text) }
    const result = answer.result as { sent?: number } | null
    notify(`已发送 ${result?.sent ?? 0} 字节`, undefined, 'ok')
    // UDP 的远程主机历史照旧版记在发送这一拍（发送成功 = 这个目标用过）。
    if (connType === 'udp' && udpRemote !== '') {
      void saveSettings((value) => {
        value.net.udp_remotes = rememberHistory(value.net.udp_remotes, udpRemote)
        setUdpHistory(value.net.udp_remotes)
      })
    }
  }

  // ---- 循环发送（票 ui-availability/02）：开关随操作区置灰，「未连接勾选弹回
  //  提示」的守卫随真 disabled 退场（spec 决定 2）。 ----
  const toggleAutosend = async (on: boolean) => {
    setAutosend(on)
    await updateOptions({ autosend: on })
  }

  // ---- 文件选择对话框（票 22）：'source' = 数据源在挑文件，'record' = 记录在挑 ----
  const [fileDialog, setFileDialog] = useState<null | 'record' | 'source'>(null)

  /** 列目录的通路：对话框用页面自己的连接调 list_dir（ADR 0005）。 */
  const listDir = useCallback(async (path?: string): Promise<ListDirResult> => {
    const answer = await call('list_dir', { path: path ?? null })
    if (!answer.ok) {
      throw new Error(answer.error ?? '列目录失败')
    }
    return answer.result as ListDirResult
  }, [call])

  // ---- 文件数据源：图标点击先开对话框挑文件（票 22 的流程；票 config-popup/05
  //  起入口是卡头图标、「×」小片走取消）；取消 = 连路径一起清（旧
  //  on_send_file_toggled(False) 的语义，send_file_path: '' 让核心两份状态
  //  同步清掉）。保存 = select_path 存进核心，再开数据源。勾着开对话框：保存
  //  成功才点亮，取消就还是没选（界面状态和实际一致）。 ----
  const toggleSendFile = (on: boolean) => {
    if (!on) {
      setSendFile(false)
      void updateOptions({ send_file_path: '', send_file_source: false })
      return
    }
    setFileDialog('source')
  }

  const pickSourceFile = async (path: string) => {
    setFileDialog(null)
    await call('select_path', { page: page.id, path })
    const ok = await updateOptions({ send_file_source: true })
    setSendFile(ok)
  }

  const cancelSourceFile = () => {
    // 取消选择：什么都不选，勾保持没勾上（路径留在核心不动——记录可能用着）。
    setFileDialog(null)
  }

  // 核心那头的选中路径被清（AI 经 update_options 给空路径、或别的入口
  // select_path 空串）时数据源的勾跟着取消——路径与数据源是同一份状态的双向
  // 同步（票 15 的语义）。只在「从有到无」的变化沿上取消：路径本来就没有不算。
  // setState 挪到微任务里（效果里同步 setState 会级联渲染，lint 也拦）。
  const lastPath = useRef<string | null | undefined>(page.selected_path)
  useEffect(() => {
    const previous = lastPath.current
    lastPath.current = page.selected_path
    if (previous != null && page.selected_path == null) {
      void Promise.resolve().then(() => setSendFile(false))
    }
  }, [page.selected_path])

  // 记录与数据源的勾选框绑定页面状态（票 26，性质同票 25 的 send_text）：
  // 核心报的就是勾选框的值——外壳刷新后核心还开着记录/数据源时勾选框如实，
  // 不再说「没勾」。只在页面状态变化的沿上对齐，流程里的乐观更新（对话框
  // 保存后才勾上、失败弹回）不受影响：轮询值反映的已是操作后的真相。
  useEffect(() => {
    void Promise.resolve().then(() => setRecordOn(page.recording))
  }, [page.recording])
  useEffect(() => {
    void Promise.resolve().then(() => setSendFile(page.send_file))
  }, [page.send_file])

  // ---- 记录：勾选先弹类型选择（旧版 on_record_toggled 的弹窗语义：数据文件/
  // 日志文件两个按钮），选完进文件对话框挑位置；保存 = select_path 存进核心再
  // 开记录。取消选择（类型弹窗或文件对话框）则「记录」自动取消勾选——界面状态
  // 和实际一致；再勾选重新选。路径留在核心不动（数据源可能还用着它）。
  const toggleRecord = (on: boolean) => {
    if (!on) {
      setRecordOn(false)
      void call('record', { page: page.id, on: false }).then(() => notify('记录已停止', undefined, 'ok'))
      return
    }
    setKindDialog(true)
  }

  const chooseRecordKind = (kind: RecordKind) => {
    setPendingKind(kind)
    setKindDialog(false)
    setFileDialog('record')
  }

  const cancelRecordKind = () => {
    setKindDialog(false)
  }

  const pickRecordFile = async (path: string) => {
    setFileDialog(null)
    await call('select_path', { page: page.id, path })
    const answer = await call('record', { page: page.id, on: true, kind: pendingKind })
    if (!answer.ok) {
      setRecordOn(false)
      notify(answer.error ?? '记录没开成', undefined, 'danger')
      return
    }
    setRecordOn(true)
    notify(`记录中：${path}`, undefined, 'ok')
  }

  const cancelRecordFile = () => {
    setFileDialog(null)
  }

  // ---- TCP Server 客户端栏：选一个或「全部」断开；断不存在的对端核心不出错 ----
  const [selectedClient, setSelectedClient] = useState('__all__')
  const disconnectClient = async () => {
    const peer = selectedClient === '__all__' ? '' : selectedClient
    const answer = await call('disconnect_client', { page: page.id, peer })
    if (answer.ok) {
      notify(peer === '' ? '已断开全部客户端' : `已断开 ${peer}`, undefined, 'ok')
    } else if (answer.error !== null) {
      notify(answer.error, undefined, 'danger')
    }
  }

  // ---- 间隔输入落定：非法回默认且输入框 visibly 回去（旧版的行为） ----
  const settleInterval = (which: 'wrap' | 'loop') => {
    if (which === 'wrap') {
      const value = intervalOr(wrapInterval, WRAP_INTERVAL)
      setWrapInterval(String(value))
      void updateOptions({ wrap_interval_ms: value })
      void saveSettings((draft) => {
        draft.input.wrap_interval = String(value)
      })
    } else {
      const value = intervalOr(autosendInterval, LOOP_INTERVAL)
      setAutosendInterval(String(value))
      void updateOptions({ autosend_interval_ms: value })
      void saveSettings((draft) => {
        draft.input.loop_interval = String(value)
      })
    }
  }

  // ---- 显示跟着新内容滚底，锁定（不自动滚底）时不拽。票 config-popup/04：
  //  两栏各自滚动的语义与整栏一致——整栏/两栏谁在场谁滚，锁定都拦。 ----
  useEffect(() => {
    const el = receiveRef.current
    if (el === null || locked) {
      return
    }
    el.scrollTop = el.scrollHeight
  }, [receiveText, locked, split])
  useEffect(() => {
    for (const el of [rxPaneRef.current, txPaneRef.current]) {
      if (el !== null && !locked) {
        el.scrollTop = el.scrollHeight
      }
    }
  }, [rxLog, txLog, locked, split])

  // ---- 右键菜单：点别处、Esc 收起 ----
  useEffect(() => {
    if (menu === null) {
      return
    }
    const close = () => setMenu(null)
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        close()
      }
    }
    document.addEventListener('click', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('click', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [menu])

  // ---- 意图历史浮层（ui-polish3）：点开合、Esc 兜底收掉（终端页同款） ----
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
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [intentOpen])

  // ---- 定时发送弹层（票 config-popup/05）：点外/Esc 收（照页面设置面板的
  //  收起机制）。锚点（闹钟图标 + 弹层）上的按下不算外点——开关与周期框的
  //  输入不误关；一次只开这一个弹层（本组件唯一的卡头弹层状态）。 ----
  useEffect(() => {
    if (!autosendOpen) {
      return
    }
    const close = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (target?.closest('.autosend-anchor') === null) {
        setAutosendOpen(false)
      }
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAutosendOpen(false)
      }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [autosendOpen])

  // ---- 记录类型弹窗：Esc 收起（ui-polish2/02） ----
  useEffect(() => {
    if (!kindDialog) {
      return
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setKindDialog(false)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [kindDialog])

  // ---- 右键菜单的两件事（清空、全选），接收区/发送区各一套。字符集切换
  //  只走选项行的下拉（ui-polish3 票 03：同一件事一个入口，菜单项已退役）。
  //  全选认点中的那一栏（票 config-popup/04：分栏后菜单可以开在两栏的
  //  任意一栏上）；清空接收缓冲照整栏语义，两栏一起清。 ----
  const clearReceive = useCallback(() => {
    setReceiveText('')
    setRxLog('')
    setTxLog('')
    // 清空有反馈（ui-polish2/02）：缓冲最长 2MB，用户得知道清空生效了。
    notify('已清空接收缓冲', undefined, 'ok')
  }, [notify])
  const clearSend = useCallback(() => {
    syncSendBox('')
  }, [syncSendBox])

  const renderMenu = () => {
    if (menu === null) {
      return null
    }
    const isRx = menu.target === 'rx'
    return (
      <div className="context-menu" style={{ left: menu.x, top: menu.y }} role="menu">
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            if (isRx) {
              clearReceive()
            } else {
              clearSend()
            }
            setMenu(null)
          }}
        >
          清空
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            // 全选点中的那一栏（票 config-popup/04）：分栏后菜单开在哪栏就选哪栏。
            menu.el.select()
            setMenu(null)
          }}
        >
          全选
        </button>
      </div>
    )
  }

  // 串口下拉的选项清单（终端页 portOptions 同款）：扫描结果之外，已选的设备
  // 路径总在列表里——页面已带着的目标（重连、回显）不因扫描够不到而消失。
  const portOptions = [...serialPorts]
  if (device !== '' && !serialPorts.some((info) => info.port === device)) {
    portOptions.unshift({ port: device, description: null })
  }

  // ---- 面板承载的挂载（票 config-popup/02；接收设置段随票 03、发送设置段
  //  随票 05 先后撤出，只剩连接段一段）不再有页面里的左栏承载，改挂菜单栏
  //  「页面设置」面板的内容槽——状态与接线（表单、扫描、设置快照、connect）
  //  全在本组件里不动，控件只换位置。三种挂载环境：面板开着且本页是当前页
  //  → portal 进槽（槽位 DOM 由外壳传进）；没给槽位（panelSlots 缺省）→
  //  位内直渲染——renderToString 的单测环境，React 19 的服务端渲染不支持
  //  portal（报错原话就是「Render them conditionally」），测试因此看得见
  //  同一段 JSX；本页不是当前页（null）→ 不渲染，两页的段落不叠进面板的
  //  同一个槽。 ----
  const mountInPanel = (which: keyof PanelSlots, section: ReactNode): ReactNode => {
    if (panelSlots === undefined) {
      return section
    }
    if (panelSlots === null) {
      return null
    }
    const slot = panelSlots[which]
    return slot !== null && createPortal(section, slot)
  }

  return (
    <div
      ref={pageRootRef}
      className="send-receive"
      onKeyDown={(event) => {
        // Ctrl+Enter 只作用当前页：焦点在这个页面里、页面选中、连接开着才发。
        if (event.ctrlKey && event.key === 'Enter' && active && connected) {
          event.preventDefault()
          void doSend()
        }
      }}
    >
      {/* ---- 连接段（票 config-popup/02 直迁面板，原左栏票 sr-side-groups/01
          的承载退役）：组内行式表单与原生设备下拉照终端页（票 sr-side-groups/02
          重做），已连接折叠成摘要。e2e 的缝（.conn-type、.conn-device（现在是
          原生 select）、.conn-state、.conn-toggle、data-conn-form）原样保留。
          ---- */}
      {mountInPanel(
        'conn',
        <section className="sr-conn" aria-label="连接区">
        <div className="sr-group-title">连接</div>
        {/* 连接态折叠成摘要、配置态才展开表单（票 sr-side-groups/03，照终端页
            ui-polish2/03 的语义）：打开后中部收成一行摘要（类型标签 · 目标），
            状态药丸与主按钮仍在组底 footer——钉底位置不动（票 02 的锁高照旧），
            摘要只是把表单换成目标行。摘要复用终端页的 .term-summary/
            .term-summary-target（同类名同皮肤，主题 var() 全走既有变量）。
            连接中照 spec 原文保持表单态、参数置灰（票 03 追认，落进
            usabilityOf 矩阵），主按钮置灰——「关闭连接」直关
            随折叠退场，关闭只走「修改（先断开）」的 connect open:false 同一条
            路。e2e 的缝（.conn-type、.conn-device、.conn-state、.conn-toggle、
            data-conn-form）原样保留。 */}
        {page.state === 'open' ? (
          <div className="term-summary">
            <div className="term-summary-target">
              {tabSummaryText(asConnType(page.conn_type), page.target)}
            </div>
          </div>
        ) : (
          <>
        <label className="term-row">
          <span>类型</span>
          <select
            className="conn-type"
            value={connType}
            disabled={!usability.params}
            onChange={(event) => setConnType(asConnType(event.target.value))}
          >
            {(CONN_TYPES).map((value) => (
              <option key={value} value={value}>
                {connTypeLabel(value)}
              </option>
            ))}
          </select>
        </label>

        {connType === 'serial' && (
          <div className="conn-form" data-conn-form="serial">
            {/* 设备用终端页同款原生下拉（票 sr-side-groups/02）：空态、
                「端口  描述」选项文案逐字段一致。扫描照旧喂它（定时轮询，
                SERIAL_SCAN_MS 节奏）；已选的设备路径总在清单里，扫描够不到的
                路径也回显得出来（终端页 portOptions 的同款兜底）。 */}
            <label className="term-row">
              <span>设备</span>
              <select
                className="conn-device"
                value={device}
                disabled={!usability.serialParams}
                onChange={(event) => setDevice(event.target.value)}
              >
                {portOptions.length === 0 && <option value="">(未检测到串口设备)</option>}
                {portOptions.map((info) => (
                  <option key={info.port} value={info.port}>
                    {info.description === null
                      ? info.port
                      : `${info.port}  ${info.description}`}
                  </option>
                ))}
              </select>
            </label>
            {/* 全参数表单（票 25）：五样都进 connect，连接按它建立。
                默认 115200 8N1 无流控（旧版界面的默认值）。波特率与终端页
                同源（BAUD_RATES，票 03）——自由文本的界外值不再支持
                （spec 决定 3 的有意收窄），选项表本就全合法。行式与标签
                文字照终端页（票 sr-side-groups/02）。 */}
            <label className="term-row">
              <span>波特率</span>
              <select
                className="serial-baud"
                value={serialParams.baud}
                disabled={!usability.serialParams}
                onChange={(event) =>
                  setSerialParams((prev) => ({ ...prev, baud: event.target.value }))
                }
              >
                {BAUD_RATES.map((rate) => (
                  <option key={rate}>{rate}</option>
                ))}
              </select>
            </label>
            <label className="term-row">
              <span>数据位</span>
              <select
                className="serial-data-bits"
                value={serialParams.dataBits}
                disabled={!usability.serialParams}
                onChange={(event) =>
                  setSerialParams((prev) => ({ ...prev, dataBits: event.target.value }))
                }
              >
                {DATA_BITS.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="term-row">
              <span>停止位</span>
              <select
                className="serial-stop-bits"
                value={serialParams.stopBits}
                disabled={!usability.serialParams}
                onChange={(event) =>
                  setSerialParams((prev) => ({ ...prev, stopBits: event.target.value }))
                }
              >
                {STOP_BITS.map((value) => (
                  <option key={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="term-row">
              <span>校验位</span>
              <select
                className="serial-parity"
                value={serialParams.parity}
                disabled={!usability.serialParams}
                onChange={(event) =>
                  setSerialParams((prev) => ({ ...prev, parity: event.target.value }))
                }
              >
                {PARITY.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="term-row">
              <span>流控</span>
              <select
                className="serial-flow-control"
                value={serialParams.flowControl}
                disabled={!usability.serialParams}
                onChange={(event) =>
                  setSerialParams((prev) => ({ ...prev, flowControl: event.target.value }))
                }
              >
                {FLOW_CONTROL.map((choice) => (
                  <option key={choice.value} value={choice.value}>
                    {choice.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {/* 网络两式的行式（票 sr-side-groups/02）。标签是两字「远程」/「本机」
            ——四字「远程主机/本机地址」在 3.2em 标签宽里装不下（200px 栏实测
            折行），照追加指示缩成两字，标签列与串口六行同宽对齐；语义由类型
            下拉与同行「端口」交代。见票 Comments 的偏离记录。 */}
        {connType === 'tcp-client' && (
          <div className="conn-form" data-conn-form="tcp-client">
            <label className="term-row">
              <span>远程</span>
              <input
                className="conn-host"
                list="remote-host-list"
                name="tcp-remote-host"
                autoComplete="off"
                value={remoteHost}
                disabled={!usability.remoteHost}
                onChange={(event) => setRemoteHost(event.target.value)}
              />
              <datalist id="remote-host-list">
                {hostHistory.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
            </label>
            <label className="term-row">
              <span>端口</span>
              <input
                className="conn-port"
                name="tcp-remote-port"
                autoComplete="off"
                value={port}
                disabled={!usability.remoteHost}
                onChange={(event) => setPort(event.target.value)}
              />
            </label>
          </div>
        )}
        {connType === 'tcp-server' && (
          <div className="conn-form" data-conn-form="tcp-server">
            <label className="term-row">
              <span>本机</span>
              <select
                className="conn-listen"
                value={listenAddr}
                disabled={!usability.listenAddr}
                onChange={(event) => setListenAddr(event.target.value)}
              >
                {addresses.map((addr) => (
                  <option key={addr} value={addr}>
                    {addr}
                  </option>
                ))}
              </select>
            </label>
            <label className="term-row">
              <span>端口</span>
              <input
                className="conn-port"
                name="tcp-listen-port"
                autoComplete="off"
                value={port}
                disabled={!usability.listenAddr}
                onChange={(event) => setPort(event.target.value)}
              />
            </label>
          </div>
        )}
        {/* UDP 的「本机地址+端口」行（2026-12 直接指示恢复双地址模型）：本机
            bind 收（地址枚举与端口都和 TCP Server 共用一份状态与记忆），数据
            发送顶行的「远程主机」只管发往哪儿（update_options 的 udp_remote）。
            标签两字「本机」，照 3.2em 标签宽的追加指示。 */}
        {connType === 'udp' && (
          <div className="conn-form" data-conn-form="udp">
            <label className="term-row">
              <span>本机</span>
              <select
                className="conn-listen"
                value={listenAddr}
                disabled={!usability.listenAddr}
                onChange={(event) => setListenAddr(event.target.value)}
              >
                {addresses.map((addr) => (
                  <option key={addr} value={addr}>
                    {addr}
                  </option>
                ))}
              </select>
            </label>
            <label className="term-row">
              <span>端口</span>
              <input
                className="conn-port"
                name="udp-bind-port"
                autoComplete="off"
                value={port}
                disabled={!usability.listenAddr}
                onChange={(event) => setPort(event.target.value)}
              />
            </label>
          </div>
        )}
          </>
        )}
        {/* 状态药丸与「打开/修改（先断开）」随表单（终端页 .term-conn 的位置，
            2026-12 直接指示撤钉底）：排在整个表单/摘要之后顺序进流，参数行数
            变化时跟着走；组高锁随左栏一并退役（spec 72 的「最小高度锁随左栏
            退役」，themeCss 钉着），footer 现随内容走。 */}
        <div className="sr-conn-footer">
          <span className={`conn-state state-pill state-pill-${page.state}`}>
            {STATE_TEXT[page.state] ?? page.state}
            {page.reason !== null && page.reason !== undefined && page.reason !== '' && (
              <span className="conn-reason">：{page.reason}</span>
            )}
          </span>
          {/* 主按钮贯穿三态（票 sr-side-groups/03）：配置态「打开连接」；打开态
              「修改（先断开）」——点击走 toggleConnection 的关闭分支（connect
              open:false）断开并展开表单；连接中置灰（直关退场，过渡态不给关）。 */}
          <button
            className="conn-toggle btn-primary"
            disabled={page.state === 'connecting'}
            onClick={() => void toggleConnection()}
          >
            {connected ? '修改（先断开）' : page.state === 'connecting' ? '连接中' : '打开连接'}
          </button>
        </div>
        </section>,
      )}

      {/* ---- 接收设置组撤出面板（票 config-popup/03）：票 02 的过渡承载移除
          ——自动换行 + 周期进数据日志卡头的「⋯」弹层，暂停/锁定/日志模式成
          卡头图标（见下面数据日志卡）。发送设置段留面板过渡承载（票 05 再
          打散到数据发送卡头）。 ---- */}

      {/* ---- 发送设置组（票 config-popup/05 撤出面板）：原票 02 的过渡承载
          （两列网格照 Qt 参照版 _build_send_options_group 的摆法）整体退役，
          五个选项打散进数据发送卡头行——解析转义/自动回车是常亮图标开关、
          自动校验是紧凑下拉、文件数据是图标 + 选中后的文件名小片、循环发送
          + 周期进闹钟图标的定时弹层。通路零改动，控件只换位置。 ---- */}

      {/* ---- 右收发面板（票 sr-relayout/01）：AI 意图行 →「数据日志」卡 →
          分隔条 →「数据发送」卡，纵向三段；三段不带边框线，靠底色与间距
          分层。意图行复用终端页机制与类名，「记录」挂行右端（无意图时
          不画意图按钮、「记录」常驻，票 ui-polish3/01 的同行语义）。左栏
          退役（票 config-popup/02）后它占满整行。 ---- */}
      <div className="sr-panes">
        <div className="ai-intent">
          {intentView.active !== null && (
            <button
              className="ai-intent-line"
              title="AI 申报的当前意图，点开看近期带意图的命令"
              aria-expanded={intentOpen}
              onClick={() => setIntentOpen((open) => !open)}
            >
              🤖 正在做：{intentView.active}
            </button>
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
          {/* 「记录」接口语义零改动：仍走 record / select_path，类型选择与
              文件对话框照旧；勾选框沿用 opt-record 类（record.spec 的缝）。 */}
          <label className="term-record" title="把收发的数据整理保存到文件">
            <input
              type="checkbox"
              className="opt-record"
              checked={recordOn}
              disabled={!usability.actions}
              onChange={(event) => toggleRecord(event.target.checked)}
            />
            记录
          </label>
        </div>

        {/* ---- 数据日志卡（分隔条调过就按记下的高度钉住，没调过吃掉剩下的
            空间）：分隔条拖的对象从「接收区」换成这张卡，量的语义不变（票
            23 的 window/splitter 记忆照旧全局共用）。 ---- */}
        <section
          ref={receiveAreaRef}
          className="receive-area"
          aria-label="数据日志"
          style={recvHeight !== null ? { flex: 'none', height: recvHeight } : undefined}
        >
        <div className="options-row sr-card-head">
          {/* 左侧 = 内容语义（票 config-popup/03）：标题 + 编码 + 字符集两下拉
              原地（票 sr-relayout/03 的形态不变），文字标签去、语义挪进 title
              （悬停补「编码」/「字符集」两字）。 */}
          <span className="sr-card-title">数据日志</span>
          <EncodingSelect
            className="rx-encoding"
            title="编码"
            hex={hex}
            onEncoding={(on) => {
              setHex(on)
              void updateOptions({ hex: on })
            }}
          />
          <select
            className="rx-charset"
            title="字符集"
            value={rxCharset}
            onChange={(event) => {
              setRxCharset(event.target.value)
              void updateOptions({ rx_charset: event.target.value })
            }}
          >
            <option value="gbk">GBK</option>
            <option value="utf-8">UTF8</option>
          </select>
          {/* 右侧整组靠右（票 config-popup/03，预览基准 v3）：首个图标
              margin-left:auto 吃掉剩余空间。四枚全是现有收发选项的重新安家，
              通路（update_options）零改动——暂停（两态：显示中 ⏸ 灰、暂停 ▶
              常亮，挂 paused）、锁定（常亮开关，挂本地 locked）、日志模式
              （常亮开关：亮 = 分片一行、不亮 = 帧一行，挂 log_mode）、「⋯」
              （弹层配自动换行 + 周期，迁自接收设置组；收发分区显示的位留出，
              功能归票 04）。 */}
          <button
            type="button"
            className={`icon-btn push-right icon-paused${paused ? ' icon-btn-lit' : ''}`}
            title="暂停显示"
            aria-pressed={paused}
            onClick={() => {
              const on = !paused
              setPaused(on)
              void updateOptions({ paused: on })
            }}
          >
            {/* 两态字形（预览基准 v3）：显示中画 ⏸（点了暂停），暂停画 ▶
                （点了续显示）。 */}
            {paused ? (
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M5 3.5v9l8-4.5z" fill="currentColor" />
              </svg>
            ) : (
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <rect x="4" y="3" width="3" height="10" rx="1" fill="currentColor" />
                <rect x="9" y="3" width="3" height="10" rx="1" fill="currentColor" />
              </svg>
            )}
          </button>
          <button
            type="button"
            className={`icon-btn icon-locked${locked ? ' icon-btn-lit' : ''}`}
            title="锁定"
            aria-pressed={locked}
            onClick={() => setLocked(!locked)}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <rect x="4" y="7" width="8" height="6" rx="1.5" fill="currentColor" />
              <path
                d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"
                stroke="currentColor"
                strokeWidth="1.5"
                fill="none"
              />
            </svg>
          </button>
          <button
            type="button"
            className={`icon-btn icon-log-mode${logMode ? ' icon-btn-lit' : ''}`}
            title="日志模式（选中 = 分片一行）"
            aria-pressed={logMode}
            onClick={() => {
              const on = !logMode
              setLogMode(on)
              void updateOptions({ log_mode: on })
            }}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M3 4.5h10M3 8h10M3 11.5h6"
                stroke="currentColor"
                strokeWidth="1.6"
                fill="none"
                strokeLinecap="round"
              />
            </svg>
          </button>
          {/* 「⋯」弹层（票 config-popup/03）：锚在按钮下方右对齐（按钮贴卡头
              右缘，向左展开不探出卡片）；开合照面板的收起机制，见组件头部。 */}
          <span className="sr-more-anchor">
            <button
              type="button"
              className="icon-btn icon-more"
              title="更多接收设置：自动换行、收发分区显示"
              aria-expanded={moreOpen}
              aria-haspopup="true"
              onClick={() => setMoreOpen((open) => !open)}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <circle cx="3" cy="8" r="1.4" fill="currentColor" />
                <circle cx="8" cy="8" r="1.4" fill="currentColor" />
                <circle cx="13" cy="8" r="1.4" fill="currentColor" />
              </svg>
            </button>
            {moreOpen && (
              <div className="sr-more-pop" role="group" aria-label="接收设置">
                <div className="sr-group-title">接收设置</div>
                <div className="sr-more-row">
                  <label>
                    <input
                      type="checkbox"
                      className="opt-wrap"
                      checked={wrap}
                      onChange={(event) => {
                        const on = event.target.checked
                        setWrap(on)
                        wrapRef.current = on
                        void updateOptions({ wrap: on })
                      }}
                    />
                    自动换行
                  </label>
                  <input
                    className="opt-wrap-interval"
                    value={wrapInterval}
                    inputMode="numeric"
                    title="自动换行间隔（毫秒）"
                    onChange={(event) => setWrapInterval(event.target.value)}
                    onBlur={() => settleInterval('wrap')}
                  />
                  ms
                </div>
                {/* 收发分区显示（票 config-popup/04，唯一新增选项）：开 = 数据
                    日志并排拆「收」「发」两栏，关 = 单栏混合。核心只存选项值
                    （rx_tx_split），过滤显示归外壳。 */}
                <div className="sr-more-row">
                  <label>
                    <input
                      type="checkbox"
                      className="opt-split"
                      checked={split}
                      onChange={(event) => {
                        const on = event.target.checked
                        setSplit(on)
                        void updateOptions({ rx_tx_split: on })
                      }}
                    />
                    收发分区显示
                  </label>
                </div>
              </div>
            )}
          </span>
        </div>
        {/* 卡体的两种形态（票 config-popup/04）：关 = 现状单栏混合（默认）；
            开 = 并排「收」「发」两栏（SplitLog，各带小标题与计数）。单栏混合
            的内容始终维护，开关即时生效。 */}
        {split ? (
          <SplitLog
            rxText={rxLog}
            txText={txLog}
            rxCount={page.rx_count}
            txCount={page.tx_count}
            rxRef={rxPaneRef}
            txRef={txPaneRef}
            onLogMenu={(event) => {
              event.preventDefault()
              setMenu({ x: event.clientX, y: event.clientY, target: 'rx', el: event.currentTarget })
            }}
          />
        ) : (
          <textarea
            ref={receiveRef}
            className="receive-text"
            readOnly
            value={receiveText}
            onContextMenu={(event) => {
              event.preventDefault()
              setMenu({ x: event.clientX, y: event.clientY, target: 'rx', el: event.currentTarget })
            }}
          />
        )}
        {/* 日志空态（票 ui-restyle-b/03，照方案 §4.9）：只在还没收到数据时出现，
            读作「等着数据」。pointer-events: none 必须保留——空态浮在接收框
            上面，不能把右键菜单（target: 'rx'）吃掉。两栏的空也是同一份判据：
            单栏混合始终维护（两栏是它按方向滤出来的两份）。 */}
        {receiveText === '' && (
          <div className="sr-empty">
            <strong>还没有收到数据</strong>
            <span>连接成功后，收发的字节会出现在这里</span>
          </div>
        )}
      </section>

      {/* ---- 分隔条（票 23）：拖动调数据日志卡的高度，松手记进设置全局共用
          （4px 窄缝 hover 显形，票 sr-relayout/01）。 ---- */}
      <div
        className={`splitter${dragging ? ' splitter-dragging' : ''}`}
        role="separator"
        aria-orientation="horizontal"
        aria-label="收发区分隔条"
        onPointerDown={onSplitterDown}
        onPointerMove={onSplitterMove}
        onPointerUp={onSplitterUp}
      />

      {/* ---- 数据发送卡（数据日志卡钉住高度时，剩下的空间归它） ---- */}
      <section
        ref={sendAreaRef}
        className="send-area"
        aria-label="数据发送"
        style={recvHeight !== null ? { flex: 1, minHeight: 0 } : undefined}
      >
        <div className="options-row sr-card-head">
          {/* 标题紧挨编码/字符集下拉（票 sr-relayout/03）：发送编码从 ASCII/HEX
              单选改成下拉（二选一语义不变，仍落 send_hex 键）。 */}
          <span className="sr-card-title">数据发送</span>
          <label>
            编码{' '}
            <EncodingSelect
              className="tx-encoding"
              hex={sendHex}
              onEncoding={(on) => {
                setSendHex(on)
                void updateOptions({ send_hex: on })
              }}
            />
          </label>
          <label>
            字符集{' '}
            <select
              className="tx-charset"
              value={txCharset}
              onChange={(event) => {
                setTxCharset(event.target.value)
                void updateOptions({ tx_charset: event.target.value })
              }}
            >
              <option value="gbk">GBK</option>
              <option value="utf-8">UTF8</option>
            </select>
          </label>
          {/* 发送设置已进卡头行（票 sr-side-groups/01 撤出顶行 → 票 config-popup/05
              图标化回来）：顶行 = 标题 + 编码 + 字符集 + 连接栏（TCP Server/
              UDP 的现有挂点）+ 图标组 + 文件名小片 + 条数计数（最右）。 */}
          {/* 发送目标与发送框同窗格（票 sr-relayout/03）：TCP Server 的客户端
              栏、UDP 的远程主机栏挂顶行（margin-left: auto 钉右端）；与本组
              图标共存时栏在前（票 config-popup/05，图标组的 auto 让给栏）。 */}
          {connType === 'tcp-server' && (
            <span className="client-bar">
              客户端{' '}
              <select
                className="client-select"
                value={selectedClient}
                onChange={(event) => setSelectedClient(event.target.value)}
              >
                <option value="__all__">全部</option>
                {page.clients.map((peer) => (
                  <option key={peer} value={peer}>
                    {peer}
                  </option>
                ))}
              </select>
              <button className="client-disconnect btn-secondary" onClick={() => void disconnectClient()}>
                断开
              </button>
            </span>
          )}
          {connType === 'udp' && (
            <span className="sr-target">
              远程主机{' '}
              <span className="conn-device-wrap">
                <input
                  className="conn-udp-remote"
                  list="udp-remote-list"
                  name="udp-remote"
                  autoComplete="off"
                  value={udpRemote}
                  disabled={!usability.udpRemote}
                  onChange={(event) => {
                    setUdpRemote(event.target.value)
                    // 发送目标同步给核心（send 路径按它当对端；双地址模型，
                    // 2026-12）。打字每敲一下推一次，本地接口这点量不算什么。
                    void updateOptions({ udp_remote: event.target.value })
                  }}
                />
                <datalist id="udp-remote-list">
                  {udpHistory.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              </span>
            </span>
          )}
          {/* ---- 发送设置图标组（票 config-popup/05，面板过渡承载的撤出落点）：
              转义/回车常亮开关（24px 方形、选中 = 强调色浅底，同数据日志卡头
              的图标语言）、自动校验紧凑下拉（选项表不变）、文件数据源图标
              （点击走 ADR 0005 的 FileDialog）、定时发送闹钟（开「启用定时
              发送 + 周期」弹层）。全是现有选项/通路的重新安家，通路零改动；
              置灰沿用 usability.actions。 ---- */}
          <span className="send-head-icons">
            <button
              type="button"
              className={`icon-btn icon-send-escape${sendEscape ? ' icon-btn-lit' : ''}`}
              title="解析转义（发送前解析 \n \t \x.. 转义）"
              aria-pressed={sendEscape}
              disabled={!usability.actions}
              onClick={() => {
                const on = !sendEscape
                setSendEscape(on)
                void updateOptions({ send_escape: on })
              }}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <text x="1.5" y="12" fontSize="10" fontFamily="monospace" fill="currentColor">
                  {'\n'}
                </text>
              </svg>
            </button>
            <button
              type="button"
              className={`icon-btn icon-send-newline${sendNewline ? ' icon-btn-lit' : ''}`}
              title="自动回车（发送末尾补换行）"
              aria-pressed={sendNewline}
              disabled={!usability.actions}
              onClick={() => {
                const on = !sendNewline
                setSendNewline(on)
                void updateOptions({ send_newline: on })
              }}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M7 4.5L3 8.5l4 4" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M3 8.5h6.5a3 3 0 0 0 3-3v-2" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" />
              </svg>
            </button>
            <select
              className="opt-checksum"
              title="自动校验"
              value={checksum}
              disabled={!usability.actions}
              onChange={(event) => {
                const value = event.target.value as SendChecksum
                setChecksum(value)
                void updateOptions({ send_checksum: value })
              }}
            >
              <option value="off">不校验</option>
              <option value="sum8">累加和</option>
              <option value="xor">异或</option>
              <option value="crc16-modbus">CRC16</option>
              <option value="custom">自定义</option>
            </select>
            <button
              type="button"
              className={`icon-btn icon-send-file${sendFile ? ' icon-btn-lit' : ''}`}
              title="文件数据源（点击选择文件）"
              aria-pressed={sendFile}
              disabled={!usability.actions}
              onClick={() => setFileDialog('source')}
            >
              <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                <path d="M5 2.5h4l3 3V13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z" stroke="currentColor" strokeWidth="1.3" fill="none" />
                <path d="M9 2.5v3h3" stroke="currentColor" strokeWidth="1.3" fill="none" />
              </svg>
            </button>
            {/* 定时发送（票 config-popup/05）：闹钟图标开弹层——启用定时发送
                开关 + 周期框，即现有循环发送 + 周期的重新安家（update_options
                的 autosend/autosend_interval_ms 通路原样）。弹层常驻 DOM、
                hidden 管显隐；一次只开这一个弹层，点外/Esc 收（effects 里）。 */}
            <span className="autosend-anchor">
              <button
                type="button"
                className={`icon-btn icon-autosend${autosend ? ' icon-btn-lit' : ''}`}
                title="定时发送（启用 + 周期）"
                aria-pressed={autosend}
                aria-expanded={autosendOpen}
                disabled={!usability.actions}
                onClick={() => setAutosendOpen(!autosendOpen)}
              >
                <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                  <circle cx="8" cy="8.5" r="5.2" stroke="currentColor" strokeWidth="1.5" fill="none" />
                  <path d="M8 5.8v2.9l2 1.2" stroke="currentColor" strokeWidth="1.5" fill="none" strokeLinecap="round" />
                  <path d="M6 1.5h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                </svg>
              </button>
              <div className="autosend-pop" role="group" aria-label="定时发送" hidden={!autosendOpen}>
                <div className="autosend-pop-title">定时发送</div>
                <label className="autosend-pop-row">
                  <input
                    type="checkbox"
                    className="opt-autosend"
                    checked={autosend}
                    disabled={!usability.actions}
                    onChange={(event) => void toggleAutosend(event.target.checked)}
                  />
                  启用定时发送
                </label>
                <label className="autosend-pop-row">
                  周期{' '}
                  <input
                    className="opt-autosend-interval"
                    value={autosendInterval}
                    inputMode="numeric"
                    disabled={!usability.actions}
                    title="循环发送周期（毫秒）"
                    onChange={(event) => setAutosendInterval(event.target.value)}
                    onBlur={() => settleInterval('loop')}
                  />
                  ms
                </label>
              </div>
            </span>
          </span>
          {/* 文件名小片（票 config-popup/05）：数据源开着才在场——图标亮 +
              小片是一组状态。小片显文件名末段（fileChipName），悬停 title
              看全文；「×」= 取消文件数据源（toggleSendFile(false)，连路径
              一起清的旧语义）。 */}
          {sendFile && page.selected_path != null && page.selected_path !== '' && (
            <span className="file-chip">
              <span className="file-chip-name" title={page.selected_path}>
                {fileChipName(page.selected_path)}
              </span>
              <button
                type="button"
                className="file-chip-clear"
                title="取消文件数据源"
                aria-label="取消文件数据源"
                onClick={() => toggleSendFile(false)}
              >
                ×
              </button>
            </span>
          )}
          {/* 条数计数（票 config-popup/05）钉顶行最右：发送字节计数（page.tx_count
              的现有通路；「收 N · 发 M」的权威对在状态栏——票 config-popup/03，
              这里是发送卡头的就近反馈，定时发送时看得见增长）。 */}
          <span className="counters send-counters" title="发送计数（字节）">
            发送 <span className="send-tx-count">{page.tx_count}</span>
          </span>
        </div>
        {/* 发送框行（票 sr-side-groups/01）：发送框与发送按钮同行——按钮钉行
            最右，与发送框同高（Qt 原版竖排发送按钮：固定宽、高度随框伸缩）。
            发送框的高度仍归分隔条的记忆管（票 23 通路零改动）。 */}
        <div className="send-row">
          <textarea
            ref={sendRef}
            className="send-text"
            value={sendText}
            disabled={!usability.actions}
            placeholder="要发送的内容（Ctrl+Enter 发送）"
            onChange={(event) => syncSendBox(event.target.value)}
            onContextMenu={(event) => {
              event.preventDefault()
              setMenu({ x: event.clientX, y: event.clientY, target: 'tx', el: event.currentTarget })
            }}
          />
          <button
            className="send-button btn-primary"
            disabled={!usability.actions}
            onClick={() => void doSend()}
          >
            发送
          </button>
        </div>
      </section>
      </div>
      {renderMenu()}
      {kindDialog && (
        <div className="dialog-overlay">
          <div className="record-kind-dialog" role="dialog" aria-label="选择记录类型">
            <div className="file-dialog-title">记录类型</div>
            <div className="record-kind-row">
              <button
                type="button"
                className="record-kind-data"
                onClick={() => chooseRecordKind('data')}
              >
                数据文件
              </button>
              <button
                type="button"
                className="record-kind-log"
                onClick={() => chooseRecordKind('log')}
              >
                日志文件
              </button>
              <button type="button" className="record-kind-cancel" onClick={cancelRecordKind}>
                取消
              </button>
            </div>
          </div>
        </div>
      )}
      {fileDialog === 'record' && (
        <FileDialog
          title="选择记录文件"
          initialName={page.selected_path ?? (pendingKind === 'data' ? 'recv_data.log' : 'recv.log')}
          listDir={listDir}
          onPick={(path) => void pickRecordFile(path)}
          onCancel={cancelRecordFile}
        />
      )}
      {fileDialog === 'source' && (
        <FileDialog
          title="选择数据源文件"
          initialName={page.selected_path ?? ''}
          listDir={listDir}
          onPick={(path) => void pickSourceFile(path)}
          onCancel={cancelSourceFile}
        />
      )}
    </div>
  )
}

/** 旧接口的 conn_type 标签换成表单的四个值；不认识的落回串口。 */
function asConnType(label: string): ConnType {
  if (label === 'tcp-client' || label === 'tcp-server' || label === 'udp') {
    return label
  }
  return 'serial'
}

/** 表单的四格标签换成可用性判定模块的五格口径（票 ui-availability/02）。 */
function asUsabilityConnType(connType: ConnType): UsabilityConnType {
  switch (connType) {
    case 'tcp-client':
      return 'tcp_client'
    case 'tcp-server':
      return 'tcp_server'
    case 'udp':
      return 'udp'
    case 'serial':
      return 'serial'
  }
}
