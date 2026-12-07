// 终端页表单的纯逻辑（票 21）。行为权威是旧版 terminal.py / send_receive.py：
// 粘贴换行统一转回车、SSH 目标的 ssh:// 形状与端口校验、串口参数的选项与默认值。
// 浏览器才有的东西（剪贴板、焦点、事件）不在这里；「粘贴转回车」这类要真浏览器
// 作数的进 Playwright 场景，这里只钉住字节层面的换算。

/** 串口波特率，数值升序（旧版 send_receive.py 的 BAUD_RATES，与收发页一致）。 */
export const BAUD_RATES = [
  '1200',
  '2400',
  '4800',
  '9600',
  '19200',
  '38400',
  '57600',
  '115200',
  '230400',
  '460800',
  '921600',
] as const

/** 数据位（旧版 DATA_BITS 的文案）。 */
export const DATA_BITS = ['8', '7', '6', '5'] as const

/** 停止位（旧版 STOP_BITS 的文案）。 */
export const STOP_BITS = ['1', '1.5', '2'] as const

/** 校验位（旧版 PARITY 的文案）。 */
export const PARITY = ['None', 'Even', 'Odd'] as const

/** 流控（旧版 FLOW_CONTROL 的文案）。 */
export const FLOW_CONTROL = ['无', '硬件 RTS/CTS', '软件 XON/XOFF'] as const

/** 各项的默认值（旧版建控件时的 setCurrentText）。 */
export const DEFAULT_BAUD = '115200'
export const DEFAULT_DATA_BITS = '8'
export const DEFAULT_STOP_BITS = '1'
export const DEFAULT_PARITY = 'None'
export const DEFAULT_FLOW_CONTROL = '无'

/**
 * 粘贴进终端的文本：换行统一转成回车（旧版 paste_to_device 的
 * replace("\r\n", "\r").replace("\n", "\r")），多行命令照一行行命令发。
 */
export function unifyNewlines(text: string): string {
  return text.replace(/\r\n/g, '\r').replace(/\n/g, '\r')
}

/** SSH 端口输入框的文字转数字；不是 1~65535 的整数就是无效（旧版的校验器）。 */
export function parseSshPort(text: string): number | null {
  const port = Number(text.trim())
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null
  }
  return port
}

/** SSH 目标的展示形状（旧版 current_device）：`ssh://[user@]host:port`，主机空着按 127.0.0.1。 */
export function sshTarget(host: string, port: number, user: string): string {
  const trimmedHost = host.trim() === '' ? '127.0.0.1' : host.trim()
  const trimmedUser = user.trim()
  return trimmedUser === ''
    ? `ssh://${trimmedHost}:${port}`
    : `ssh://${trimmedUser}@${trimmedHost}:${port}`
}
