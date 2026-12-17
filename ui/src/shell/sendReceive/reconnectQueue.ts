// 串口五参数「选完即重连」的纯逻辑（票 panel-create-draft/02）。
//
// 重连是界面显式两步：先 `connect { open: false }`，再带新参数
// `connect { open: true, … }`——核心对「只改参数、目标不变」不会自己重连
// （票 04），两步绕开。两步之间有在途窗口，连着改不能交错：一条页面一份
// createReconnectQueue，在途期间的改动并成一次接着跑。
//
// 第二次 connect 只带变了的那几样（changedSerialParams）：核心按字段合并
// （page.rs SerialParams::apply），没带的保持原值。整份表单发过去看着省事，
// 可页面的串口参数读不回来（票 06）——表单里另外四样可能是陈旧值（草稿
// 建页后、刷新后、经 MCP 改过之后），整份一发就把实际生效的参数悄悄盖回
// 默认。终端页的五参数不生效也不发（票 05），不走这里。

import {
  serialConnectParams,
  type SerialConnectForm,
  type SerialConnectParams,
} from './logic'

/** 表单字段 → 核心 connect 的键名（数值类顺带换数，见 serialConnectParams）。 */
const WIRE_KEY: Record<keyof SerialConnectForm, keyof SerialConnectParams> = {
  baud: 'baud',
  dataBits: 'data_bits',
  stopBits: 'stop_bits',
  parity: 'parity',
  flowControl: 'flow_control',
}

/** 补丁里变了的那几样，折成核心认的形状；没变的不带。 */
export function changedSerialParams(
  form: SerialConnectForm,
  patch: Partial<SerialConnectForm>,
): Partial<SerialConnectParams> {
  const full = serialConnectParams({ ...form, ...patch })
  const out: Partial<Record<keyof SerialConnectParams, number | string>> = {}
  for (const key of Object.keys(patch) as Array<keyof SerialConnectForm>) {
    const wire = WIRE_KEY[key]
    out[wire] = full[wire]
  }
  return out as Partial<SerialConnectParams>
}

/** 一条页面一份的串行重连队列：`run` 执行一次两步重连（补丁 = 只带变了的那
 *  几样）。push 在空闲时立刻跑；在途期间再 push 不立刻跑，攒着——在途那跑
 *  结束后并成一次（同一样取最后那次）接着跑。`onBusy` 在进入/离开在途时各
 *  喊一声（界面据此置灰脚部按钮）；一跑抛错也算结束，队列不卡死。 */
export function createReconnectQueue(
  run: (patch: Partial<SerialConnectParams>) => Promise<void>,
  onBusy: (busy: boolean) => void = () => {},
): { readonly busy: boolean; push(patch: Partial<SerialConnectParams>): void } {
  let busy = false
  let queued: Partial<SerialConnectParams> | null = null
  const finish = (): void => {
    const next = queued
    if (next !== null) {
      queued = null
      void run(next).then(finish, finish)
      return
    }
    busy = false
    onBusy(false)
  }
  return {
    get busy() {
      return busy
    },
    push(patch) {
      if (busy) {
        queued = { ...queued, ...patch }
        return
      }
      busy = true
      onBusy(true)
      void run(patch).then(finish, finish)
    },
  }
}
