// 文件选择对话框（票 22）的纯逻辑：当前目录与文件名怎么拼出选中的路径。
// 对话框本身在 FileDialog.tsx；列目录走核心的 list_dir（ADR 0005：路径经
// 本地接口选取，文件由核心读写），这里只有不碰核心的字符串算术。

/** 目录的上一级；根（`/`）没有上一级，返回 null（上级按钮随即不可点）。 */
export function parentPath(dir: string): string | null {
  if (dir === '/') {
    return null
  }
  const trimmed = dir.endsWith('/') ? dir.slice(0, -1) : dir
  const at = trimmed.lastIndexOf('/')
  if (at <= 0) {
    return at === 0 ? '/' : null
  }
  return trimmed.slice(0, at)
}

/**
 * 「保存」时选中的路径：文件框里是绝对路径就原样采用，否则拼在当前目录后面。
 * 名字裁掉两头空白后还是空就是没选，返回 null（保存按钮随即不可点）。
 */
export function resolveTarget(dir: string, name: string): string | null {
  const trimmed = name.trim()
  if (trimmed === '') {
    return null
  }
  if (trimmed.startsWith('/')) {
    return trimmed
  }
  return `${dir.endsWith('/') ? dir : `${dir}/`}${trimmed}`
}
