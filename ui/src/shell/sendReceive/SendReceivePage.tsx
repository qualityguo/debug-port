// 收发页（票 20/25）：连接区、接收区、发送区。界面只做两件事：显示状态、发送
// 操作意图（ADR 0002）——语义都在核心（分片合并、日志模式、HEX、校验、循环
// 发送），界面经 `connect`/`update_options`/`record`/`clear_counters`/
// `disconnect_client` 表达意图，显示日志的增量经 page_log 事件进来。
//
// 连接区的四种类型表单驱动 connect：类型、网络目标、串口全参数都进 connect
// 参数（票 25 的接口语义，核心按它换型/建连接）。发送框绑定页面状态（核心的
// send_text，票 25）：AI 经接口写的原文经轮询读回，界面不再靠 TX 行反推。
import { useCallback, useEffect, useRef, useState } from 'react'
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
import { mountInPanel, type PanelSlots } from '../panelSlots'
import { useOutsideDismiss } from '../useOutsideDismiss'
import { srLogName, SPLIT_OPTIONS } from '../termSave'
import { tabSummaryText, connTypeLabel } from '../tabSummary'
import { seedFromTarget, seedSerialParams, type ConnTargetSeed } from '../connTarget'
import { DeviceSelect, SerialParamRows } from '../connFields'
import {
  deviceOptions,
  DEFAULT_BAUD,
  DEFAULT_DATA_BITS,
  DEFAULT_FLOW_CONTROL,
  DEFAULT_PARITY,
  DEFAULT_STOP_BITS,
} from '../serialOptions'
import {
  clampSplitter,
  DEFAULT_WRAP,
  SEND_CARD_MIN_PX,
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
  type SerialConnectParams,
  type SettingsSaver,
} from './logic'
import { emptyLogFeed, logFeedSeed, logFeedStep } from './logFeed'
import { changedSerialParams, createReconnectQueue } from './reconnectQueue'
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
  /** 面板内容槽（票 config-popup/02 立的承载）：undefined = 没给槽位（renderToString
   *  的单测环境，段落位内直渲染）；null = 没有宿主，不渲染；对象 = portal 进
   *  对应槽。三态折算收口在 panelSlots 的 mountInPanel（评审修复，两页面共用
   *  一份）。票 panel-create-draft/02 起宿主是本页页签「⋯」的弹层：外壳只给
   *  弹层开着的那一页传槽，其余页面恒传 null。 */
  panelSlots?: PanelSlots | null
  /** 页签栏弹层的互斥纪元（票 panel-create-draft/02「弹层一次只开一个」）：
   *  外壳每开一枚自己的弹层（「＋ 新建连接」/ 页签「⋯」）或免问白名单就加一，
   *  本页开着的卡头弹层（「⋯」/定时发送）看见它变了就收。缺省 0 = 不参与。 */
  popupEpoch?: number
  /** 本页要开卡头弹层（「⋯」/定时发送）时先喊一声：外壳据此收自己的弹层与
   *  免问白名单——互斥的另一半。 */
  onPagePopup?: () => void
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

export function SendReceivePage({
  page,
  token,
  active,
  notify,
  panelSlots,
  popupEpoch = 0,
  onPagePopup,
}: Props) {
  // ---- 页面信息（核心所有，随 App 的轮询进来） ----
  const connected = page.state === 'open'

  // ---- 连接区的表单状态 ----
  const [connType, setConnType] = useState<ConnType>(() => asConnType(page.conn_type))
  // 表单从核心报的目标播种（票 panel-create-draft/02）：页签「⋯」的弹层管的
  // 是这一页的连接，表单至少得显示核心连的那个目标（PageInfo.target）——
  // 挂载时播一次，之后在核心报的目标「变了」的沿上跟随（下面的效果）。
  // 折算收口在 shell/connTarget（纯逻辑，单测钉着）：拆不开的目标不播种，
  // 表单保持默认。与 TerminalPage 的同名段同形：一处改动两处同改。
  const [mountSeed] = useState(() => seedFromTarget(page.conn_type, page.target))
  const [device, setDevice] = useState(mountSeed?.device ?? '')
  // 串口五参数同样从核心读回播种（票 panel-create-draft/06）：spec 起的页
  // 用的什么参数，表单就显示什么，不再拿默认值冒充现状。
  const [serialParams, setSerialParams] = useState<SerialConnectForm>(
    seedSerialParams(page) ?? {
      baud: DEFAULT_BAUD,
      dataBits: DEFAULT_DATA_BITS,
      stopBits: DEFAULT_STOP_BITS,
      parity: DEFAULT_PARITY,
      flowControl: DEFAULT_FLOW_CONTROL,
    },
  )
  // 网络目标按类型各归各位：TCP Client 是「远程」，TCP Server / UDP 是「本机」。
  const [remoteHost, setRemoteHost] = useState(
    page.conn_type === 'tcp-client' ? (mountSeed?.host ?? '') : '',
  )
  const [port, setPort] = useState(mountSeed?.port ?? '')
  const [listenAddr, setListenAddr] = useState(
    page.conn_type === 'tcp-client' ? '' : (mountSeed?.host ?? ''),
  )
  const [udpRemote, setUdpRemote] = useState('')
  const [serialPorts, setSerialPorts] = useState<SerialPort[]>([])
  const [addresses, setAddresses] = useState<string[]>([])

  /** 核心报的目标落进表单（挂载播种与沿上跟随共用一份落法）。connType 是
   *  page.conn_type 原值（wire 的类型键，如 'tcp-client'），不是展示文案。 */
  const applySeed = (seed: ConnTargetSeed, connType: string): void => {
    if (seed.device !== undefined) {
      setDevice(seed.device)
    }
    if (seed.host !== undefined) {
      if (connType === 'tcp-client') {
        setRemoteHost(seed.host)
      } else {
        setListenAddr(seed.host)
      }
    }
    if (seed.port !== undefined) {
      setPort(seed.port)
    }
  }

  // 表单改动标记（票 panel-create-draft/02）：表单被人改过、还没按它连上。
  // 已连接时置了它，脚部出「按新参数重连」；连接/重连成功后清（不在两步重连
  // 的第一步清）。核心是状态的唯一主人（ADR 0002），这是弹层的纯视图态。
  const [dirty, setDirty] = useState(false)

  // 表单类型与目标跟着页面走（panel-create-draft/01 起的真实缺口）：草稿确认是
  // 「建页并连接」一拍——页面体的 connType 挂载时从 page.conn_type 播种，可
  // 那一刻 connect 还没落（轮询 500ms 才到），核心按草稿换型后表单态不知道，
  // 页面体按类型折算的挂点（TCP Server 的客户端栏、UDP 的远程主机栏）就不
  // 出现。只在核心报的类型/目标「变了且非空」的沿上采纳（空 = 还没连过，别盖
  // 表单的默认）；自己表单驱动的 connect 回报同值，天然是空转。目标变了表单
  // 跟着走（票 02）：改动的标记一并清——表单此刻与核心一致。setState 挪
  // 微任务（效果里同步 setState 会级联渲染，lint 也拦；沿上对齐的同款写法）。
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
    void Promise.resolve().then(() => {
      setConnType(asConnType(page.conn_type))
      if (seed !== null) {
        applySeed(seed, page.conn_type)
        setDirty(false)
      }
    })
  }, [page.conn_type, page.target])
  // 可用性（票 ui-availability/02）：判定收口在 usabilityOf（票 01 的纯函数模块），
  // 页面只消费判定结果挂 disabled，不在组件里手写条件。
  const usability = usabilityOf(page.state, asUsabilityConnType(connType))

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
  /** 记录开着没有：图标亮灭与面板锁存跟着它（轮询沿上对齐，见下面
   *  page.recording 的效果；流程里的乐观更新不受影响）。 */
  const [recordOn, setRecordOn] = useState(false)
  /** 「保存」面板（2026-12-19 用户口径，终端页同款）：下载图标点开，两段——
   *  「保存当前数据」把收发页现有内容一次性落盘（单栏混合日志，每行带
   *  [RX]/[TX] 前缀——收发同文件、行行分得清）；「实时保存」挑路径、选类型
   *  （数据文件/日志文件，旧「记录」的类型弹窗收进这一行）、可按大小拆分。
   *  纯视图态：面板开合、路径、类型、拆分档都是本地状态，核心那边仍只认
   *  record 的开与关。 */
  const [savePop, setSavePop] = useState(false)
  const [livePath, setLivePath] = useState('')
  const [liveKind, setLiveKind] = useState<RecordKind>('log')
  // 拆分档叫 liveSplit 不叫 split：收发页的 split 已被「收发分区显示」占着
  // （rx_tx_split 的布尔），同名会撞。
  const [liveSplit, setLiveSplit] = useState<'' | 'Mb10' | 'Mb50'>('')
  /** 开着的保存文件对话框：'now' = 保存当前数据，'live' = 实时保存挑路径
   *  （数据源挑文件另有 fileDialog 的 'source'，票 22 的老路）。 */
  const [saveDialog, setSaveDialog] = useState<null | 'now' | 'live'>(null)
  const closeSavePop = useCallback(() => setSavePop(false), [])
  // 点别处收起、Esc 收起（收层机制归 shell/useOutsideDismiss，终端页同款）：
  // 锚点含面板本体、入口图标与文件对话框——对话框开着时在里面挑位置不算外点
  // （pointerdown 那一拍就豁免，click 里收对话框不会把面板顺手收走）。
  useOutsideDismiss(savePop, '.record-pop, .term-download, .file-dialog', closeSavePop)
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
  const [txCharset, setTxCharset] = useState('gbk')
  const sendRef = useRef<HTMLTextAreaElement | null>(null)
  const sendTextRef = useRef('')
  /** 发送框的读回观察（票 25）：框内容、观察到的核心值、在路上的同步。 */
  const echoRef = useRef<SendBoxEcho>({ box: '', known: '', pending: null })

  // ---- 右键菜单 ----
  // `clearRxBuf` 是「清空」的落点（评审修复：字段原名 target 'rx'/'tx'，分栏
  // 之后语义漂成「清空落收缓冲与否」——收侧清空照整栏语义，单栏混合与两栏
  // 一起清，true；发送框清发送框，false）。`el` 是点出菜单的那块文本域（票
  // config-popup/04）：全选选中它——分栏后菜单可以开在「收」「发」任意一栏上。
  const [menu, setMenu] = useState<{
    x: number
    y: number
    clearRxBuf: boolean
    el: HTMLTextAreaElement
  } | null>(null)

  // ---- 卡头弹层的开合（票 config-popup/03「⋯」与票 05 定时发送共用一份）：
  //  状态装的是「哪枚弹层开着」——spec 74「弹层一次只开一个」的显式互斥就在
  //  这一处落地（评审修复：原先两枚各一个布尔、无显式互斥；票 05 Comments
  //  偏离 5 预留的「归协调者」在此兑现）。收层照面板的机制（useOutsideDismiss：
  //  pointerdown 外点 + Esc，评审修复收拢），各自锚点上的按下不算外点——
  //  弹层里的输入、勾选不误关。 ----
  const [openPop, setOpenPop] = useState<'more' | 'autosend' | null>(null)
  const moreOpen = openPop === 'more'
  const autosendOpen = openPop === 'autosend'
  const closePops = useCallback(() => setOpenPop(null), [])
  useOutsideDismiss(moreOpen, '.sr-more-anchor', closePops)
  // 弹层一次只开一个——跨组件的那一半（票 panel-create-draft/02）：外壳开了
  // 页签栏的弹层（「＋ 新建连接」/ 页签「⋯」）或免问白名单就把纪元加一，这里
  // 跟着收自己的卡头弹层。渲染期对齐（React 认可的「跟着 props 调状态」
  // 写法，不走 effect）。
  const [seenPopupEpoch, setSeenPopupEpoch] = useState(popupEpoch)
  if (seenPopupEpoch !== popupEpoch) {
    setSeenPopupEpoch(popupEpoch)
    setOpenPop(null)
  }
  /** 开本页的卡头弹层前先叫外壳收它的弹层（互斥的另一半）。 */
  const openPagePopup = (pop: 'more' | 'autosend') => {
    if (openPop !== pop) {
      onPagePopup?.()
    }
    setOpenPop(openPop === pop ? null : pop)
  }

  // ---- 分隔条（票 23）：接收区/发送区之间的高度，全局一份记忆 ----
  // null 是没调过（接收区吃掉剩下的空间，照旧布局）；存了就按像素钉住。
  const [recvHeight, setRecvHeight] = useState<number | null>(null)
  const recvHeightRef = useRef<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null)
  const pageRootRef = useRef<HTMLDivElement | null>(null)
  const receiveAreaRef = useRef<HTMLElement | null>(null)
  const sendAreaRef = useRef<HTMLElement | null>(null)
  const applyRecvHeight = useCallback((height: number) => {
    // 落之前按当前容器现夹：拖动那一拍夹过（onSplitterMove），但设置回放、
    // 换页快照、窗口变矮都可能在别的尺寸下把陈旧高度塞回来——不夹就把发送
    // 卡挤成负高，发送框连按钮溢出卡壳、压到状态栏上（2026-12-19 用户报）。
    const containerHeight = pageRootRef.current?.getBoundingClientRect().height ?? 0
    const clamped = containerHeight > 0 ? clampSplitter(height, containerHeight) : Math.round(height)
    recvHeightRef.current = clamped
    setRecvHeight(clamped)
  }, [])

  // 窗口变矮时现夹一遍（存档的高度是旧窗口的）；变高不放大——留旧值，要
  // 更高再拖。
  useEffect(() => {
    const onResize = () => {
      if (recvHeightRef.current !== null) {
        applyRecvHeight(recvHeightRef.current)
      }
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [applyRecvHeight])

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
      // 端口记忆只补空白（票 02）：挂载时已从核心的目标播过种的端口是这页
      // 真正连着的那个，全局记忆（最后一次用的端口）不许盖它。
      setPort((prev) => (prev === '' && value.net.port !== '' ? value.net.port : prev))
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
  }, [applyRecvHeight, call, settings])

  const saveSettings = useCallback(
    (mutate: (value: SettingsShape) => void) =>
      // 票 1：读改写收口到 saver——并发写串行排队。现读现写（saveFresh）：
      // 这些键是全局共享的（net.*、input.*），草稿（panel-create-draft/01）、
      // 别的页面、外壳都会写全量，缓存快照会把别人的键顶回去——同
      // saveSplitter 的票 23 规则。失败静默吞掉与旧实现一致。
      settings.saveFresh(mutate).catch(() => {}),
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
  }, [active, applyRecvHeight, call, settings])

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

  // ---- TCP Server / UDP 的本机地址：进这个表单时枚举一次（UDP 的本机地址栏
  //  与 TCP Server 同一份状态，票 02 起同样枚举——此前 UDP 形态下拉没有选项） ----
  useEffect(() => {
    if (connType !== 'tcp-server' && connType !== 'udp') {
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

  // ---- 连接的三个动作（旧版 toggle_port 拆开；页签「⋯」弹层的脚部按钮，
  //  票 panel-create-draft/02）：「连接」按表单连、「断开连接」断、「按新参数
  //  重连」= 显式两步。页面引用现查现用（pageId）：两步重连是异步的，清单
  //  可能在中途换过位。 ----

  /** 这页此刻的连接目标（提示文案用）：串口是设备路径，网络三型是地址:端口。 */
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

  /** 断开这页的连接。quiet = 重连两步里的第一步：紧接着会按新参数连回去，
   *  不报「连接已关闭」。 */
  const closeConnection = async (quiet: boolean): Promise<boolean> => {
    const answer = await call('connect', { page: pageId(), open: false })
    if (answer.ok) {
      if (!quiet) {
        notify('连接已关闭', undefined, 'ok')
      }
    } else if (answer.error !== null) {
      notify(answer.error, undefined, 'danger')
    }
    return answer.ok
  }

  /** 按表单连接（「连接」，未连接时的唯一主按钮）。成功（回答 ok）清表单改动
   *  标记——表单此刻就是连接着的参数。 */
  const connectWithForm = async (): Promise<boolean> => {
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
        return false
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
    const params: Record<string, unknown> = { page: pageId(), conn_type: connType, open: true }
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
      setDirty(false)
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
    return answer.ok
  }

  /** 「按新参数重连」：界面显式两步——先 connect open:false，再带整份表单
   *  open:true。核心对「只改参数、目标不变」不会自己重连（票 04），整份表单
   *  直接发过去参数就静默不生效。与 TerminalPage 的同名函数同形：一处改动
   *  两处同改。 */
  const reconnectWithForm = async () => {
    if (!(await closeConnection(true))) {
      return
    }
    await connectWithForm()
  }

  // ---- 串口五参数「选完即重连」（票 panel-create-draft/02，只在已连接时）：
  //  两步 connect，第二步只带变了的那几样（changedSerialParams——核心按字段
  //  合并，整份表单会把另外四样的陈旧值盖回去，票 06）。一条页面一份串行队列
  //  （reconnectQueue，纯逻辑）：在途期间连着改不交错，并成一次接着跑。执行体
  //  经 ref 取最新一份——队列只建一次，闭包不能停在首帧。 ----
  const [reconnecting, setReconnecting] = useState(false)
  const runParamReconnectRef = useRef<
    (patch: Partial<SerialConnectParams>) => Promise<void>
  >(async () => {})
  // eslint-disable-next-line react-hooks/refs -- 初始化器只造闭包，ref 在补丁到达的那拍才读
  const [paramReconnects] = useState(() =>
    createReconnectQueue((patch) => runParamReconnectRef.current(patch), setReconnecting),
  )
  const runParamReconnect = async (patch: Partial<SerialConnectParams>): Promise<void> => {
    const closed = await call('connect', { page: pageId(), open: false })
    if (!closed.ok) {
      if (closed.error !== null) {
        notify(closed.error, undefined, 'danger')
      }
      return
    }
    const answer = await call('connect', { page: pageId(), open: true, ...patch })
    if (answer.ok) {
      // 两步走完才算数：改动标记在第二步成功后清（第一步不算）。
      setDirty(false)
      const info = answer.result as { state?: string } | null
      notify(
        info?.state === 'open' ? `已连接 ${describeTarget()}` : `正在打开 ${describeTarget()}`,
        undefined,
        info?.state === 'open' ? 'ok' : 'warn',
      )
    } else if (answer.error !== null) {
      notify(answer.error, undefined, 'danger')
    }
  }
  useEffect(() => {
    runParamReconnectRef.current = runParamReconnect
  })

  // ---- 表单的改动入口：都置改动标记；串口五参数在已连接（或一次「选完即
  //  重连」在途）时随即两步重连。 ----
  const editConnType = (value: string) => {
    setConnType(asConnType(value))
    setDirty(true)
  }
  const editDevice = (value: string) => {
    setDevice(value)
    setDirty(true)
  }
  const editRemoteHost = (value: string) => {
    setRemoteHost(value)
    setDirty(true)
  }
  const editPort = (value: string) => {
    setPort(value)
    setDirty(true)
  }
  const editListenAddr = (value: string) => {
    setListenAddr(value)
    setDirty(true)
  }
  const editSerialParams = (patch: Partial<SerialConnectForm>) => {
    setSerialParams((prev) => ({ ...prev, ...patch }))
    setDirty(true)
    if (page.state === 'open' || reconnecting) {
      paramReconnects.push(changedSerialParams(serialParams, patch))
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

  // ---- 文件选择对话框（票 22）：只剩数据源在挑（记录/保存的挑路径走上面
  //  saveDialog 的 'live'/'now'，终端页同款） ----
  const [fileDialog, setFileDialog] = useState<null | 'source'>(null)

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

  // 记录与数据源的开关绑定页面状态（票 26，性质同票 25 的 send_text）：核心
  // 报的就是入口的值——外壳刷新后核心还开着记录/数据源时图标如实亮着、数据源
  // 不再说「没选」。只在页面状态变化的沿上对齐，流程里的乐观更新（面板里
  // 开成才亮、失败弹回）不受影响：轮询值反映的已是操作后的真相。
  useEffect(() => {
    void Promise.resolve().then(() => setRecordOn(page.recording))
  }, [page.recording])
  useEffect(() => {
    void Promise.resolve().then(() => setSendFile(page.send_file))
  }, [page.send_file])

  // ---- 「保存」面板的动作（终端页同款）。「开始保存」（保存当前数据）=
  //  save_snapshot 一次落盘——单栏混合日志原样给，收/发行带 [RX]/[TX] 前缀，
  //  收发同文件、行行分得清；「开始保存」（实时保存）= select_path 存进核心
  //  再按面板里选下的类型开记录（带拆分档）；「停止保存」= record 关。取消
  //  就还是没开——界面状态和实际一致；路径留在核心不动（数据源可能还用着它）。
  const openSavePop = () => {
    if (!savePop && livePath === '' && page.selected_path) {
      setLivePath(page.selected_path)
    }
    setSavePop(!savePop)
  }

  const saveNow = async (path: string) => {
    setSaveDialog(null)
    const answer = await call('save_snapshot', { page: page.id, path, text: receiveText })
    if (!answer.ok) {
      notify(answer.error ?? '保存没成', undefined, 'danger')
      return
    }
    notify(`已保存：${path}`, undefined, 'ok')
  }

  /** 实时保存挑完路径：只填进路径框，存不存等「开始保存」。 */
  const pickLivePath = (path: string) => {
    setSaveDialog(null)
    setLivePath(path)
  }

  /** 「开始保存」（实时保存）：select_path 存进核心再开记录；开不成报错带
   *  原因、图标不亮。 */
  const startLive = async () => {
    if (livePath === '') {
      notify('请先选择保存路径', undefined, 'danger')
      return
    }
    await call('select_path', { page: page.id, path: livePath })
    const answer = await call('record', {
      page: page.id,
      on: true,
      kind: liveKind,
      split: liveSplit === '' ? null : liveSplit,
    })
    if (!answer.ok) {
      setRecordOn(false)
      notify(answer.error ?? '记录没开成', undefined, 'danger')
      return
    }
    setRecordOn(true)
    notify(`记录中：${livePath}`, undefined, 'ok')
  }

  /** 「停止保存」：record 关（界面状态和实际一致，取消就还是没开）。 */
  const stopLive = () => {
    setRecordOn(false)
    void call('record', { page: page.id, on: false }).then(() => notify('已停止记录', undefined, 'ok'))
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

  // ---- 定时发送弹层的收层（开合归上面的 openPop，与「⋯」的互斥在一处落地；
  //  纯视图态，弹层常驻 DOM、hidden 管显隐。锚点（闹钟图标 + 弹层）上的按下
  //  不算外点——开关与周期框的输入不误关）。 ----
  useOutsideDismiss(autosendOpen, '.autosend-anchor', closePops)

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
    const clearsRxBuf = menu.clearRxBuf
    return (
      <div className="context-menu" style={{ left: menu.x, top: menu.y }} role="menu">
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            if (clearsRxBuf) {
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

  // 串口下拉的选项清单收口在 connFields 的 deviceOptions（票 panel-create-draft/01，
  // 终端页同款兜底共享）：扫描结果之外，已选的设备路径总在列表里。

  // 「本机」下拉的选项：枚举清单之外，核心报的那个地址（播种来的）也总在
  // 清单里（设备下拉的同款兜底）——否则受控 select 的值对不上任何选项，
  // 显示的就不是这页实际连的地址。
  const listenOptions =
    listenAddr !== '' && !addresses.includes(listenAddr) ? [listenAddr, ...addresses] : addresses

  // ---- 页签「⋯」弹层的承载（票 panel-create-draft/02）：连接段住本页页签的
  //  弹层——外壳只给弹层开着的那一页传槽（panelSlots），其余页面恒传 null。
  //  已连接不再折叠成摘要（sr-side-groups/03 的「修改（先断开）」退役）：表单
  //  照常可改，脚部按钮三态——未连接「连接」；已连接「断开连接」，表单改过
  //  再加「按新参数重连」；连接中置灰。与 TerminalPage 的同名段同形：一处
  //  改动两处同改。 ----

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
      {/* ---- 连接段（票 config-popup/02 立的段落，现住页签「⋯」弹层）：头部
          （状态药丸 + 目标）→ 行式表单（类型下拉 + 串口六行/TCP Client/TCP
          Server/UDP）→ 脚部按钮。设备下拉是票 device-pop-cap/01 的自绘候选层。
          e2e 的缝（.conn-type、.conn-device、.conn-state、.conn-toggle、
          data-conn-form）原样保留。 ---- */}
      {mountInPanel(
        panelSlots,
        <section
          className="sr-conn"
          aria-label="连接区"
          // 弹层里的按键止于弹层（票 02）：portal 在 React 树上仍挂在本页下面，
          // 合成事件顺着 React 树冒泡——不拦就冒到页面根的 Ctrl+Enter（doSend）。
          onKeyDown={(event) => event.stopPropagation()}
        >
        {/* 头部：状态药丸（与页签状态点、状态栏药丸同源同义）+ 这页连的是
            什么——连过给「类型 · 目标」，没连过给页名。 */}
        <div className="conn-pop-head">
          <span className={`conn-state state-pill state-pill-${page.state}`}>
            {STATE_TEXT[page.state] ?? page.state}
            {page.reason !== null && page.reason !== undefined && page.reason !== '' && (
              <span className="conn-reason">：{page.reason}</span>
            )}
          </span>
          <span className="conn-pop-target">
            {page.target === ''
              ? page.title
              : tabSummaryText(asConnType(page.conn_type), page.target)}
          </span>
        </div>
        <label className="term-row">
          <span>类型</span>
          <select
            className="conn-type"
            value={connType}
            disabled={!usability.params}
            onChange={(event) => editConnType(event.target.value)}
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
            {/* 设备用终端页同款设备下拉（票 sr-side-groups/02 起三处共用；
                票 device-pop-cap/01 起是自绘候选层的触发钮——原生 select 的
                候选高度归浏览器，本票换限高弹层）：扫描照旧喂它（定时轮询，
                SERIAL_SCAN_MS 节奏）；已选的设备路径总在清单里，扫描够不到
                的路径也回显得出来。行标签降级 div（label 会把候选行按钮的
                点击转投给触发钮，开层即关）。 */}
            <div className="term-row">
              <span>设备</span>
              <DeviceSelect
                className="conn-device"
                value={device}
                options={deviceOptions(serialPorts, device)}
                disabled={!usability.serialParams}
                onChange={editDevice}
              />
            </div>
            {/* 全参数表单（票 25）：五样都进 connect，连接按它建立。默认
                115200 8N1 无流控（旧版界面的默认值）。五参数行收口在
                connFields 的 SerialParamRows（票 panel-create-draft/01）——
                收发页/终端页/新建草稿三处同一份 JSX，选项表归 serialOptions
                的一份。已连接时选完即按新值重连（票 02）。 */}
            <SerialParamRows
              value={serialParams}
              disabled={!usability.serialParams}
              onChange={editSerialParams}
            />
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
                onChange={(event) => editRemoteHost(event.target.value)}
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
                onChange={(event) => editPort(event.target.value)}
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
                onChange={(event) => editListenAddr(event.target.value)}
              >
                {listenOptions.map((addr) => (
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
                onChange={(event) => editPort(event.target.value)}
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
                onChange={(event) => editListenAddr(event.target.value)}
              >
                {listenOptions.map((addr) => (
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
                onChange={(event) => editPort(event.target.value)}
              />
            </label>
          </div>
        )}
        {/* 脚部按钮（票 panel-create-draft/02）：未连接只有「连接」（主按钮，
            整份表单进 connect）；已连接「断开连接」，表单改过（改动标记）再
            加一枚「按新参数重连」（显式两步）；连接中置灰。一次「选完即重连」
            在途时脚部一并置灰——重连不交错。footer 排在整个表单之后顺序进流
            （组高锁随左栏退役，themeCss 钉着），高度随内容走。 */}
          <div className="conn-pop-foot sr-conn-footer">
          {connected && dirty && (
            <button
              className="conn-reconnect btn-primary"
              disabled={reconnecting}
              onClick={() => void reconnectWithForm()}
            >
              按新参数重连
            </button>
          )}
          <button
            className={`conn-toggle ${connected ? 'btn-secondary' : 'btn-primary'}`}
            disabled={page.state === 'connecting' || reconnecting}
            onClick={() => void (connected ? closeConnection(false) : connectWithForm())}
          >
            {connected ? '断开连接' : page.state === 'connecting' ? '连接中' : '连接'}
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
          选项打散进数据发送卡头行——解析转义/自动回车是常亮图标开关、
          文件数据是图标 + 选中后的文件名小片、循环发送
          + 周期进闹钟图标的定时弹层、自动校验搬左簇带文字标签「校验和」
          （票 sr-head-icons-checksum，选项 None/ADD8/XOR8）。通路零改动，
          控件只换位置。 ---- */}

      {/* ---- 右收发面板（票 sr-relayout/01）：AI 意图行 →「数据日志」卡 →
          分隔条 →「数据发送」卡，纵向三段；三段不带边框线，靠底色与间距
          分层。意图行复用终端页机制与类名，「保存」图标挂行右端（「🤖 正在
          做：」提示默认态就画——2026-12-19 用户口径：空的提示，格式与有意图
          时同一份；申报了意图才换成可点的按钮。「保存」图标常驻，终端页同款
          的下载图标 + 面板，票 ui-polish3/01 的同行语义）。左栏退役（票
          config-popup/02）后它占满整行。 ---- */}
      <div className="sr-panes">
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
          {/* 「保存」入口（2026-12-19 用户口径，终端页同款）：下载图标钉行
              右端，点开面板（保存当前数据 / 实时保存）；记录中亮 accent。
              接口语义零改动：仍走 record / select_path，旧「记录」勾选先弹的
              「数据文件/日志文件」类型选择收进面板的实时保存行。 */}
          <button
            type="button"
            className={`icon-btn term-download${recordOn ? ' icon-btn-lit' : ''}`}
            title="保存收发数据"
            aria-label="保存收发数据"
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
            <div className="record-pop" role="dialog" aria-label="保存收发数据">
              <section className="record-now">
                <h3 className="record-pop-title">保存当前数据</h3>
                <div className="record-now-row">
                  <p className="record-pop-note">把收发页里现有的内容一次性保存到文件。</p>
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
                    disabled={recordOn || !usability.actions}
                    onChange={(event) => setLivePath(event.target.value)}
                  />
                  <button
                    type="button"
                    className="icon-btn record-live-browse"
                    title="挑保存位置"
                    aria-label="挑保存位置"
                    disabled={recordOn || !usability.actions}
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
                <label className="record-live-row">
                  <span>记录类型</span>
                  <select
                    className="record-kind"
                    value={liveKind}
                    disabled={recordOn || !usability.actions}
                    onChange={(event) => setLiveKind(event.target.value as RecordKind)}
                  >
                    <option value="data">数据文件</option>
                    <option value="log">日志文件</option>
                  </select>
                </label>
                <div className="record-live-row">
                  <span>按大小拆分</span>
                  <select
                    className="record-split"
                    value={liveSplit}
                    disabled={recordOn || !usability.actions}
                    onChange={(event) => setLiveSplit(event.target.value as '' | 'Mb10' | 'Mb50')}
                  >
                    {SPLIT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                  {recordOn ? (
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
              原地（票 sr-relayout/03 的形态不变），文字标签照数据发送卡头的
              式样（label 文本 + 空格 + 下拉，2026-12-19 用户口径）。 */}
          <span className="sr-card-title">数据日志</span>
          <label>
            编码{' '}
            <EncodingSelect
              className="rx-encoding"
              hex={hex}
              onEncoding={(on) => {
                setHex(on)
                void updateOptions({ hex: on })
              }}
            />
          </label>
          <label>
            字符集{' '}
            <select
              className="rx-charset"
              value={rxCharset}
              onChange={(event) => {
                setRxCharset(event.target.value)
                void updateOptions({ rx_charset: event.target.value })
              }}
            >
              <option value="gbk">GBK</option>
              <option value="utf-8">UTF8</option>
            </select>
          </label>
          {/* 右侧整组靠右（票 config-popup/03，预览基准 v3）：首个图标
              margin-left:auto 吃掉剩余空间。四枚全是现有收发选项的重新安家，
              通路（update_options）零改动——暂停（两态：显示中 ⏸ 灰、暂停 ▶
              常亮，挂 paused）、锁定（常亮开关，挂本地 locked）、日志模式
              （常亮开关：亮 = 分片一行、不亮 = 帧一行，挂 log_mode）、「⋯」
              （弹层配自动换行 + 周期，迁自接收设置组；收发分区显示的位留出，
              功能归票 04）。 */}
          <span className="sr-head-icons">
            <button
              type="button"
              className={`icon-btn icon-paused${paused ? ' icon-btn-lit' : ''}`}
              title="停止/开始接收显示"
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
              title="日志模式"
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
              title="更多"
              aria-expanded={moreOpen}
              aria-haspopup="true"
              onClick={() => openPagePopup('more')}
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
              setMenu({ x: event.clientX, y: event.clientY, clearRxBuf: true, el: event.currentTarget })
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
              setMenu({ x: event.clientX, y: event.clientY, clearRxBuf: true, el: event.currentTarget })
            }}
          />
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
        style={recvHeight !== null ? { flex: 1, minHeight: SEND_CARD_MIN_PX } : undefined}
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
          {/* 校验和（票 sr-head-icons-checksum）：左簇第三位、照编码/字符集的
              式样（label 文本 + 空格 + 下拉），选项精简 None/ADD8/XOR8（wire
              值 off/sum8/xor 沿用，CRC16/自定义从界面撤下、核心枚举保留）。 */}
          <label>
            校验和{' '}
            <select
              className="opt-checksum"
              value={checksum}
              disabled={!usability.actions}
              onChange={(event) => {
                const value = event.target.value as SendChecksum
                setChecksum(value)
                void updateOptions({ send_checksum: value })
              }}
            >
              <option value="off">None</option>
              <option value="sum8">ADD8</option>
              <option value="xor">XOR8</option>
            </select>
          </label>
          {/* 发送设置已进卡头行（票 sr-side-groups/01 撤出顶行 → 票 config-popup/05
              图标化回来）：顶行 = 左簇「标题 + 编码 + 字符集」+ 右簇「连接栏
              （TCP Server/UDP 的现有挂点）+ 图标组 + 文件名小片」（条数计数
              退役，2026-12-19 用户口径——发送字节数看状态栏「收 N · 发 M」）。 */}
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
              的图标语言）、文件数据源图标
              （点击走 ADR 0005 的 FileDialog）、定时发送闹钟（开「启用定时
              发送 + 周期」弹层）。自动校验紧凑下拉已挪左簇（票
              sr-head-icons-checksum，配文字标签「校验和」）。全是现有选项/通路
              的重新安家，通路零改动；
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
              title="自动回车"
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
            <button
              type="button"
              className={`icon-btn icon-send-file${sendFile ? ' icon-btn-lit' : ''}`}
              title="文件数据源"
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
                hidden 管显隐；与「⋯」弹层互斥（openPop 一份状态，spec 74），
                点外/Esc 收（useOutsideDismiss）。 */}
            <span className="autosend-anchor">
              <button
                type="button"
                className={`icon-btn icon-autosend${autosend ? ' icon-btn-lit' : ''}`}
                title="定时发送"
                aria-pressed={autosend}
                aria-expanded={autosendOpen}
                disabled={!usability.actions}
                onClick={() => openPagePopup('autosend')}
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
            onChange={(event) => syncSendBox(event.target.value)}
            onContextMenu={(event) => {
              event.preventDefault()
              setMenu({ x: event.clientX, y: event.clientY, clearRxBuf: false, el: event.currentTarget })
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
      {saveDialog !== null && (
        <FileDialog
          title={saveDialog === 'now' ? '保存当前数据' : '选择保存路径'}
          initialName={
            saveDialog === 'now'
              ? srLogName(new Date())
              : livePath !== ''
                ? livePath
                : srLogName(new Date())
          }
          listDir={listDir}
          onPick={(path) => void (saveDialog === 'now' ? saveNow(path) : pickLivePath(path))}
          onCancel={() => setSaveDialog(null)}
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
