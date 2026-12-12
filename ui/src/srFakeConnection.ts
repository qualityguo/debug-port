/* dev-only：预览时替换 protocol/connection 的假连接。
   形状对齐 CoreConnection 被页面用到的那部分：call 回假结果、watchPage 推事件。
   只在 vite.preview.config.ts 的 alias 下生效，产品构建不受影响。 */
import type { Response } from './generated/Response'
import type { CoreEvent } from './generated/CoreEvent'

export type Status = 'connecting' | 'connected' | 'disconnected'

export function readToken(fragment: string): string | null {
  const token = fragment.replace(/^#/, '')
  return token === '' ? null : token
}

export class ByteStreamStats {
  feed() {}
}

const LOG_SAMPLE = [
  '[10:21:03.412] [RX][GBK] AT+CWJAP="ssid","password"',
  '[10:21:03.980] [RX][GBK] WIFI CONNECTED',
  '[10:21:04.205] [RX][GBK] GOT IP 192.168.1.87',
  '[10:21:05.001] [TX][GBK] AT+CIPSTART="TCP","192.168.1.100",4001',
  '[10:21:05.118] [RX][GBK] CONNECT OK',
  '[10:21:06.430] [RX][GBK] +IPD,12:hello debug',
  '[10:21:07.902] [RX][GBK] AT+CIPSEND=6',
  '[10:21:08.011] [RX][GBK] OK',
].join('\n')

export class CoreConnection {
  onOutput: (text: string) => void = () => {}
  onStatus: (status: Status) => void = () => {}
  onEvent: (event: CoreEvent) => void = () => {}
  onClear: () => void = () => {}
  stats = new ByteStreamStats()
  private nextId = 1

  constructor() {
    queueMicrotask(() => this.onStatus('connected'))
  }
  watchPage() {
    // 播种日志与 AI 意图，让数据日志卡、意图行呈现真实内容。
    setTimeout(() => {
      this.onEvent({ event: 'ai_input', page: 1, text: 'AT+CWJAP="ssid","password"\r\n', intent: '配置模组连上测试热点' })
      this.onEvent({ event: 'page_log', page: 1, seq: 1, text: LOG_SAMPLE + '\n' })
    }, 40)
  }
  send() {}
  close() {}
  call(method: string): Promise<Response> {
    const id = this.nextId++
    let result: unknown
    switch (method) {
      case 'get_settings':
        result = {
          settings: {
            tabs: { pages: [], current: null },
            net: { port: '4001', remote_hosts: ['192.168.1.100'], udp_remotes: ['192.168.1.100:8080'] },
            input: { wrap_interval: '200', loop_interval: '3000' },
            window: { splitter: [320, 120] },
            protocol: {},
            terminal: {},
            idle_exit_seconds: 0,
          },
        }
        break
      case 'log':
        result = { text: LOG_SAMPLE + '\n' }
        break
      case 'list_serial_ports':
        result = {
          ports: [
            { port: '/dev/ttyUSB0', description: 'USB 串行设备' },
            { port: '/dev/ttyACM0', description: 'CDC ACM' },
          ],
        }
        break
      case 'list_addresses':
        result = { addresses: ['192.168.1.50', '127.0.0.1'] }
        break
      default:
        result = {}
    }
    return Promise.resolve({ id, ok: true, result: result as never, error: null })
  }
}
