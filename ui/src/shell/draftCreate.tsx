// 新建草稿（票 panel-create-draft/01）：面板建页的第一拍。面板打开默认就是
// 展开的草稿（票 device-pop-cap/01 的用户裁决：返回按钮撤掉，种类 TAB 只做
// 切换，Esc/点外收面板即丢弃）——该种类的连接参数表单，「新建并连接」确认
// 才把建页意图交回外壳（new_page → 自动选中 → connect 的既有通路，外壳排
// 顺序），核心零痕迹——草稿是外壳纯视图态（ADR 0002 同面板开合：参数确认
// 前不进核心、不持久化）。
//
// 表单与两页面的连接段同源：串口五参数行与设备下拉就是 connFields 那一份
// （收发页/终端页/草稿三处同一份 JSX），选项表与默认值归 serialOptions 的一
// 份。草稿恒是配置态——还没有页面，没有连接三态，字段永远可编辑，置灰只在
// 「新建并连接」上（完整性判定）。确认时 connect 参数的组装与对应页面
// toggleConnection 的载荷逐字段一致：收发页串口带全参数、网络三型带 host/port，
// 终端页串口只发设备、SSH 带凭据；收发页的端口/远程主机历史写回也照页面
// 那一拍走（连接时记，不预记）。
import { useEffect, useState } from 'react'
import { DeviceSelect, SerialParamRows } from './connFields'
import { connTypeLabel } from './tabSummary'
import {
  createSettingsSaver,
  parsePort,
  rememberHistory,
  serialConnectParams,
  type SerialConnectForm,
  type SettingsSaver,
} from './sendReceive/logic'
import { parseSshPort } from './terminalForm'
import {
  deviceOptions,
  DEFAULT_BAUD,
  DEFAULT_DATA_BITS,
  DEFAULT_FLOW_CONTROL,
  DEFAULT_PARITY,
  DEFAULT_STOP_BITS,
} from './serialOptions'
import type { Settings } from '../generated/Settings'
import type { NoticeTone } from './notice'

/** 草稿的页面种类（new_page 的 plugin 值，外壳按它建页）。 */
export type DraftKind = 'send_receive' | 'terminal'

/** 串口扫描的节奏照收发页（旧版定时轮询，2 秒）：草稿开着的窗口里设备
 *  插拔如实跟进；数量变化的提示不送——那是页面的缝，草稿保持安静。 */
const SERIAL_SCAN_MS = 2000

interface SerialPort {
  port: string
  description: string | null
}

/** 收发页四型（收发页连接段同款的值与序）；界面标签归 tabSummary 的
 *  connTypeLabel（页签摘要同源）。 */
const SR_TYPES = ['serial', 'tcp-client', 'tcp-server', 'udp'] as const
type SrType = (typeof SR_TYPES)[number]

/** 历史读改写只收发页那一拍用得到（SettingsSlice 要求的最小形状，照收发页
 *  的 SettingsShape 折半——input 键是切片约束要的，草稿不读写它）。 */
type SettingsShape = Pick<Settings, 'net' | 'input'>

interface CallAnswer {
  ok: boolean
  error: string | null
  result: unknown
}

interface Props {
  kind: DraftKind
  /** 外壳自己的连接（App 包出来的一份）：扫描、地址枚举、历史读改写都走
   *  它——草稿还没有自己的页面，页面的连接句柄这里没有也不需要。 */
  call: (method: string, params: unknown) => Promise<CallAnswer>
  notify: (text: string, durationMs?: number, tone?: NoticeTone) => void
  /** 确认：connect 参数（page/open 之外的部分）组装好了交外壳；new_page 与
   *  connect 的先后、页签选中、面板收起、提示都归外壳。 */
  onConfirm: (connect: Record<string, unknown>) => void
}

export function DraftCreate({ kind, call, notify, onConfirm }: Props) {
  // ---- 表单状态（默认值照对应页面连接段的首帧：串口五样 DEFAULT_*、SSH
  //  127.0.0.1/22/root/空、端口等设置读回再盖）。收发页与终端页各持一套，
  //  ConfigPanel 按 kind 重挂（key），两套互不串。 ----
  const [srType, setSrType] = useState<SrType>('serial')
  const [mode, setMode] = useState<'serial' | 'ssh'>('serial')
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
  const [listenAddr, setListenAddr] = useState('')
  const [sshHost, setSshHost] = useState('127.0.0.1')
  const [sshPort, setSshPort] = useState('22')
  const [sshUser, setSshUser] = useState('root')
  const [sshPassword, setSshPassword] = useState('')
  const [serialPorts, setSerialPorts] = useState<SerialPort[]>([])
  const [addresses, setAddresses] = useState<string[]>([])
  const [hostHistory, setHostHistory] = useState<string[]>([])

  // 草稿恒是配置态（还没有页面，没有连接三态可言）：表单字段永远可编辑，
  // 置灰只落在「新建并连接」上——看下面自己的完整性判定。
  const isSerial =
    kind === 'send_receive' ? srType === 'serial' : mode === 'serial'

  // ---- 串口扫描（收发页的节奏）：进串口形态先扫一遍、之后定时轮询。 ----
  const scanSerial = async () => {
    const answer = await call('list_serial_ports', {})
    if (!answer.ok) {
      return
    }
    const result = answer.result as { ports?: SerialPort[] } | null
    setSerialPorts(result?.ports ?? [])
  }

  useEffect(() => {
    if (!isSerial) {
      return
    }
    // setState 在 WebSocket 回答回来的异步回调里（收发页同款豁免，见那边的
    // 注释）；数量变化的提示这里不送，草稿保持安静。
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void scanSerial()
    const timer = setInterval(scanSerial, SERIAL_SCAN_MS)
    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- scanSerial 随渲染重建，捕获当下这份即可
  }, [isSerial])

  // ---- 收发页 TCP Server / UDP 的本机地址：进这个形态时枚举一次（收发页
  //  连接段同款）。 ----
  useEffect(() => {
    if (kind !== 'send_receive' || (srType !== 'tcp-server' && srType !== 'udp')) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps -- call 随渲染重建，捕获当下这份即可
  }, [kind, srType])

  // ---- 历史播种（收发页同款）：远程主机历史喂 TCP Client 的 datalist，
  //  端口记忆回填端口框。写回收口到 saver（票 sr-recall 的串行读改写，
  //  不再手搓并发读写）。 ----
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
      if (value.net.port !== '') {
        setPort(value.net.port)
      }
    }
    load()
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- call 随渲染重建，捕获当下这份即可
  }, [settings])

  // ---- 完整性判定：「新建并连接」的置灰（spec story 10：未选设备、参数
  //  不完整时点不了）。口径与各页面点击时的拦截一致——串口要有设备、网络
  //  三型端口要合法（TCP Client 还要有远程）、SSH 主机与端口要合法。 ----
  const portValue = parsePort(port)
  const complete = (() => {
    if (kind === 'terminal') {
      if (mode === 'serial') {
        return device !== ''
      }
      return sshHost.trim() !== '' && parseSshPort(sshPort) !== null
    }
    if (srType === 'serial') {
      return device !== ''
    }
    const hostOk = srType === 'tcp-client' ? remoteHost.trim() !== '' : listenAddr !== ''
    return hostOk && portValue !== null
  })()

  // ---- 确认：connect 参数照对应页面 toggleConnection 的载荷逐字段组装。
  //  历史写回（收发页网络三型）也照页面那一拍——端口记着、TCP Client 的
  //  远程进历史；UDP 的远程历史属发送目标，草稿没有发送框，不写。 ----
  const confirm = () => {
    if (!complete) {
      return
    }
    if (kind === 'terminal') {
      if (mode === 'serial') {
        onConfirm({ conn_type: 'serial', open: true, device })
        return
      }
      const sshPortValue = parseSshPort(sshPort)
      if (sshPortValue === null) {
        notify('端口非法：端口必须是 1..65535 的整数', undefined, 'danger')
        return
      }
      onConfirm({
        conn_type: 'ssh',
        open: true,
        host: sshHost.trim(),
        port: sshPortValue,
        user: sshUser.trim(),
        password: sshPassword,
      })
      return
    }
    if (srType === 'serial') {
      // 串口没有端口与远程主机输入，页面那一拍对串口不做历史写回，草稿同样
      // 不写；设备路径由核心随连接记在页面状态里（不在 net 键）。
      onConfirm({ conn_type: srType, open: true, device, ...serialConnectParams(serialParams) })
      return
    }
    if (portValue === null) {
      notify('端口非法：端口必须是 1..65535 的整数', undefined, 'danger')
      return
    }
    // 现读现写（saveFresh）：端口记忆是全键共享的一份，页面/别的草稿随时
    // 在写，缓存快照会把别人的键顶回去（票 23 的 saveSplitter 同款规则）。
    // 写回落盘前后与外壳的 tabs 全量写的先后由跨写者串行队列兜住（票
    // panel-create-draft/03：所有「读全量→写全量」同一条客户端全序），这里
    // 保持 fire-and-forget——写不进不拦建页，记忆是尽力而为。
    void settings.saveFresh((value) => {
      value.net.port = String(portValue)
      if (srType === 'tcp-client' && remoteHost !== '') {
        value.net.remote_hosts = rememberHistory(value.net.remote_hosts, remoteHost)
        setHostHistory(value.net.remote_hosts)
      }
    })
    onConfirm({
      conn_type: srType,
      open: true,
      host: srType === 'tcp-client' ? remoteHost : listenAddr,
      port: portValue,
    })
  }

  const serialForm = (
    <>
      {/* 行标签降级 div：候选弹层进 label 会把候选行按钮的点击转投给触发钮
          （票 device-pop-cap/01 的自绘候选层）。 */}
      <div className="term-row">
        <span>设备</span>
        <DeviceSelect
          className={kind === 'send_receive' ? 'conn-device' : 'term-port'}
          value={device}
          options={deviceOptions(serialPorts, device)}
          disabled={false}
          onChange={setDevice}
        />
      </div>
      <SerialParamRows
        value={serialParams}
        disabled={false}
        onChange={(patch) => setSerialParams((prev) => ({ ...prev, ...patch }))}
      />
    </>
  )

  return (
    /* 草稿的根：行式表单照两页面连接段的皮（term-row/conn-form/摘要同款
       类名，主题 var() 全走既有变量）。data-draft-kind 给 e2e 当缝。 */
    <div className="config-draft" data-draft-kind={kind}>
      {/* 头一行只剩标题（返回按钮撤了——票 device-pop-cap/01 用户裁决：
          面板打开默认就是展开的草稿，丢弃走 Esc/点外收面板）。 */}
      <div className="config-draft-head">
        <div className="panel-title">
          {kind === 'send_receive' ? '新建收发页' : '新建终端页'}
        </div>
      </div>
      {kind === 'send_receive' ? (
        <>
          <label className="term-row">
            <span>类型</span>
            <select
              className="conn-type"
              value={srType}
              onChange={(event) => setSrType(event.target.value as SrType)}
            >
              {SR_TYPES.map((value) => (
                <option key={value} value={value}>
                  {connTypeLabel(value)}
                </option>
              ))}
            </select>
          </label>
          {srType === 'serial' && (
            <div className="conn-form" data-conn-form="serial">
              {serialForm}
            </div>
          )}
          {/* 网络两式的行式与标签照收发页连接段（「远程」「本机」两字标签
              的缘由见那边的注释——3.2em 标签宽装不下四字）。 */}
          {srType === 'tcp-client' && (
            <div className="conn-form" data-conn-form="tcp-client">
              <label className="term-row">
                <span>远程</span>
                <input
                  className="conn-host"
                  list="draft-remote-host-list"
                  name="draft-tcp-remote-host"
                  autoComplete="off"
                  value={remoteHost}
                  onChange={(event) => setRemoteHost(event.target.value)}
                />
                {/* 草稿自己的 datalist id：与页面的 remote-host-list 区分，
                    免得两份同名 id 在文档里打架。 */}
                <datalist id="draft-remote-host-list">
                  {hostHistory.map((item) => (
                    <option key={item} value={item} />
                  ))}
                </datalist>
              </label>
              <label className="term-row">
                <span>端口</span>
                <input
                  className="conn-port"
                  name="draft-tcp-remote-port"
                  autoComplete="off"
                  value={port}
                  onChange={(event) => setPort(event.target.value)}
                />
              </label>
            </div>
          )}
          {(srType === 'tcp-server' || srType === 'udp') && (
            <div className="conn-form" data-conn-form={srType}>
              <label className="term-row">
                <span>本机</span>
                <select
                  className="conn-listen"
                  value={listenAddr}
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
                  name={srType === 'tcp-server' ? 'draft-tcp-listen-port' : 'draft-udp-bind-port'}
                  autoComplete="off"
                  value={port}
                  onChange={(event) => setPort(event.target.value)}
                />
              </label>
            </div>
          )}
        </>
      ) : (
        <>
          <label className="term-row">
            <span>连接</span>
            <select
              className="term-mode"
              value={mode}
              onChange={(event) => setMode(event.target.value as 'serial' | 'ssh')}
            >
              <option value="serial">串口</option>
              <option value="ssh">SSH</option>
            </select>
          </label>
          {mode === 'serial' ? (
            serialForm
          ) : (
            <>
              <label className="term-row">
                <span>主机</span>
                <input
                  name="ssh-host"
                  autoComplete="off"
                  value={sshHost}
                  onChange={(event) => setSshHost(event.target.value)}
                />
              </label>
              <label className="term-row">
                <span>端口</span>
                <input
                  name="ssh-port"
                  autoComplete="off"
                  value={sshPort}
                  onChange={(event) => setSshPort(event.target.value)}
                />
              </label>
              <label className="term-row">
                <span>用户</span>
                <input
                  name="ssh-user"
                  autoComplete="off"
                  value={sshUser}
                  onChange={(event) => setSshUser(event.target.value)}
                />
              </label>
              <label className="term-row">
                <span>密码</span>
                <input
                  type="password"
                  name="ssh-password"
                  /* new-password 压住密码管理器的自动填充弹窗（终端页同款
                     注释）：这是调试机的 SSH 密码，不是要保存的网站登录。 */
                  autoComplete="new-password"
                  value={sshPassword}
                  placeholder="密码"
                  onChange={(event) => setSshPassword(event.target.value)}
                />
              </label>
            </>
          )}
        </>
      )}
      <div className="config-draft-foot">
        <button className="draft-confirm btn-primary" disabled={!complete} onClick={confirm}>
          新建并连接
        </button>
      </div>
    </div>
  )
}
