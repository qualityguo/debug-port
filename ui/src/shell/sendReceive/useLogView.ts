// 收层日志视图的状态机与接线（票 arch-deepening-2/02，spec 决定 2）：收发页
// 六 cluster 中的「收层日志视图」收拢到一处——显示内容三 atoms、logFeed 接续
// （增量缓冲/方向折算/批量 flush/seq 缺口对账）、数据日志卡的选项镜像
// （hex/日志模式/分栏/暂停/锁定/编码/自动换行+间隔，开关走注入的
// updateOptions）、滚动钉底（锁定拦）、分隔条（高度记忆与拖动）、清空接收、
// TCP Server 客户端栏。
// 纪律：
// - 本地接口一字不动：选项归核心（ADR 0002），开关照旧走 update_options；
//   log 对账照旧走 log、断客户端照旧走 disconnect_client，参数形状不变。
// - 接受依赖，不创造依赖：call/updateOptions/notify/settings 写回由页面注入，
//   hook 不自开连接（连接生命周期归 usePageShell）。
// - 卡头与卡体的 JSX 留在页面；hook 返回值与页面消费点的对照见票 02 Comments。
// - 「锁定」是纯本地视图态（不进核心）；其余选项的镜像值照旧只在界面侧，
//   核心报值不回播（现状如此，界面的初始值即默认值）。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { NoticeTone } from '../notice'
import { emptyLogFeed, logFeedSeed, logFeedStep, type PageLogEvent } from './logFeed'
import { clampSplitter, intervalOr, logChunkDirection, splitLogColumns, trimDisplay, wrapOptionForReady as wrapOptionFromState } from './logic'

type CallAnswer = { ok: boolean; error: string | null; result: unknown }
type Notify = (text: string, durationMs?: number, tone?: NoticeTone) => void

/** 自动换行间隔的合法域与回退值（ wire 的 wrap_interval_ms，毫秒）。 */
const WRAP_INTERVAL = { min: 10, max: 3_600_000, fallback: 200 }
/** 显示缓冲的最长字符数（缓冲最长 2MB 的字符口径）。 */
const MAX_TEXT_LEN = 2_000_000

export interface LogViewOptions {
  /** 页 id（disconnect_client 等带页参数照旧；page.id 是渲染闭包里的现值）。 */
  pageId: string
  /** 页引用现查（log 对账路用）：换位后现算位置引用，hook 不存位置号。 */
  pageRef: () => string
  call: (method: string, params: unknown) => Promise<CallAnswer>
  updateOptions: (patch: Record<string, unknown>) => Promise<boolean>
  notify: Notify
  /** 自动换行间隔的设置写回通路（input.wrap_interval；读改写与并发排队
   *  留页面的 settings saver）。 */
  saveWrapInterval: (value: string) => void
  /** 拖完分隔条的存档通路（window.splitter 的读改写留页面）：hook 量好当下
   *  的接收区高度与发送卡高度传过去，null = 对应的卡不在场/没调过。 */
  onSplitterSettle: (recv: number | null, sendHeight: number | null) => void
}

export function useLogView(options: LogViewOptions) {
  const { pageId, pageRef, call, updateOptions, notify, saveWrapInterval, onSplitterSettle } = options

  // ---- 显示内容（外壳组装：单栏混合 + 按方向折算的两栏，同一条 page_log 流） ----
  const [receiveText, setReceiveText] = useState('')
  // 收发分区显示（票 config-popup/04，「⋯」弹层里的开关）：开 = 数据日志并排
  // 拆「收」「发」两栏，关 = 现状单栏混合（默认）。核心只存选项值
  // （rx_tx_split，ADR 0002 的配置值归核心），过滤显示归外壳——两栏内容是
  // 同一条 page_log 流按方向折算滤出来的两份，始终维护（开关即时生效）。
  const [split, setSplit] = useState(false)
  // 两栏各自的内容（增量按方向折算进来，log 快照对账时整段重拆）。
  const [rxLog, setRxLog] = useState('')
  const [txLog, setTxLog] = useState('')
  // 默认编码 HEX（2026-12-20 用户口径，此前默认 ASCII）：显示格式归核心
  // （hex 键），界面的初始值即默认值，ready 那拍现读落核心（见
  // hexOptionForReady——与 wrap 同款的首启落默认、重连不重置）。
  const [hex, setHex] = useState(true)
  const hexRef = useRef(true)
  const [logMode, setLogMode] = useState(true)
  // 自动换行默认勾选（票 sr-relayout/03，照预览定稿；核心 wrap 键语义原样，
  // 默认值由界面初始 state 落）。
  const [wrap, setWrap] = useState(true)
  // ready 同步用的现读窗口（review 修复）：勾选随人操作翻新，ready 落核心的
  // 一直是此刻界面的值——ready 闭包只随连接生命周期重建，可能落后于最新勾选。
  const wrapRef = useRef(true)
  // 自动换行间隔（review 修复钉单位）：值始终是「毫秒的字符串形」——输入框
  // 中转、落核心的键是 wrap_interval_ms、设置快照 input.wrap_interval 与启动
  // 回读全是毫秒数字的字符串，不再只靠 tooltip 背书。
  const [wrapInterval, setWrapInterval] = useState('200')
  const [paused, setPaused] = useState(false)
  // 「锁定」是纯本地视图态：只管滚动钉底拦不拦，不进核心。
  const [locked, setLocked] = useState(false)
  const [rxCharset, setRxCharset] = useState('gbk')

  const receiveRef = useRef<HTMLTextAreaElement | null>(null)
  const rxPaneRef = useRef<HTMLTextAreaElement | null>(null)
  const txPaneRef = useRef<HTMLTextAreaElement | null>(null)

  // ---- 显示日志的接续：播种状态（logFeed，纯逻辑在 logFeed.ts） ----
  const logRef = useRef(emptyLogFeed())
  // ---- 接收区追加的批量 flush（ui-polish2/06）：page_log 一帧一拼 2MB 字符串
  // 在高吞吐下是每秒几十次的大复制——增量先攒进缓冲，按 rAF 一帧一 flush，
  // trimDisplay 只在 flush 时做一次。「暂停显示」的丢弃路在核心侧，flush 不受
  // 影响；「锁定」只管滚动。票 config-popup/04 起同一批增量按方向折算（块认
  // TX 行前缀，logChunkDirection）分进「收」「发」两栏的缓冲，flush 一并落。 ----
  const pendingAppendRef = useRef('')
  const pendingRxRef = useRef('')
  const pendingTxRef = useRef('')
  const flushTimerRef = useRef<number | null>(null)
  const flushAppend = useCallback(() => {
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
  }, [])
  const applyAppend = useCallback(
    (text: string) => {
      pendingAppendRef.current += text
      if (logChunkDirection(text) === 'tx') {
        pendingTxRef.current += text
      } else {
        pendingRxRef.current += text
      }
      if (flushTimerRef.current === null) {
        flushTimerRef.current = requestAnimationFrame(flushAppend)
      }
    },
    [flushAppend],
  )
  /** 丢弃攒着的半截（对账重来前、卸载时）：种子盖住它之前的一切增量。 */
  const dropPendingAppend = useCallback(() => {
    pendingAppendRef.current = ''
    pendingRxRef.current = ''
    pendingTxRef.current = ''
    if (flushTimerRef.current !== null) {
      cancelAnimationFrame(flushTimerRef.current)
      flushTimerRef.current = null
    }
  }, [])
  /** 对账重来（wire/events.rs 的约定）：log 快照盖住它之前的一切增量。 */
  const resync = useCallback(async () => {
    // 页参数现查现用（票 reorder-stable-identity/02）：换位后 log 认的是
    // key 此刻的位置引用。
    const answer = await call('log', { page: pageRef() })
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
  }, [call, dropPendingAppend, pageRef])

  /** page_log 事件的页内分流（骨架已按帧页号认领，调用前已窄到 page_log）：
   *  增量进缓冲，缺口对账。 */
  const onPageLog = useCallback(
    (event: PageLogEvent) => {
      const step = logFeedStep(logRef.current, event)
      if (step.kind === 'append') {
        applyAppend(step.text)
        return
      }
      if (step.kind === 'resync') {
        void resync()
      }
    },
    [applyAppend, resync],
  )

  /** ready 这拍落核心的 wrap 现值（wrapRef 现读，界面当下的勾选）。 */
  const wrapOptionForReady = useCallback(() => wrapOptionFromState(wrapRef.current), [])
  /** ready 这拍落核心的 hex 现值（hexRef 现读——ready 闭包可能落后于最新
   *  勾选，wrap 的 review 修复同款）。 */
  const hexOptionForReady = useCallback(() => hexRef.current, [])

  // ---- 数据日志卡的选项镜像：开关落 update_options（通路零改动），锁定例外
  //  （纯本地视图态）。 ----
  const toggleSplit = useCallback(
    (on: boolean) => {
      setSplit(on)
      void updateOptions({ rx_tx_split: on })
    },
    [updateOptions],
  )
  const toggleHex = useCallback(
    (on: boolean) => {
      setHex(on)
      hexRef.current = on
      void updateOptions({ hex: on })
    },
    [updateOptions],
  )
  const toggleLogMode = useCallback(
    (on: boolean) => {
      setLogMode(on)
      void updateOptions({ log_mode: on })
    },
    [updateOptions],
  )
  const togglePaused = useCallback(
    (on: boolean) => {
      setPaused(on)
      void updateOptions({ paused: on })
    },
    [updateOptions],
  )
  const changeRxCharset = useCallback(
    (value: string) => {
      setRxCharset(value)
      void updateOptions({ rx_charset: value })
    },
    [updateOptions],
  )
  const toggleWrap = useCallback(
    (on: boolean) => {
      setWrap(on)
      wrapRef.current = on
      void updateOptions({ wrap: on })
    },
    [updateOptions],
  )
  // 「锁定」不落核心：只翻本地态（滚动钉底的 effect 读它）。
  const toggleLocked = useCallback((on: boolean) => {
    setLocked(on)
  }, [])

  /** 自动换行间隔落定：非法回默认且输入框 visibly 回去（旧版的行为）。 */
  const settleWrapInterval = useCallback(() => {
    const value = intervalOr(wrapInterval, WRAP_INTERVAL)
    setWrapInterval(String(value))
    void updateOptions({ wrap_interval_ms: value })
    saveWrapInterval(String(value))
  }, [updateOptions, saveWrapInterval, wrapInterval])

  /** 清空接收缓冲：单栏混合与两栏一起清（整栏语义）。 */
  const clearReceive = useCallback(() => {
    setReceiveText('')
    setRxLog('')
    setTxLog('')
    // 清空有反馈（ui-polish2/02）：缓冲最长 2MB，用户得知道清空生效了。
    notify('已清空接收缓冲', undefined, 'ok')
  }, [notify])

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
    // 量好的当下尺寸交给存档通路（读改写与排队留页面，接缝传值不传 ref）。
    onSplitterSettle(
      recvHeightRef.current,
      sendAreaRef.current?.getBoundingClientRect().height ?? null,
    )
  }

  // ---- TCP Server 客户端栏：选一个或「全部」断开；断不存在的对端核心不出错 ----
  const [selectedClient, setSelectedClient] = useState('__all__')
  const disconnectClient = useCallback(async () => {
    const peer = selectedClient === '__all__' ? '' : selectedClient
    const answer = await call('disconnect_client', { page: pageId, peer })
    if (answer.ok) {
      notify(peer === '' ? '已断开全部客户端' : `已断开 ${peer}`, undefined, 'ok')
    } else if (answer.error !== null) {
      notify(answer.error, undefined, 'danger')
    }
  }, [call, notify, pageId, selectedClient])

  return {
    // 接续（页面经 usePageShell 的 onPageEvent/ready 转接）
    onPageLog,
    resync,
    dropPendingAppend,
    wrapOptionForReady,
    hexOptionForReady,
    // 显示内容与卡头选项镜像
    receiveText,
    rxLog,
    txLog,
    split,
    toggleSplit,
    hex,
    toggleHex,
    logMode,
    toggleLogMode,
    paused,
    togglePaused,
    locked,
    toggleLocked,
    rxCharset,
    changeRxCharset,
    wrap,
    toggleWrap,
    wrapInterval,
    setWrapInterval,
    settleWrapInterval,
    // 滚动钉底的目标（页面挂到单栏文本域/两栏）
    receiveRef,
    rxPaneRef,
    txPaneRef,
    // 分隔条（refs 页面挂；高度存档走 onSplitterSettle 的值传递，ref 不外露）
    recvHeight,
    dragging,
    pageRootRef,
    receiveAreaRef,
    sendAreaRef,
    onSplitterDown,
    onSplitterMove,
    onSplitterUp,
    applyRecvHeight,
    // 清空与客户端栏
    clearReceive,
    selectedClient,
    setSelectedClient,
    disconnectClient,
  }
}
