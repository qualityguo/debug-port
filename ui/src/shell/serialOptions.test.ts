// 串口参数选项表的向量（评审 A）。此前收发页与终端页各写一份表格，已经互相
// 矛盾（数据位顺序、停止位有没有 1.5）；两页共用的一份在这里钉住。数值集合
// 对着核心票 25 落的校验（crates/dbg-app/src/page.rs 的 SerialParams::apply）。
import { describe, expect, it } from 'vitest'
import {
  BAUD_RATES,
  DATA_BITS,
  DEFAULT_BAUD,
  DEFAULT_DATA_BITS,
  DEFAULT_FLOW_CONTROL,
  DEFAULT_PARITY,
  DEFAULT_STOP_BITS,
  FLOW_CONTROL,
  PARITY,
  STOP_BITS,
} from './serialOptions'

describe('串口参数选项表：两页共用一份（评审 A）', () => {
  it('波特率数值升序，默认 115200（旧版 send_receive.py 的 BAUD_RATES）', () => {
    expect(BAUD_RATES).toEqual([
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
    ])
    expect(DEFAULT_BAUD).toBe('115200')
  })

  it('数据位照旧版 DATA_BITS 的顺序，核心只认 5..=8', () => {
    expect(DATA_BITS).toEqual(['8', '7', '6', '5'])
    expect(DEFAULT_DATA_BITS).toBe('8')
  })

  it('停止位是诚实集合：核心只收 1 和 2，旧版表格里的 1.5 核心不支持', () => {
    // 核心校验只认 1、2（page.rs 的 illegal_serial_params_are_rejected_and_change_nothing
    // 拒掉 3，match 只收 1/2）：给了 1.5 连接开不成，两页的表格都不给。
    expect(STOP_BITS).toEqual(['1', '2'])
    expect(STOP_BITS).not.toContain('1.5')
    expect(DEFAULT_STOP_BITS).toBe('1')
  })

  it('校验位与流控的取值正是核心认的 wire 值，文案两页一致', () => {
    expect(PARITY.map((choice) => choice.value)).toEqual(['none', 'odd', 'even'])
    expect(PARITY.map((choice) => choice.label)).toEqual(['无', '奇', '偶'])
    expect(DEFAULT_PARITY).toBe('none')
    expect(FLOW_CONTROL.map((choice) => choice.value)).toEqual(['none', 'rtscts', 'xonxoff'])
    expect(FLOW_CONTROL.map((choice) => choice.label)).toEqual(['无', 'RTS-CTS', 'XON-XOFF'])
    expect(DEFAULT_FLOW_CONTROL).toBe('none')
  })
})
