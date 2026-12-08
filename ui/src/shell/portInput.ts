// 端口输入的共享拦法（评审 C）：收发页的端口框（logic.ts 的 parsePort）与
// 终端页的 SSH 端口框（terminalForm.ts 的 parseSshPort）此前各写一份几乎相同
// 的「1..=65535 整数」校验。数字到端口只有一条规则，这里只有一份；
// 非法时的提示文案归各自的调用方。首尾空白不在这层剪：SSH 框照旧版校验器
// 先 trim 再进来（parseSshPort），收发页的端口框按原样拦。

/** 端口输入的文字转数字；1..=65535 的整数才算端口，其余 null（调用方拦下并提示）。 */
export function parsePortNumber(text: string): number | null {
  if (!/^\d+$/.test(text)) {
    return null
  }
  const port = Number(text)
  return port >= 1 && port <= 65535 ? port : null
}
