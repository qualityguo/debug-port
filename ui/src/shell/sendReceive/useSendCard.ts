// 发送卡的状态机与接线（票 arch-deepening-2/03，spec 决定 2）：收发页六
// cluster 中的「发送窗口」收拢到一处——发送框的节流同步（人打字 → send_text
// 进核心；核心那份被 AI 写了经轮询读回，echoMatch 挂接侧）、doSend 编排
// （HEX/ASCII、转义解析、自动回车）、发送选项镜像（编码/转义/自动回车/校验和/
// 发送字符集，开关走注入的 updateOptions）、循环发送（开关 + 周期落定 + 断开
// 弹回的 autosendOff）、文件数据源簇（对话框开合、挑选/取消、核心侧路径被清
// 的勾回弹、send_file 沿对齐）。
// 纪律：
// - 本地接口一字不动：发送选项全归核心（ADR 0002）、照旧走 update_options；
//   send/select_path 参数照旧。校验和的追加在核心侧（send_checksum 选项），
//   外壳只管接线。
// - 接受依赖，不创造依赖：call/updateOptions/notify/设置写回/UDP 记忆由页面
//   注入；udpRemote 的 atom 留在页面（连接簇的 connectWithForm 也用它），hook
//   只拿只读值与窄化的写回通路（rememberUdpRemote）。
// - 卡头与卡体的 JSX 留在页面；定时发送弹层的开合（互斥集 'autosend' 位）归
//   外壳的 pop registry（票 arch-deepening-2/04），hook 只供开关与周期。
import { useCallback, useEffect, useRef, useState } from 'react'
import type { SendChecksum } from '../../generated/SendChecksum'
import type { NoticeTone } from '../notice'
import { escapeForCore, intervalOr, receiveSendText, splitRemote, type SendBoxEcho } from './logic'

type CallAnswer = { ok: boolean; error: string | null; result: unknown }
type Notify = (text: string, durationMs?: number, tone?: NoticeTone) => void

/** 循环周期：默认 3000 毫秒（附录 C 第 4 条的行为修正），范围 10..=3,600,000。 */
const AUTOSEND_INTERVAL = { min: 10, max: 3_600_000, fallback: 3000 }
/** 发送框内容同步进核心的节流：人打字不必每键一调。 */
const SEND_TEXT_SYNC_MS = 300

export interface SendCardOptions {
  /** 页 id（update_options 的 send_text 路、send、select_path 都带）。 */
  pageId: string
  /** 核心的发送框内容（轮询的 page.send_text）：别人写了，框跟着走。 */
  sendTextFromCore: string
  /** 核心的数据源开关（page.send_file）：沿对齐，也是初始值（刷新后如实）。 */
  sendFileFromCore: boolean
  /** 核心的选中路径（page.selected_path）：被清的沿上数据源勾回弹。 */
  selectedPath: string | null | undefined
  /** 这页是不是 UDP（doSend 的目标拦截与历史记忆只在 UDP）。 */
  isUdp: boolean
  /** UDP 的发送目标（只读；atom 留页面，连接簇共用）。 */
  udpRemote: string
  call: (method: string, params: unknown) => Promise<CallAnswer>
  updateOptions: (patch: Record<string, unknown>) => Promise<boolean>
  notify: Notify
  /** 循环周期的设置写回通路（input.loop_interval；读改写与并发排队留页面）。 */
  saveLoopInterval: (value: string) => void
  /** UDP 远程主机的记忆写回（net.udp_remotes 的读改写与历史列表 setState
   *  留页面）。 */
  rememberUdpRemote: (remote: string) => void
}

export function useSendCard(options: SendCardOptions) {
  const {
    pageId,
    sendTextFromCore,
    sendFileFromCore,
    selectedPath,
    isUdp,
    udpRemote,
    call,
    updateOptions,
    notify,
    saveLoopInterval,
    rememberUdpRemote,
  } = options

  // ---- 发送区 atoms ----
  const [sendText, setSendText] = useState('')
  // 默认编码 HEX（2026-12-20 用户口径，此前默认 ASCII）：发送框内容按 HEX
  // 字节解析（非法字符报错）；选项镜像归核心（send_hex 键），ready 那拍现读
  // 落核心（见 sendHexOptionForReady）。
  const [sendHex, setSendHex] = useState(true)
  const sendHexRef = useRef(true)
  const [sendEscape, setSendEscape] = useState(false)
  // 数据源的初始值直接取页面状态（票 config-popup/05：卡头图标与小片的首帧
  // 就要如实——刷新后核心还开着数据源时图标得亮、小片得在场）；随后的沿上
  // 对齐仍走下面的 effect（票 26 的语义不变）。
  const [sendFile, setSendFile] = useState(sendFileFromCore)
  const [sendNewline, setSendNewline] = useState(false)
  const [checksum, setChecksum] = useState<SendChecksum>('off')
  const [autosend, setAutosend] = useState(false)
  const [autosendInterval, setAutosendInterval] = useState('3000')
  const [txCharset, setTxCharset] = useState('gbk')
  const sendRef = useRef<HTMLTextAreaElement | null>(null)
  const sendTextRef = useRef('')
  /** 发送框的读回观察（票 25）：框内容、观察到的核心值、在路上的同步。 */
  const echoRef = useRef<SendBoxEcho>({ box: '', known: '', pending: null })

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
            page: pageId,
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
    [call, pageId, setSendBox],
  )
  /** 丢弃在路上的节流同步（连接关闭时）：别再往已关的连接上打。 */
  const dropPendingSync = useCallback(() => {
    if (sendSyncTimer.current !== null) {
      clearTimeout(sendSyncTimer.current)
      sendSyncTimer.current = null
    }
  }, [])

  // ---- 页面状态读回（票 25）：核心的发送框被别人（AI）写了，界面的框跟着走。 ----
  useEffect(() => {
    const next = receiveSendText(echoRef.current, sendTextFromCore)
    if (next === echoRef.current) {
      // 自家同步在路上或自家回声：不跟。注意不能拿 next.box 回写输入框——
      // 被忽略时 next 是旧观察（box 可能还是打字前的值），回写会把刚敲的字清掉。
      return
    }
    echoRef.current = next
    setSendBox(next.box)
  }, [sendTextFromCore, setSendBox])

  // ---- 发送选项镜像：开关落 update_options（通路零改动） ----
  const toggleSendHex = useCallback(
    (on: boolean) => {
      setSendHex(on)
      sendHexRef.current = on
      void updateOptions({ send_hex: on })
    },
    [updateOptions],
  )
  const toggleSendEscape = useCallback(
    (on: boolean) => {
      setSendEscape(on)
      void updateOptions({ send_escape: on })
    },
    [updateOptions],
  )
  const toggleSendNewline = useCallback(
    (on: boolean) => {
      setSendNewline(on)
      void updateOptions({ send_newline: on })
    },
    [updateOptions],
  )
  const changeChecksum = useCallback(
    (value: SendChecksum) => {
      setChecksum(value)
      void updateOptions({ send_checksum: value })
    },
    [updateOptions],
  )
  const changeTxCharset = useCallback(
    (value: string) => {
      setTxCharset(value)
      void updateOptions({ tx_charset: value })
    },
    [updateOptions],
  )

  // ---- 发送（人点按钮 / Ctrl+Enter）：与人工点击同一条接口路（send 命令） ----
  const doSend = useCallback(async () => {
    // UDP 先拦发送目标（双地址模型：远程主机栏只管发往哪儿；核心侧也会权威拦一遍）。
    if (isUdp && splitRemote(udpRemote) === null) {
      notify('远程主机要填成 IP:端口', undefined, 'danger')
      return
    }
    const text = sendTextRef.current
    const params: Record<string, unknown> = {
      page: pageId,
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
    if (isUdp && udpRemote !== '') {
      rememberUdpRemote(udpRemote)
    }
  }, [call, isUdp, notify, pageId, rememberUdpRemote, sendEscape, sendHex, sendNewline, udpRemote])

  // ---- 循环发送（票 ui-availability/02）：开关随操作区置灰，「未连接勾选弹回
  //  提示」的守卫随真 disabled 退场（spec 决定 2）。核心语义（开启那刻周期
  //  定死）不动；断开时的弹回在页面（连接态的沿归页面观察）。 ----
  const toggleAutosend = useCallback(
    async (on: boolean) => {
      setAutosend(on)
      await updateOptions({ autosend: on })
    },
    [updateOptions],
  )
  /** 连接断开的界面侧弹回：循环发送的勾随核心一起停（页面在断开的沿上调）。 */
  const autosendOff = useCallback(() => {
    setAutosend(false)
  }, [])

  /** ready 这拍落核心的 send_hex 现值（sendHexRef 现读——ready 闭包可能
   *  落后于最新勾选，wrap 的 review 修复同款）。 */
  const sendHexOptionForReady = useCallback(() => sendHexRef.current, [])

  /** 循环周期的间隔输入落定：非法回默认且输入框 visibly 回去（旧版的行为）。 */
  const settleAutosendInterval = useCallback(() => {
    const value = intervalOr(autosendInterval, AUTOSEND_INTERVAL)
    setAutosendInterval(String(value))
    void updateOptions({ autosend_interval_ms: value })
    saveLoopInterval(String(value))
  }, [updateOptions, saveLoopInterval, autosendInterval])

  // ---- 文件选择对话框（票 22）：只剩数据源在挑（记录/保存的挑路径归
  //  useSavePanel 的 saveDialog 'live'/'now'，终端页同款；列目录通路
  //  save.listDir 也归 hook） ----
  const [fileDialog, setFileDialog] = useState<null | 'source'>(null)

  // ---- 文件数据源：图标点击先开对话框挑文件（票 22 的流程；票 config-popup/05
  //  起入口是卡头图标、「×」小片走取消）；取消 = 连路径一起清（旧
  //  on_send_file_toggled(False) 的语义，send_file_path: '' 让核心两份状态
  //  同步清掉）。保存 = select_path 存进核心，再开数据源。勾着开对话框：保存
  //  成功才点亮，取消就还是没选（界面状态和实际一致）。 ----
  const openFileDialog = useCallback(() => {
    setFileDialog('source')
  }, [])
  const toggleSendFile = useCallback(
    (on: boolean) => {
      if (!on) {
        setSendFile(false)
        void updateOptions({ send_file_path: '', send_file_source: false })
        return
      }
      setFileDialog('source')
    },
    [updateOptions],
  )

  const pickSourceFile = useCallback(
    async (path: string) => {
      setFileDialog(null)
      await call('select_path', { page: pageId, path })
      const ok = await updateOptions({ send_file_source: true })
      setSendFile(ok)
    },
    [call, pageId, updateOptions],
  )

  const cancelSourceFile = useCallback(() => {
    // 取消选择：什么都不选，勾保持没勾上（路径留在核心不动——记录可能用着）。
    setFileDialog(null)
  }, [])

  // 核心那头的选中路径被清（AI 经 update_options 给空路径、或别的入口
  // select_path 空串）时数据源的勾跟着取消——路径与数据源是同一份状态的双向
  // 同步（票 15 的语义）。只在「从有到无」的变化沿上取消：路径本来就没有不算。
  // setState 挪到微任务里（效果里同步 setState 会级联渲染，lint 也拦）。
  const lastPath = useRef<string | null | undefined>(selectedPath)
  useEffect(() => {
    const previous = lastPath.current
    lastPath.current = selectedPath
    if (previous != null && selectedPath == null) {
      void Promise.resolve().then(() => setSendFile(false))
    }
  }, [selectedPath])

  // 数据源的开关绑定页面状态（票 26，性质同票 25 的 send_text）：核心报的就
  // 是入口的值——外壳刷新后核心还开着数据源时勾如实亮着、不再说「没选」。
  // 只在页面状态变化的沿上对齐，流程里的乐观更新（保存成功才亮、失败弹回）
  // 不受影响：轮询值反映的已是操作后的真相。记录开合的同款对齐归
  // useSavePanel（票 arch-deepening-2/01）。
  useEffect(() => {
    void Promise.resolve().then(() => setSendFile(sendFileFromCore))
  }, [sendFileFromCore])

  return {
    // 发送框（打字路 + 读回路都归 hook；textarea ref 页面挂）
    sendText,
    sendRef,
    syncSendBox,
    dropPendingSync,
    // 发送选项镜像
    sendHex,
    toggleSendHex,
    sendHexOptionForReady,
    sendEscape,
    toggleSendEscape,
    sendNewline,
    toggleSendNewline,
    checksum,
    changeChecksum,
    txCharset,
    changeTxCharset,
    // 发送编排
    doSend,
    // 循环发送（弹层开合归外壳的互斥集，票 arch-deepening-2/04）
    autosend,
    toggleAutosend,
    autosendOff,
    autosendInterval,
    setAutosendInterval,
    settleAutosendInterval,
    // 文件数据源簇
    sendFile,
    openFileDialog,
    toggleSendFile,
    fileDialog,
    pickSourceFile,
    cancelSourceFile,
  }
}
