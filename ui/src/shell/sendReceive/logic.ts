// 收发页自己的纯逻辑（票 20）。核心管语义（解码、HEX、校验、循环发送的判定），
// 这里只放界面这一侧的规则：历史记忆、间隔与端口的校验、转义预加倍、显示裁剪、
// 串口扫描提示、TX 行剥前缀。行为权威是旧代码（ADR 0004），向量见附录 A.3/B。

import { parsePortNumber } from '../portInput'

/** 历史列表上限（旧版 `hosts[:8]`，与核心 settings 的 HISTORY_LIMIT 同值）。 */
export const HISTORY_LIMIT = 8

/**
 * 历史记忆规则（旧版 send_receive 的三行）：去掉和本条相同的旧项、新的排最前、
 * 最多 8 条。与核心 `remember_history` 同一条规则，历史写回 `set_settings`。
 */
export function rememberHistory(history: ReadonlyArray<string>, entry: string): string[] {
  const out = history.filter((item) => item !== entry)
  out.unshift(entry)
  out.length = Math.min(out.length, HISTORY_LIMIT)
  return out
}

/**
 * 端口输入的拦法（「非法端口被拦」）：1..=65535 的整数才算端口。
 * 与终端页的 SSH 端口框共用一份规则（portInput.ts，评审 C）；
 * 合法返回数值，其余 null——调用方拦下这次连接并提示。
 */
export { parsePortNumber as parsePort } from '../portInput'

/**
 * UDP 远程主机字段的拆法（评审 I 从页面搬进纯逻辑）：`IP:端口` 按最后一个
 * 冒号拆开，主机空着或端口不是 1..65535 的整数都拆不开（null）——调用方提示
 * 「远程主机要填成 IP:端口」，拦下这次连接，什么都不发。
 */
export function splitRemote(text: string): { host: string; port: number } | null {
  const at = text.lastIndexOf(':')
  if (at <= 0) {
    return null
  }
  const host = text.slice(0, at)
  const port = parsePortNumber(text.slice(at + 1))
  if (host === '' || port === null) {
    return null
  }
  return { host, port }
}

/** 周期类输入的合法范围与回退值（附录 A.3：默认 200/3000，范围 10..=3,600,000）。 */
export interface IntervalRule {
  min: number
  max: number
  fallback: number
}

/**
 * 间隔输入落定：整数且在范围内用原值，否则回默认（非法回退由页面判——核心
 * update_options 同样校验，这里先拦是为了让输入框 visibly 回到默认值）。
 */
export function intervalOr(text: string, rule: IntervalRule): number {
  if (!/^\d+$/.test(text)) {
    return rule.fallback
  }
  const value = Number(text)
  return value >= rule.min && value <= rule.max ? value : rule.fallback
}

/**
 * ASCII 发送、解析转义关着时，把反斜杠预加倍再交给核心：send 命令那条路
 * 恒做一遍 parse_escapes（票 14 的 fill_text 语义），加倍后解析恰好还原原文，
 * 字节与旧版「转义关着原样发」一致。转义开着时原样交。
 */
export function escapeForCore(text: string, escapeOn: boolean): string {
  return escapeOn ? text : text.replaceAll('\\', '\\\\')
}

/**
 * 文件名小片的折算（票 config-popup/05）：数据源路径显末段（文件名），
 * 全文由小片的 title 悬停兜底。没有斜杠（相对名）原样。
 */
export function fileChipName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/**
 * 显示文本超上限裁掉前一半（附录 A.3 的 MAX_TEXT_LEN 两百万，与核心 DisplayLog
 * 同一条裁法）。核心已裁它自己那份日志，增量推送不受影响；界面攒的那份也要
 * 对齐同一条规则，长时间开着界面才不卡。
 *
 * 快路径：UTF-16 长度不小于字符数，长度没超限就不用数。
 */
export function trimDisplay(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text
  }
  let count = 0
  // 按码点数一遍（迭代器撕不开代理对），只为裁剪点找字符边界。
  for (const _ch of text) {
    void _ch
    count++
  }
  if (count <= maxChars) {
    return text
  }
  const cut = Math.floor(count / 2)
  let index = 0
  let seen = 0
  for (const ch of text) {
    if (seen === cut) {
      break
    }
    index += ch.length
    seen++
  }
  return text.slice(index)
}

/**
 * 串口数量变化的状态栏提示。`previous` 是上一次扫描的数量，还没扫过是 null
 * （第一次扫描不提示）；数量没变也不提示。
 */
export function serialScanNotice(previous: number | null, current: number): string | null {
  if (previous === null || previous === current) {
    return null
  }
  return `串口设备有变化：现在 ${current} 个`
}

/**
 * 串口连接表单的形状：五个控件各存一个字符串（票 03 起波特率是下拉框，取值
 * 只在 BAUD_RATES 里）。收发页的 useState 与 serialConnectParams 的形参共用
 * 这一份声明（评审修复：两处各写一遍的内联形状收拢一处）。
 */
export interface SerialConnectForm {
  baud: string
  dataBits: string
  stopBits: string
  parity: string
  flowControl: string
}

/** 核心认的串口连接参数：数值类换数，wire 标签原样（connect 的五个可选字段）。 */
export interface SerialConnectParams {
  baud: number
  data_bits: number
  stop_bits: number
  parity: string
  flow_control: string
}

/**
 * 串口连接参数的组装（票 03）：表单里存的字符串换核心认的那份。数值类
 * （波特率/数据位/停止位）在此 Number 成数，wire 标签（校验/流控）原样。
 * 波特率自票 03 起是下拉框，取值只在 BAUD_RATES 里（自由文本的界外值路径
 * 退场），文本校验随之不需要——非法值核心的 SerialParams::apply 仍会拒。
 */
export function serialConnectParams(form: SerialConnectForm): SerialConnectParams {
  return {
    baud: Number(form.baud),
    data_bits: Number(form.dataBits),
    stop_bits: Number(form.stopBits),
    parity: form.parity,
    flow_control: form.flowControl,
  }
}

/**
 * 发送框的读回观察：界面框当下的内容、上一次观察到的核心值、自己正在同步
 * 路上的一份（null = 没有）。
 */
export interface SendBoxEcho {
  box: string
  known: string
  pending: string | null
}


/**
 * 分隔条（票 23）的最小高度：接收区（设置行加文本域）与发送区各自至少留这么多
 * 像素，再怎么拖也不挤没。数值对着样式里两块的最小内容高度（App.css），放宽了
 * 一点当余量。
 *
 * 发送侧的 170（2026-12-19 从 150 抬起）对齐 SEND_CARD_MIN_PX：这 170 是从
 * 页根高度里扣的，页脚按钮（~24px）、AI 意图行（~29px）、分隔条（4px）、卡间
 * 缝（~12px）都要从中过一道（现夹回归实测 150 时发送卡只到手 ~82px），要保
 * 证发送卡到手 ≥ 100（SEND_CARD_MIN_PX），页级就得 100 + ~69 ≈ 170。
 * 两数同升同降——logic.test 钉死了这对值。
 */
export const SPLITTER_MIN_RECV_PX = 140
export const SPLITTER_MIN_SEND_PX = 170

/**
 * 发送卡自身的最小高（2026-12-19 用户口径「数据发送栏设最小高度」）：装下
 * 卡头（35px + 下距 2px）+ 一道缝（8px）+ 发送框一整行可见（20.5px 行高 +
 * 16px 内衬 + 2px 描边）+ 卡底衬垫（10px）≈ 96，取整 100 留一点呼吸感。
 * 消费点两处同源：页面给发送卡的内联 minHeight（分隔条有记忆时，内联会盖
 * CSS 类）与 App.css `.send-area` 的 min-height（无记忆路径 + 极端小窗兜底）。
 * themeCss.test 钉住 CSS 侧的 100px。
 */
export const SEND_CARD_MIN_PX = 100

/**
 * 拖动落定：拖出来的接收区高度夹在 [接收区最小, 容器高 - 发送区最小] 里，
 * 容器太小时退到接收区最小（发送区那半边让它先委屈着）。小数取整——存进设置
 * 的是整数（window/splitter 的 Vec<u32>），再取出来才不会差半个像素。
 */
export function clampSplitter(desired: number, containerHeight: number): number {
  const rounded = Math.round(desired)
  const maxRecv = Math.max(SPLITTER_MIN_RECV_PX, containerHeight - SPLITTER_MIN_SEND_PX)
  return Math.min(Math.max(rounded, SPLITTER_MIN_RECV_PX), maxRecv)
}

/** 设置里 `window/splitter` 的形状：[接收区高度, 发送区高度]，像素（旧键 window/*）。 */
export interface SplitterHeights {
  recv: number
  /** 存档里没有的半边（只有一格的旧档、手改的文件）：发送区照布局自己的走法。 */
  send: number | null
}

/**
 * 读设置：第一格是接收区高度，正整数才算数；空表、零、负数、小数都不认，
 * 返回 null——页面照默认布局走（接收区吃掉剩下的空间）。
 */
export function splitterFromSettings(splitter: number[] | undefined): SplitterHeights | null {
  const recv = splitter?.[0]
  if (recv === undefined || !Number.isInteger(recv) || recv <= 0) {
    return null
  }
  const send = splitter?.[1]
  return {
    recv,
    send: send !== undefined && Number.isInteger(send) && send > 0 ? send : null,
  }
}

/** 写设置：两个高度凑一对存档（旧版 QSplitter 存的就是两段的尺寸）。 */
export function splitterToSettings(recv: number, send: number): [number, number] {
  return [Math.round(recv), Math.round(send)]
}

/**
 * 页面状态报来新的 send_text（票 25：发送框绑定页面状态，替换 TX 行反推的
 * 近似）：核心那份变了、又不是自己正在写的，就是别人（AI 或别的会话）写了
 * 发送框——界面的框跟着走，观察值一起翻新。自己写的回声（值没变）或同步
 * 在路上时报来的旧值不动。
 */
export function receiveSendText(echo: SendBoxEcho, incoming: string): SendBoxEcho {
  if (echo.pending !== null) {
    return echo // 自己的同步在路上：报来的多半是写之前的旧值，不跟
  }
  if (incoming === echo.known) {
    return echo // 没变：自己 send/同步落地的回声
  }
  return { box: incoming, known: incoming, pending: null }
}

// ---- 票 1（sr-recall e2e 抖动）的根因修复：设置读改写收口 ----

/** 设置存取器的形状：只收发页用得到的键，window.splitter 可缺（读回宽容）。 */
export interface SettingsSlice {
  net: { udp_remotes: string[] }
  input: { wrap_interval: string }
}

/**
 * 设置读改写的串行存取器（票 1 回归钉所在）。
 *
 * 旧实现的三条丢更新路，全部收口在这里：
 * 1. save 是 fire-and-forget 的并发读改写——UDP 远程历史的写回被紧随其后的
 *    间隔落盘写（拿着不含该历史的旧快照）整份顶掉，刷新后历史回不来。
 *    → 所有 save 排成一条队，后一笔的 mutate 看到前一笔落盘后的全量。
 * 2. 快照还没播种回来时第一笔写直接跳过（「下次改动带上」不成立：历史归并
 *    只发生在当次的 mutate 里）→ 快照缺席就现读现写，绝不空手返回。
 * 3. 迟到的播种（get_settings 是写入前发出去的）把已落盘的快照回退 →
 *    adopt 只在快照还空着时采纳。
 * 分隔条那条要现读（别的壳随时写过全量，陈旧快照会把别的键顶回去）→
 * saveFresh 总是现读。
 */
export interface SettingsSaver<S extends SettingsSlice> {
  /** 当前快照（落盘回答是权威全量）；还没读到过是 null。 */
  snapshot(): S | null
  /** 播种：只在快照还空着时采纳，避免陈旧读覆盖新写。 */
  adopt(value: S): void
  /** 读改写：拿当前快照（缺席则现读），串行排队落盘。 */
  save(mutate: (draft: S) => void): Promise<void>
  /** 读改写：无论快照在不在都现读一份最新全量，串行排队落盘。 */
  saveFresh(mutate: (draft: S) => void): Promise<void>
}

/**
 * 全量设置写的**跨写者**串行队列（票 panel-create-draft/03）。票 23 的
 * saver 只排自己实例内的写；但全量写者不止 saver——外壳的页签写回
 * （App 的 tabs effect）是裸的「读全量→写全量」，与任何 saver 实例并发时，
 * 二者的读/写两拍可以交错（A 读、B 读、A 写、B 写 → B 拿 A 写之前的快照
 * 整份顶回去），草稿确认那拍正好同时触发两条（参数记忆 + 新建页签的
 * tabs 写回），e2e 各项记忆场景就此偶发丢键。全部浏览器侧写者跑在同一
 * 条 JS 线程上，这条模块级队列就是全序；core 侧的 update_options 是
 * 单消息按键合并，与本队列的先后仍可能交错（残余风险记在票 03）。
 */
let settingsWriteTail: Promise<unknown> = Promise.resolve()

export function serializeSettingsWrite<T>(task: () => Promise<T>): Promise<T> {
  const next = settingsWriteTail.then(task, task)
  settingsWriteTail = next.catch(() => {})
  return next
}

export function createSettingsSaver<S extends SettingsSlice>(
  read: () => Promise<S>,
  write: (draft: S) => Promise<S>,
): SettingsSaver<S> {
  let current: S | null = null
  let tail: Promise<unknown> = Promise.resolve()

  const queued = (task: () => Promise<void>): Promise<void> => {
    const next = tail.then(task, task)
    tail = next.catch(() => {})
    return next
  }

  const saveWith = (mutate: (draft: S) => void, fresh: boolean): Promise<void> =>
    queued(() => serializeSettingsWrite(async () => {
      if (current === null || fresh) {
        const value = await read()
        if (current === null || fresh) {
          current = value
        }
      }
      const draft = structuredClone(current)
      mutate(draft)
      current = await write(draft)
    }))

  return {
    snapshot: () => current,
    adopt: (value) => {
      if (current === null) {
        current = value
      }
    },
    save: (mutate) => saveWith(mutate, false),
    saveFresh: (mutate) => saveWith(mutate, true),
  }
}

/** 自动换行的界面默认（票 sr-relayout/03：核心 wrap 键原样，默认值由界面初始
 *  state 落，首启默认勾选）。 */
export const DEFAULT_WRAP = true

/** 连接 ready 这拍往核心落的 wrap 值（review 修复的测试缝）。
 *
 *  策略是「以界面当前 state 为准同步」：首次 ready 时界面 state 就是默认
 *  （DEFAULT_WRAP），落下去即「首启默认勾选」；用户取消勾选后，界面与核心
 *  都持着 false，之后的重连（ready 再次被叫）只会再落 false——不再像旧实现
 *  那样无条件落 wrap:true、把用户取消的勾选强改回去（spec story 19「重布局
 *  不改变任何接口语义」）。组件侧经 ref 现读界面 state（ready 闭包只随连接
 *  生命周期重建，可能落后于最新勾选）；向量见 logic.test.ts，「取消后重连
 *  不被重置」的端到端属重连场景（sr.spec 未覆盖重连），以这条单测缝为准。 */
export function wrapOptionForReady(uiWrap: boolean): boolean {
  return uiWrap
}

// ---- 编码下拉的折算（review 修复：rx/tx 两份同构下拉收拢进 EncodingSelect，
//   boolean ↔ 下拉 value 的换算收敛在这一处） ----

/** 编码下拉的两个值（ASCII/HEX 二选一）。 */
export type Encoding = 'ascii' | 'hex'

/** 布尔 → 下拉 option 的 value（受控 value 的折算）。 */
export function encodingToValue(hex: boolean): Encoding {
  return hex ? 'hex' : 'ascii'
}

/** 下拉 option 的 value → 布尔（onChange 的折算；不认识的值落 ASCII）。 */
export function encodingFromValue(value: string): boolean {
  return value === 'hex'
}

// ---- 收发分区显示的方向折算（票 config-popup/04）：显示日志条目带方向标记
//   （日志行前缀里的 RX/TX，log_prefix 的形状），外壳按选项把增量滤进「收」
//   「发」两栏；关 = 现状单栏混合。核心 wire 零改动。 ----

/** TX 行前缀的形状（crates/dbg-core/src/log_prefix.rs：`[时:分:秒.毫秒] [TX]`，
 *  对端在后不参与判定）。认行首——正文里出现的 RX/TX 字样不算标记。 */
const TX_LINE = /^\[\d{2}:\d{2}:\d{2}\.\d{3}\] \[TX\]/

/** 一块日志增量（page_log 事件的 text，一次一帧）落在哪一栏：带 TX 前缀归
 *  「发」；不带前缀的块只可能是非日志模式的接收数据与补的换行（TX 补行永远
 *  带前缀），归「收」。 */
export function logChunkDirection(text: string): 'rx' | 'tx' {
  return TX_LINE.test(text) ? 'tx' : 'rx'
}

/** 整段日志（log 快照，对账重来的路）按行拆两栏：逐行带换行切开，TX 行归
 *  「发」，其余归「收」，各自保持原序、拼回原样字节。 */
export function splitLogColumns(text: string): { rx: string; tx: string } {
  let rx = ''
  let tx = ''
  for (const line of text.split(/(?<=\n)/)) {
    if (TX_LINE.test(line)) {
      tx += line
    } else {
      rx += line
    }
  }
  return { rx, tx }
}
