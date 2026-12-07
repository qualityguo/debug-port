// 从核心给的页面列表里读出页号。

/**
 * 页面的 id 形如 `gui:3`，流帧和写入帧里的页号是它的后继：`gui:0` 是页号 1。
 * 方法参数从 0 编（沿用旧版 ipc.py），帧头从 1 编（0 是核心自留的），两头都不好改。
 */
export function pageNumberOf(id: string): number | null {
  const match = /^gui:(\d+)$/.exec(id)
  return match === null ? null : Number(match[1]) + 1
}
