/** 从渲染输出里抠出 class 对应控件的开始标签（找不到返回空串）。 */
export function controlTag(html: string, className: string): string {
  const start = html.indexOf(`class="${className}"`)
  if (start < 0) {
    return ''
  }
  const tagStart = html.lastIndexOf('<', start)
  const tagEnd = html.indexOf('>', start)
  return html.slice(tagStart, tagEnd < 0 ? html.length : tagEnd + 1)
}
