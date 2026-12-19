// 页签连接摘要的文案折算（票 config-popup/02）：「类型 · 目标」。住处在页签
// 悬停全文与连接弹层（2026-12-19 用户口径：连接状态不进标题，页签可见文本
// 恒页名——条件渲染在 tabbar，不在这里）。
// 纯逻辑单测（spec Testing Decisions：照编码选择的双向折算先例）——期望值用
// 独立字面量，不引实现那份标签表，免得「常量等于自己」的恒真断言。
import { describe, expect, it } from 'vitest'
import { connTypeLabel, tabSummaryText } from './tabSummary'

describe('页签连接摘要（票 config-popup/02）', () => {
  it('摘要文本 = 「类型 · 目标」，五种连接类型各有界面标签', () => {
    // 标签照连接段摘要的既有口径：串口/TCP Client/TCP Server/UDP/SSH。
    expect(tabSummaryText('serial', '/dev/ttyUSB0')).toBe('串口 · /dev/ttyUSB0')
    expect(tabSummaryText('tcp-client', '127.0.0.1:4001')).toBe('TCP Client · 127.0.0.1:4001')
    expect(tabSummaryText('tcp-server', '0.0.0.0:8080')).toBe('TCP Server · 0.0.0.0:8080')
    expect(tabSummaryText('udp', '127.0.0.1:9000')).toBe('UDP · 127.0.0.1:9000')
    // SSH 的 target 是核心给的 ssh:// 形状（旧版 current_device 的形状），
    // 摘要照抄不加工。
    expect(tabSummaryText('ssh', 'ssh://root@127.0.0.1:22')).toBe('SSH · ssh://root@127.0.0.1:22')
  })

  it('不认识的类型照抄 wire 值，不冒充别的类型', () => {
    expect(tabSummaryText('future-kind', 'somewhere')).toBe('future-kind · somewhere')
  })

  it('标签折算单独可取（连接段下拉与摘要同源用）', () => {
    expect(connTypeLabel('serial')).toBe('串口')
    expect(connTypeLabel('tcp-client')).toBe('TCP Client')
    expect(connTypeLabel('tcp-server')).toBe('TCP Server')
    expect(connTypeLabel('udp')).toBe('UDP')
    expect(connTypeLabel('ssh')).toBe('SSH')
    expect(connTypeLabel('mystery')).toBe('mystery')
  })
})
