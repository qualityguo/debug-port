import { describe, expect, it } from 'vitest'
import { EchoMatcher, sgrFromColor } from './echoMatch'

// 回显匹配（票 03，spec 决定 1）：ai_input 事件带来的原文，在随后的回显字节里
// best-effort 地找出来，命中的整段在写进 xterm 前本地包上前景色 SGR 码。
// 失配就静默降级为不着色，绝不阻断显示——显示永远等于喂进来的字节，只是
// 有的段包了颜色。时间从外面喂（at 毫秒），纯逻辑不碰终端。

/** 测试里统一的青色：包段用的 SGR 参数与拆包的样子。 */
const SGR = '38;2;6;182;212'
const cyan = (text: string): string => `\x1b[${SGR}m${text}\x1b[39m`

describe('EchoMatcher', () => {
  it('连续命中的回显整段包上颜色码，分段到达也在内', () => {
    const matcher = new EchoMatcher()
    matcher.setPending('ls -la', 0, SGR)
    // 攒着没匹配完的部分不写终端（可能要整段包色），返回空串。
    expect(matcher.feed('ls ', 0)).toBe('')
    // 凑齐原文的这拍整段包色交出来。
    expect(matcher.feed('-la', 0)).toBe(cyan('ls -la'))
    // 命中之后的回显（回车、命令输出）原样过去，不再着色。
    expect(matcher.feed('\r\n', 0)).toBe('\r\n')
  })

  it('没有待匹配的 AI 输入时原样放行', () => {
    const matcher = new EchoMatcher()
    expect(matcher.feed('root@board:~# ', 0)).toBe('root@board:~# ')
  })

  it('容忍 pty 折行插进来的 \\r\\n，段内的折行跟着一起包色', () => {
    const matcher = new EchoMatcher()
    matcher.setPending('aaaa bbbb', 0, SGR)
    // 80 列的终端回显长命令，pty 在折行点塞 \r\n：跳过它接着对。
    expect(matcher.feed('aaa\r\na bb\r\nbb', 0)).toBe(cyan('aaa\r\na bb\r\nbb'))
  })

  it('\\r\\n 后面接不上就不算折行：按失配降级，整段原样', () => {
    const matcher = new EchoMatcher()
    matcher.setPending('ls', 0, SGR)
    expect(matcher.feed('l\r\nx', 0)).toBe('l\r\nx')
  })

  it('中途插进输出导致失配：攒下的原样吐出，且不再接着匹配', () => {
    const matcher = new EchoMatcher()
    matcher.setPending('ls', 0, SGR)
    expect(matcher.feed('l', 0)).toBe('')
    // 输出插屏：'x' 对不上 's'，攒下的 'l' 原样吐出，插进来的也原样。
    expect(matcher.feed('xyz', 0)).toBe('lxyz')
    // 本次匹配已经放弃：之后再来 's' 也不着色（显示不受任何影响）。
    expect(matcher.feed('s', 0)).toBe('s')
  })

  it('连发：新事件覆盖旧的，旧的半截跟着下一拍原样吐出', () => {
    const matcher = new EchoMatcher()
    matcher.setPending('one', 0, SGR)
    matcher.feed('o', 0)
    // 第二条来了：旧目标放弃（攒的 'o' 不能丢），新目标从头记。
    matcher.setPending('two', 1, SGR)
    expect(matcher.feed('tw', 1)).toBe('o')
    expect(matcher.feed('o', 1)).toBe(cyan('two'))
  })

  it('连发但旧的一条都没凑齐：新事件照记，旧的无声无息', () => {
    const matcher = new EchoMatcher()
    matcher.setPending('first', 0, SGR)
    matcher.setPending('second', 1, SGR)
    expect(matcher.feed('second', 1)).toBe(cyan('second'))
  })

  it('超过时间窗就放弃：攒下的原样吐出，之后不再着色', () => {
    const matcher = new EchoMatcher({ windowMs: 2000 })
    matcher.setPending('slow', 0, SGR)
    // 窗内照常攒着。
    expect(matcher.feed('s', 1999)).toBe('')
    // 窗口一过：整段放弃，攒下的连同这拍的原样出去。
    expect(matcher.feed('low', 2000)).toBe('slow')
    // 已放弃，后面同样的回显也不着色。
    expect(matcher.feed('slow', 2001)).toBe('slow')
  })

  it('累计字符超限就放弃：吞下的原样吐出，之后不再着色', () => {
    const matcher = new EchoMatcher({ maxChars: 10 })
    matcher.setPending('aaaaa', 0, SGR)
    // 折行反复夹带把预算吃掉大半：接得上也攒着（a\r\n a\r\n a = 7 个）。
    expect(matcher.feed('a\r\na\r\na', 0)).toBe('')
    expect(matcher.feed('\r\n', 0)).toBe('')
    // 再吞一个就到顶：中途放弃，攒下的（含夹带）连这拍的一起原样出去。
    expect(matcher.feed('\r\n', 0)).toBe('a\r\na\r\na\r\n\r\n')
    // 预算吃满本次匹配已废，后面的回显不着色。
    expect(matcher.feed('aaaaa', 0)).toBe('aaaaa')
  })

  it('流停了空闲冲刷：攒着的半截原样上屏，匹配状态清干净，新输出从头再对', () => {
    const matcher = new EchoMatcher()
    matcher.setPending('ls -la', 0, SGR)
    // 半截回显之后流停了：没有下一拍 feed 可言，调用方的空闲定时器来冲。
    expect(matcher.feed('ls ', 0)).toBe('')
    expect(matcher.flushIdle()).toBe('ls ')
    // 匹配状态已清：同样的文本接着来也不着色（显示不受任何影响）。
    expect(matcher.feed('-la', 1)).toBe('-la')
    // 新事件来了从头记：整段照常包色（干净重来）。
    matcher.setPending('ls -la', 10, SGR)
    expect(matcher.feed('ls -la', 10)).toBe(cyan('ls -la'))
  })

  it('空闲冲刷时没攒半截就什么都不交：慢端的头一拍照常等、照常着色', () => {
    const matcher = new EchoMatcher()
    matcher.setPending('slow', 0, SGR)
    // 一拍回显都还没来：冲了个寂寞，什么都不动（时间窗还管着这段）。
    expect(matcher.flushIdle()).toBe('')
    expect(matcher.feed('slow', 100)).toBe(cyan('slow'))
  })

  it('连发覆盖留下的旧半截也归空闲冲刷管：流停了原样交出', () => {
    const matcher = new EchoMatcher()
    matcher.setPending('one', 0, SGR)
    matcher.feed('o', 0)
    // 第二条覆盖：旧的 'o' 进 orphan 等下一拍补交，可下一拍没来。
    matcher.setPending('two', 1, SGR)
    expect(matcher.flushIdle()).toBe('o')
  })
})

describe('sgrFromColor', () => {
  it('主题色的十六进制折成真彩色 SGR 参数（不含 CSI 与 m）', () => {
    expect(sgrFromColor('#06b6d4')).toBe('38;2;6;182;212')
    expect(sgrFromColor('#22d3ee')).toBe('38;2;34;211;238')
    expect(sgrFromColor('#0bd')).toBe('38;2;0;187;221')
  })

  it('认不出的颜色按标准 cyan（36）兜底', () => {
    expect(sgrFromColor('')).toBe('36')
    expect(sgrFromColor('cyan')).toBe('36')
    expect(sgrFromColor('  #06b6d4  ')).toBe('38;2;6;182;212')
  })
})
