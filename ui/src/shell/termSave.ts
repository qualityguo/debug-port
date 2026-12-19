// 「保存」面板的纯逻辑（2026-12-19 用户口径：记录勾选框换成下载图标 +
// 面板——「保存当前数据」一次落盘、「实时保存」可按大小拆分；终端页与收发页
// 同一份）。文件名与缓冲转文本收在这里，界面上没有第二份口径。

/** 「保存当前数据」的文件名：根字_年月日_时分秒.txt（本机当地时间，两位补零）。
 *  终端页根字「终端日志」、收发页「收发日志」，时刻格式同一份。 */
export function logStampName(root: string, now: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${root}_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}.txt`
}

export function terminalLogName(now: Date): string {
  return logStampName('终端日志', now)
}

export function srLogName(now: Date): string {
  return logStampName('收发日志', now)
}

/** 终端缓冲的最小切面（xterm buffer 的形状，测试不用起真 xterm）。 */
export interface BufferLines {
  length: number
  lineAt(index: number): string | undefined
}

/** 终端现有内容的并排文本：每行取并排串，去掉末尾的空行；有内容以一个换行
 *  收尾（文本文件的自然形态），空缓冲给空串。 */
export function dumpLines(buffer: BufferLines): string {
  const lines: string[] = []
  for (let index = 0; index < buffer.length; index += 1) {
    lines.push(buffer.lineAt(index) ?? '')
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop()
  }
  return lines.length === 0 ? '' : lines.join('\n') + '\n'
}

/** 实时保存的拆分档：下拉的值即 wire 的 RecordSplit（'' = 不拆分）。 */
export const SPLIT_OPTIONS: ReadonlyArray<{ value: '' | 'Mb10' | 'Mb50'; label: string }> = [
  { value: '', label: '不拆分' },
  { value: 'Mb10', label: '10MB' },
  { value: 'Mb50', label: '50MB' },
]
