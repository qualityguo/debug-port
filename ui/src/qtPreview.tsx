/* eslint-disable react-refresh/only-export-components -- dev-only 布局原型，与 preview.tsx 同款豁免（快刷新不适用） */
/* 收发页 Qt 布局原型入口（dev-only，`npx vite` 后开 /qt-preview.html）。
   参考 /home/ghq/qt/debug-assistant 的收发页布局（左侧设置栏 + 右侧两卡片），
   用假数据画，不连核心；顶部按钮切四种连接方式与深浅主题，供人工比对布局。 */
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import './App.css'
import './qtPreview.css'

type ConnType = 'serial' | 'tcp-client' | 'tcp-server' | 'udp'

const CONN_TYPES: { value: ConnType; label: string }[] = [
  { value: 'serial', label: '串口' },
  { value: 'tcp-client', label: 'TCP Client' },
  { value: 'tcp-server', label: 'TCP Server' },
  { value: 'udp', label: 'UDP' },
]

/** Qt 版的逻辑照搬：串口面板行数最多，切到网络模式时左栏高度不抖。 */
const SerialParams = () => (
  <div className="qt-grid">
    <span>波特率</span>
    <select defaultValue="115200">
      <option>9600</option>
      <option>115200</option>
      <option>921600</option>
    </select>
    <span>数据位</span>
    <select defaultValue="8">
      <option>8</option>
      <option>7</option>
    </select>
    <span>停止位</span>
    <select defaultValue="1">
      <option>1</option>
      <option>2</option>
    </select>
    <span>校验位</span>
    <select defaultValue="none">
      <option value="none">None</option>
      <option value="even">Even</option>
      <option value="odd">Odd</option>
    </select>
    <span>流控</span>
    <select defaultValue="none">
      <option value="none">无</option>
      <option value="rtscts">硬件 RTS/CTS</option>
      <option value="xonxoff">软件 XON/XOFF</option>
    </select>
  </div>
)

const NetParams = ({ type }: { type: ConnType }) => (
  <div className="qt-grid">
    <span>{type === 'tcp-client' ? '远程主机' : '本机地址'}</span>
    {type === 'tcp-client' ? (
      <input defaultValue="192.168.1.100" placeholder="如 192.168.1.100" />
    ) : (
      <select defaultValue="192.168.1.50">
        <option>192.168.1.50</option>
        <option>127.0.0.1</option>
      </select>
    )}
    <span>端口</span>
    <input defaultValue="4001" placeholder="端口" />
  </div>
)

const ReceiveOptions = () => (
  <div className="qt-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
    {/* ASCII/HEX 与字符集已收口到数据日志标题行，这里不再重复 */}
    <label className="qt-row">
      <input type="checkbox" defaultChecked /> 自动换行
    </label>
    <label className="qt-row">
      <input defaultValue="200" style={{ width: '3.5rem' }} />
    </label>
    <label className="qt-row">
      <input type="checkbox" defaultChecked /> 日志模式
    </label>
    <label className="qt-row">
      <input type="checkbox" /> 暂停显示
    </label>
    <label className="qt-row">
      <input type="checkbox" /> 锁定
    </label>
  </div>
)

const SendOptions = () => (
  <div className="qt-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
    {/* ASCII/HEX 与字符集已收口到数据发送标题行，这里不再重复 */}
    <label className="qt-row">
      <input type="checkbox" /> 解析转义
    </label>
    <label className="qt-row">
      <input type="checkbox" /> 文件数据源
    </label>
    <label className="qt-row">
      <input type="checkbox" /> 自动回车
    </label>
    <label className="qt-row">
      <input type="checkbox" /> 自动校验
    </label>
    <label className="qt-row">
      <input type="checkbox" /> 循环发送
    </label>
    <label className="qt-row">
      <input defaultValue="3000" style={{ width: '3.5rem' }} />
    </label>
  </div>
)

const RxSample = `[10:21:03.412] [RX][GBK] AT+CWJAP="ssid","password"\r\n
[10:21:03.980] [RX][GBK] WIFI CONNECTED
[10:21:04.205] [RX][GBK] GOT IP 192.168.1.87
[10:21:05.001] [TX][GBK] AT+CIPSTART="TCP","192.168.1.100",4001`

function QtPage({ type }: { type: ConnType }) {
  const net = type !== 'serial'
  return (
    <div className="qt-page">
      {/* ---- 左侧设置栏（固定 230px，窗口变窄时压缩的是右侧收发区） ---- */}
      <aside className="qt-side">
        {/* 连接分组按串口模式（行数最多）锁最小高度：切到网络模式行数变少，
            组高不变，下面的接收/发送设置位置不抖（Qt 版 setMinimumHeight 的做法） */}
        <section className="qt-group qt-conn-group">
          <div className="qt-group-title">连接</div>
          <div className="qt-grid">
            <span>类型</span>
            <select
              value={type}
              onChange={() => {}}
            >
              {CONN_TYPES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          {type === 'serial' && (
            <>
              <input defaultValue="/dev/ttyUSB0  USB 串行设备" list="qt-ports" />
              <datalist id="qt-ports">
                <option value="/dev/ttyUSB0">USB 串行设备</option>
                <option value="/dev/ttyACM0">CDC ACM</option>
              </datalist>
              <SerialParams />
            </>
          )}
          {net && <NetParams type={type} />}
          {/* 弹性空行把状态/按钮推到底部（Qt 版 net_filler 的做法） */}
          <div style={{ flex: 1 }} />
          <div className="qt-conn-footer">
            <span className={`qt-pill qt-pill-open`}>{net ? '● 已监听' : '● 已打开'}</span>
            <button className="qt-primary qt-opened">关闭</button>
          </div>
        </section>
        <section className="qt-group">
          <div className="qt-group-title">接收设置</div>
          <ReceiveOptions />
        </section>
        <section className="qt-group">
          <div className="qt-group-title">发送设置</div>
          <SendOptions />
        </section>
      </aside>

      {/* ---- 右侧收发面板：AI 意图行 / 数据日志 / 数据发送，分隔条拖高度 ---- */}
      <div className="qt-panes">
        {/* AI 意图状态行：数据日志的上一行，与终端页同款观感；右侧带「记录」。
            无意图时不渲染不留空行（那时只剩「记录」常驻，票 ui-polish3/01 的语义） */}
        <div className="ai-intent qt-intent-row">
          <button className="ai-intent-line" aria-expanded="false">
            🤖 正在做：轮询模组注册状态
          </button>
          <label className="qt-record">
            <input type="checkbox" /> 记录
          </label>
        </div>
        <section className="qt-card qt-card-receive" aria-label="数据日志">
          {/* 标题行：标题紧挨两个下拉——编码（ASCII/HEX）与字符集（GBK/UTF8） */}
          <div className="qt-card-head">
            <span className="qt-card-title">数据日志</span>
            <label className="qt-inline-select">
              编码{' '}
              <select defaultValue="ascii">
                <option value="ascii">ASCII</option>
                <option value="hex">HEX</option>
              </select>
            </label>
            <label className="qt-inline-select">
              字符集{' '}
              <select defaultValue="gbk">
                <option value="gbk">GBK</option>
                <option value="utf-8">UTF8</option>
              </select>
            </label>
          </div>
          <textarea className="qt-receive-text" readOnly defaultValue={RxSample.trim()} />
        </section>
        <div className="qt-splitter" role="separator" aria-orientation="horizontal" aria-label="收发区分隔条" />
        <section className="qt-card qt-card-send" aria-label="数据发送">
          <div className="qt-card-head">
            <span className="qt-card-title">数据发送</span>
            {/* 同样的两个下拉：编码与字符集，紧挨标题 */}
            <label className="qt-inline-select">
              编码{' '}
              <select defaultValue="ascii">
                <option value="ascii">ASCII</option>
                <option value="hex">HEX</option>
              </select>
            </label>
            <label className="qt-inline-select">
              字符集{' '}
              <select defaultValue="gbk">
                <option value="gbk">GBK</option>
                <option value="utf-8">UTF8</option>
              </select>
            </label>
            {/* TCP Server：客户端选择与断开；UDP：远程主机——都跟标题同一行靠右 */}
            {type === 'tcp-server' && (
              <span className="qt-target">
                客户端
                <select defaultValue="__all__">
                  <option value="__all__">全部(2个连接)</option>
                  <option>192.168.1.87:51022</option>
                </select>
                <button className="qt-small-btn">断开</button>
              </span>
            )}
            {type === 'udp' && (
              <span className="qt-target">
                远程主机
                <input defaultValue="192.168.1.100:8080" placeholder="如 192.168.1.100:8080" />
              </span>
            )}
          </div>
          <div className="qt-send-row">
            <textarea className="qt-send-text" defaultValue="ATZ\r\n" placeholder="输入要发送的内容，Ctrl+Enter 发送" />
            <button className="qt-primary qt-send-btn">发送</button>
          </div>
          <div className="qt-counters">
            <span>RX: 12 340</span>
            <span>TX: 6</span>
            <button className="qt-small-btn">清零</button>
          </div>
        </section>
      </div>
    </div>
  )
}

function QtPreview() {
  const [type, setType] = useState<ConnType>('serial')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  return (
    <main style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <div className="qt-toolbar">
        {CONN_TYPES.map((item) => (
          <button
            key={item.value}
            className={item.value === type ? 'qt-current' : ''}
            onClick={() => setType(item.value)}
          >
            {item.label}
          </button>
        ))}
        <span style={{ width: '1rem' }} />
        <button className={theme === 'light' ? 'qt-current' : ''} onClick={() => setTheme('light')}>
          浅色
        </button>
        <button className={theme === 'dark' ? 'qt-current' : ''} onClick={() => setTheme('dark')}>
          深色
        </button>
      </div>
      <QtPage type={type} />
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QtPreview />
  </StrictMode>,
)
