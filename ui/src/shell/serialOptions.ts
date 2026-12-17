// 串口参数的选项表：收发页与终端页共用的一份（评审 A）。此前两页各写一份，
// 已经互相矛盾——收发页数据位 ['5','6','7','8']、停止位只有 1/2；终端页
// ['8','7','6','5']、停止位还有 1.5；terminal.spec「参数与收发页一致」名不副实。
// 现在两个页面都从这里拿，表格只有这一份。
//
// 权威与偏差：
// - 取值集合对着核心的校验（票 25 落的 SerialParams::apply，
//   crates/dbg-app/src/page.rs）：数据位 5..=8，停止位 1 或 2，校验
//   none/odd/even，流控 none/rtscts/xonxoff；界面给的界外值核心会拒。
// - 顺序与文案照旧版 send_receive.py 的表格（DATA_BITS ['8','7','6','5']）。
// - 一处诚实偏差：旧版停止位表格有 1.5，但核心用的 serialport 库只有 One/Two
//   两档，核心校验也只收 1 和 2（测试 illegal_serial_params_are_rejected_and_
//   change_nothing）——给了 1.5 连接开不成，两页的表格都不给。

/** 串口波特率，数值升序（旧版 send_receive.py 的 BAUD_RATES）。 */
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

/** 数据位（旧版 DATA_BITS 的顺序）；核心只认 5..=8。 */
export const DATA_BITS = ['8', '7', '6', '5'] as const

/** 停止位：核心只收 1 和 2（旧版表格里的 1.5 核心不支持，见文件头）。 */
export const STOP_BITS = ['1', '2'] as const

/** 校验/流控的一个选项：value 是 connect 发给核心的 wire 值，label 是界面文案。 */
export interface SerialChoice {
  value: string
  label: string
}

/** 校验位（value 即核心 SerialParams::apply 认的三个标签）。 */
export const PARITY: ReadonlyArray<SerialChoice> = [
  { value: 'none', label: '无' },
  { value: 'odd', label: '奇' },
  { value: 'even', label: '偶' },
]

/** 流控（value 即核心认的三个标签）。 */
export const FLOW_CONTROL: ReadonlyArray<SerialChoice> = [
  { value: 'none', label: '无' },
  { value: 'rtscts', label: 'RTS-CTS' },
  { value: 'xonxoff', label: 'XON-XOFF' },
]

/** 各项的默认值（旧版建控件时的 setCurrentText）。 */
export const DEFAULT_BAUD = '115200'
export const DEFAULT_DATA_BITS = '8'
export const DEFAULT_STOP_BITS = '1'
export const DEFAULT_PARITY = 'none'
export const DEFAULT_FLOW_CONTROL = 'none'

/** 串口设备下拉的一个选项（收发页自扫的 SerialPort 与终端页用的生成型
 *  SerialPortInfo 都是这个形状，结构化兼容）。 */
export interface DeviceOption {
  port: string
  description: string | null
}

/**
 * 设备下拉的选项清单：扫描结果之外，已选的设备路径总在列表里——页面已带着
 * 的目标（重连、回显）与草稿里刚选过的路径不因扫描够不到而消失（收发页与
 * 终端页各自的同款兜底收拢成一份，新建草稿同享；票 panel-create-draft/01）。
 */
export function deviceOptions(
  ports: ReadonlyArray<DeviceOption>,
  device: string,
): DeviceOption[] {
  const options = [...ports]
  if (device !== '' && !ports.some((info) => info.port === device)) {
    options.unshift({ port: device, description: null })
  }
  return options
}
