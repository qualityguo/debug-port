// 「保存」面板的纯逻辑单测（termSave.ts）：文件名、缓冲转文本、拆分档。
import { describe, expect, it } from 'vitest'
import { SPLIT_OPTIONS, dumpLines, logStampName, srLogName, terminalLogName } from './termSave'

describe('terminalLogName', () => {
  it('文件名是 终端日志_年月日_时分秒.txt，两位补零', () => {
    expect(terminalLogName(new Date(2026, 11, 19, 9, 3, 7))).toBe(
      '终端日志_20261219_090307.txt',
    )
    expect(terminalLogName(new Date(2027, 0, 2, 23, 59, 59))).toBe(
      '终端日志_20270102_235959.txt',
    )
  })
})

describe('srLogName / logStampName', () => {
  it('收发页同款时刻格式，根字换「收发日志」；泛化版根字随参数', () => {
    expect(srLogName(new Date(2026, 11, 19, 9, 3, 7))).toBe('收发日志_20261219_090307.txt')
    expect(logStampName('任意根', new Date(2026, 11, 19, 9, 3, 7))).toBe(
      '任意根_20261219_090307.txt',
    )
  })
})

describe('dumpLines', () => {
  const bufferOf = (lines: string[]) => ({
    length: lines.length,
    lineAt: (index: number) => lines[index],
  })

  it('各行并排，末尾空行去掉，有内容以一个换行收尾', () => {
    expect(dumpLines(bufferOf(['第一行', '第二行', '']))).toBe('第一行\n第二行\n')
    // 中间的空行是内容（屏幕上的空行），只去末尾。
    expect(dumpLines(bufferOf(['第一行', '', '第二行', '', '']))).toBe('第一行\n\n第二行\n')
  })

  it('空缓冲给空串（保存按钮点了也不会写出一个只有换行的文件）', () => {
    expect(dumpLines(bufferOf([]))).toBe('')
    expect(dumpLines(bufferOf(['', '']))).toBe('')
  })
})

describe('SPLIT_OPTIONS', () => {
  it('三档：不拆分、10MB、50MB（值即 wire 的 RecordSplit，空串 = 不拆分）', () => {
    expect(SPLIT_OPTIONS).toEqual([
      { value: '', label: '不拆分' },
      { value: 'Mb10', label: '10MB' },
      { value: 'Mb50', label: '50MB' },
    ])
  })
})
