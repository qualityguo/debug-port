// 文件选择对话框（票 22）的纯逻辑向量：路径的上一级与目标路径的拼法。
// 列目录、导航这些要看核心回答的部分归 Playwright（record.spec.ts），这里只钉
// 字符串算得准的部分。

import { describe, expect, it } from 'vitest'
import { parentPath, resolveTarget } from './fileDialog'

describe('parentPath', () => {
  it('深层目录去掉最后一段', () => {
    expect(parentPath('/home/ghq')).toBe('/home')
  })

  it('一级目录的上一级是根', () => {
    expect(parentPath('/home')).toBe('/')
  })

  it('根没有上一级', () => {
    expect(parentPath('/')).toBeNull()
  })

  it('容忍结尾的斜杠', () => {
    expect(parentPath('/home/ghq/')).toBe('/home')
  })
})

describe('resolveTarget', () => {
  it('相对名字拼在当前目录后面', () => {
    expect(resolveTarget('/home/ghq', 'recv.log')).toBe('/home/ghq/recv.log')
  })

  it('当前目录是根时不出双斜杠', () => {
    expect(resolveTarget('/', 'recv.log')).toBe('/recv.log')
  })

  it('绝对路径原样采用（文件框里手敲完整路径）', () => {
    expect(resolveTarget('/home/ghq', '/tmp/record.log')).toBe('/tmp/record.log')
  })

  it('空名字选不了', () => {
    expect(resolveTarget('/home/ghq', '')).toBeNull()
    expect(resolveTarget('/home/ghq', '   ')).toBeNull()
  })

  it('名字两头有空格先裁掉', () => {
    expect(resolveTarget('/home/ghq', ' recv.log ')).toBe('/home/ghq/recv.log')
  })
})
