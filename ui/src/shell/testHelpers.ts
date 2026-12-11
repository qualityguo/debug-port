/** 从渲染输出里抠出 class 含指定类名的控件的开始标签（找不到返回空串）。
 *  按类名 token 匹配：归队公共款后控件常带多个类（如 clear-counters btn-ghost）。 */
export function controlTag(html: string, className: string): string {
  const re = /class="([^"]*)"/g
  let match: RegExpExecArray | null
  while ((match = re.exec(html)) !== null) {
    if (match[1]!.split(/\s+/).includes(className)) {
      const tagStart = html.lastIndexOf('<', match.index)
      const tagEnd = html.indexOf('>', match.index)
      return html.slice(tagStart, tagEnd < 0 ? html.length : tagEnd + 1)
    }
  }
  return ''
}
