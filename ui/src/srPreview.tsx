/* dev-only：用假连接渲染「正式的」SendReceivePage.tsx，供人工看真实组件外观。
   不改产品代码、不进 vite build（rollup 输入只有 index.html）。
   连接模块经 vite.preview.config.ts 的 alias 换成同目录的 srFakeConnection.ts。 */
/* eslint-disable react-refresh/only-export-components */
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { PageInfo } from './generated/PageInfo'
import { SendReceivePage } from './shell/sendReceive/SendReceivePage'
import { usePopRegistry } from './shell/usePopRegistry'
import './index.css'
import './App.css'

type Scene = 'serial' | 'tcp-client' | 'tcp-server' | 'udp'

const SCENES: { value: Scene; label: string }[] = [
  { value: 'serial', label: '串口·已连接' },
  { value: 'tcp-client', label: 'TCP Client' },
  { value: 'tcp-server', label: 'TCP Server' },
  { value: 'udp', label: 'UDP' },
]

function fakePage(scene: Scene): PageInfo {
  const map: Record<Scene, { conn: string; target: string }> = {
    serial: { conn: 'serial', target: '/dev/ttyUSB0  USB 串行设备' },
    'tcp-client': { conn: 'tcp-client', target: '192.168.1.100:4001' },
    'tcp-server': { conn: 'tcp-server', target: '0.0.0.0:4001' },
    udp: { conn: 'udp', target: '192.168.1.100:8080' },
  }
  const info = map[scene]
  return {
    id: 'gui:1',
    key: 1,
    title: info.target,
    plugin: 'send_receive',
    connected: true,
    conn_type: info.conn,
    target: info.target,
    charset: 'GBK',
    supported: [],
    state: 'open',
    reason: null,
    clients: scene === 'tcp-server' ? ['192.168.1.87:51022', '192.168.1.88:51023'] : [],
    rx_count: 12340,
    tx_count: 6,
    selected_path: null,
    send_text: 'ATZ\r\n',
    recording: false,
    send_file: false,
  }
}

function Preview() {
  const [scene, setScene] = useState<Scene>('serial')
  const [theme, setTheme] = useState<'light' | 'dark'>('light')
  const [instance, setInstance] = useState(0)
  // 弹层互斥集（票 arch-deepening-2/04）：预览页也挂一份真的——卡头弹层
  // （「⋯」/定时发送）在预览里照常能开（假页的稳定 key 是 1）。
  const pops = usePopRegistry({ selectedKey: 1, pageKeys: [1] })
  const setRootTheme = (next: 'light' | 'dark') => {
    setTheme(next)
  }
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  const switchScene = (next: Scene) => {
    setScene(next)
    setInstance((n) => n + 1)
  }
  return (
    <main style={{ height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <div className="qt-toolbar">
        <span style={{ marginRight: '0.5rem', fontWeight: 600 }}>收发页（正式组件预览）</span>
        {SCENES.map((item) => (
          <button
            key={item.value}
            className={item.value === scene ? 'qt-current' : ''}
            onClick={() => switchScene(item.value)}
          >
            {item.label}
          </button>
        ))}
        <span style={{ width: '1rem' }} />
        <button className={theme === 'light' ? 'qt-current' : ''} onClick={() => setRootTheme('light')}>
          浅色
        </button>
        <button className={theme === 'dark' ? 'qt-current' : ''} onClick={() => setRootTheme('dark')}>
          深色
        </button>
      </div>
      <div key={instance} style={{ flex: 1, minHeight: 0 }}>
        <SendReceivePage
          page={fakePage(scene)}
          token="preview"
          active
          notify={() => {}}
          pops={pops}
        />
      </div>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
)
