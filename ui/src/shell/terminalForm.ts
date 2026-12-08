// 终端页表单的纯逻辑（票 21）。行为权威是旧版 terminal.py / send_receive.py：
// 粘贴换行统一转回车、SSH 目标的 ssh:// 形状与端口校验。串口参数的选项表
// 两页共用，在 serialOptions.ts（评审 A）；这里只放终端页自己的规则。
// 浏览器才有的东西（剪贴板、焦点、事件）不在这里；「粘贴转回车」这类要真浏览器
// 作数的进 Playwright 场景，这里只钉住字节层面的换算。

import { parsePortNumber } from './portInput'

/**
 * 粘贴进终端的文本：换行统一转成回车（旧版 paste_to_device 的
 * replace("\r\n", "\r").replace("\n", "\r")），多行命令照一行行命令发。
 */
export function unifyNewlines(text: string): string {
  return text.replace(/\r\n/g, '\r').replace(/\n/g, '\r')
}

/** SSH 端口输入框的文字转数字；不是 1~65535 的整数就是无效（旧版的校验器）。
 *  首尾空白先剪掉再校验；共享的规则在 portInput.ts（评审 C）。 */
export function parseSshPort(text: string): number | null {
  return parsePortNumber(text.trim())
}

/** SSH 目标的展示形状（旧版 current_device）：`ssh://[user@]host:port`，主机空着按 127.0.0.1。 */
export function sshTarget(host: string, port: number, user: string): string {
  const trimmedHost = host.trim() === '' ? '127.0.0.1' : host.trim()
  const trimmedUser = user.trim()
  return trimmedUser === ''
    ? `ssh://${trimmedHost}:${port}`
    : `ssh://${trimmedUser}@${trimmedHost}:${port}`
}
