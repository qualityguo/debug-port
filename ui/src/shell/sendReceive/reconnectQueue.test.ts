// 串口五参数「选完即重连」的纯逻辑（票 panel-create-draft/02）：
// - createReconnectQueue：一条页面一份的串行队列。核心对「只改参数、目标不变」
//   不会自己重连（票 04），界面走显式两步 connect（先 open:false 再带新参数
//   open:true），两步之间有在途窗口——连着改两下不能交错，在途期间的改动并成
//   一次接着跑。
// - changedSerialParams：第二次 connect 只带变了的那几样——核心按字段合并
//   （SerialParams::apply），整份表单发过去会把另外四样的陈旧值（票 06）悄悄
//   盖回去。
import { describe, expect, it } from 'vitest'
import type { SerialConnectForm } from './logic'
import { changedSerialParams, createReconnectQueue } from './reconnectQueue'

/** 让队列的 promise 链走完（几轮微任务）。 */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const form: SerialConnectForm = {
  baud: '115200',
  dataBits: '8',
  stopBits: '1',
  parity: 'none',
  flowControl: 'none',
}

describe('createReconnectQueue：在途重连不交错', () => {
  it('空闲时提交立刻跑；在途期间再提交不立刻跑，跑完后并成一次接着跑；busy 如实报', async () => {
    const runs: Array<Record<string, unknown>> = []
    const busyLog: boolean[] = []
    const gates: Array<() => void> = []
    const queue = createReconnectQueue(
      async (patch) => {
        runs.push(patch)
        // 第一跑由测试放行，模拟两步 connect 在途。
        if (runs.length === 1) {
          await new Promise<void>((resolve) => {
            gates.push(resolve)
          })
        }
      },
      (busy) => busyLog.push(busy),
    )

    queue.push({ baud: 9600 })
    expect(queue.busy).toBe(true)
    expect(runs).toEqual([{ baud: 9600 }])

    // 在途：连改三样（波特率改了两次）——都不立刻跑。
    queue.push({ parity: 'even' })
    queue.push({ baud: 4800 })
    queue.push({ stop_bits: 2 })
    expect(runs).toEqual([{ baud: 9600 }])
    expect(busyLog).toEqual([true])

    // 第一跑结束：在途期间的三次提交并成一次，同一样取最后那次。
    gates[0]!()
    await settle()
    expect(runs).toEqual([{ baud: 9600 }, { parity: 'even', baud: 4800, stop_bits: 2 }])
    expect(queue.busy).toBe(false)
    expect(busyLog).toEqual([true, false])
  })

  it('没有在途期间的提交：跑完直接回空闲，不多跑一次空的', async () => {
    const runs: Array<Record<string, unknown>> = []
    const busyLog: boolean[] = []
    const queue = createReconnectQueue(
      async (patch) => {
        runs.push(patch)
      },
      (busy) => busyLog.push(busy),
    )
    queue.push({ baud: 9600 })
    await settle()
    expect(runs).toEqual([{ baud: 9600 }])
    expect(queue.busy).toBe(false)
    expect(busyLog).toEqual([true, false])
  })

  it('一跑失败不卡死队列：busy 回落，后面的提交照跑', async () => {
    const runs: Array<Record<string, unknown>> = []
    const busyLog: boolean[] = []
    const queue = createReconnectQueue(
      async (patch) => {
        runs.push(patch)
        if (runs.length === 1) {
          throw new Error('connect 没成')
        }
      },
      (busy) => busyLog.push(busy),
    )
    queue.push({ baud: 9600 })
    await settle()
    expect(queue.busy).toBe(false)
    queue.push({ baud: 4800 })
    await settle()
    expect(runs).toEqual([{ baud: 9600 }, { baud: 4800 }])
    expect(busyLog).toEqual([true, false, true, false])
  })
})

describe('changedSerialParams：第二次 connect 只带变了的那几样', () => {
  it('数值类换数（波特率/数据位/停止位），wire 标签（校验/流控）原样；键名换成核心认的', () => {
    expect(changedSerialParams(form, { baud: '9600' })).toEqual({ baud: 9600 })
    expect(changedSerialParams(form, { dataBits: '7', flowControl: 'rtscts' })).toEqual({
      data_bits: 7,
      flow_control: 'rtscts',
    })
    expect(changedSerialParams(form, { stopBits: '2', parity: 'odd' })).toEqual({
      stop_bits: 2,
      parity: 'odd',
    })
  })

  it('没变的字段不带（空补丁给空对象）', () => {
    expect(changedSerialParams(form, {})).toEqual({})
    expect(changedSerialParams(form, { parity: 'even' })).not.toHaveProperty('baud')
  })
})
