// 票 ai-operation-modes/01 的外壳侧场景（评审补的 e2e）：AI 写默认必问，
// 界面的审批框是唯一的授权面。审批域的 wiring 场景（弹框开合、整单落定三路、
// 免问勾选折算与白名单面板的查/清、批准后自动切目标页、键盘 Enter/Esc、
// 暂不处理与状态栏唤回）随票 arch-deepening-2/05 迁 vitest useApprovals.test
// 即删（spec 决定 6，迁移即删除）；这里留的是审批观感（原文可读、三颗铺满）
// 与「拒绝后 AI 侧收指路文案、框收起」的端到端一口气——框弹出、原文展示、
// 裁决发送、结果事件收起这条主链路还有真核心压着。落定的另外几路（超时、
// 总闸拨挡、页面关）的判定在核心，approval_gate.rs 的单测钉着（同类豁免
// allow-class 记账后静默放行 / fire_due 超时落拒 / 总闸关压过在途单 / 页面
// 关作废落拒）。调试机那头是假板子；本 spec 刻意不挂全局 autoApprove——
// 挂了框就永不弹。

import { expect, type Page } from '@playwright/test'
import { test } from './harness'

/** AI 外壳的一嘴（intent.spec 同款）：Node 侧开一条不带 Origin 的 WebSocket，
 *  调一个本地接口方法，等带着 id 的回答。连接刚好失败返回 not-ok，交给
 *  expect.poll 去重试——瞬时的握手失败不该炸掉整个 poll。 */
function aiCall(
  url: string,
  method: string,
  params: Record<string, unknown>,
): Promise<{ ok: boolean; error: string | null }> {
  const host = new URL(url).host
  const token = url.split('#')[1] ?? ''
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://${host}/ws?token=${token}`)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }))
    ws.onmessage = (event) => {
      // 假板子的报时会推二进制流帧（Frame::Stream 广播到每个外壳）：不是
      // JSON，跳过——只认文本帧里的回答。
      if (typeof event.data !== 'string') return
      const message = JSON.parse(event.data) as {
        id?: number
        ok?: boolean
        error?: string | null
      }
      if (message.id === 1) {
        resolve({ ok: message.ok === true, error: message.error ?? null })
        ws.close()
      }
    }
    ws.onerror = () => resolve({ ok: false, error: '接口连不上' })
  })
}

const send = (url: string, text: string) =>
  aiCall(url, 'send', {
    page: 'gui:0',
    text,
    hex: null,
    append_newline: true,
  })

/** 全量 e2e 负载下实例的广播到界面有延迟：断言窗口放宽到导航同级。 */
const WAIT = 15_000

/** 等终端页自己的连接跟上（intent.spec 的 waitLive 同款）：假板子每两秒报
 *  一次时，xterm 看到「报时」才算页面级的字节流和事件都通了。 */
const waitLive = async (page: Page) => {
  await expect(page.locator('.status')).toHaveText('已连接', { timeout: WAIT })
  await expect
    .poll(async () => (await page.locator('.xterm-rows').textContent()) ?? '', { timeout: 20_000 })
    .toContain('报时')
}

const approvalBox = (page: Page) => page.locator('.confirm[aria-label="AI 写待审批"]')

/** 原文块必须可读（approval-dialog-polish）：内容非空之外，文字色与底色还
 *  得分得清——「白纸白字」「黑底黑字」这类看不清的回归机器拦在这。 */
const expectReadableText = async (page: Page) => {
  const styles = await approvalBox(page)
    .locator('.approval-text')
    .evaluate((element) => {
      const computed = getComputedStyle(element)
      return { color: computed.color, background: computed.backgroundColor }
    })
  expect(styles.color).not.toBe(styles.background)
}

/** 三颗铺满最后一行（approval-dialog-polish）：等宽，且总宽顶满排布行。 */
const expectFullRowActions = async (page: Page) => {
  const rows = await approvalBox(page).locator('.confirm-actions').boundingBox()
  const buttons = await approvalBox(page).locator('.confirm-actions button').all()
  expect(buttons).toHaveLength(3)
  const widths: number[] = []
  for (const button of buttons) {
    const box = await button.boundingBox()
    widths.push(box!.width)
  }
  expect(widths).toHaveLength(3)
  const [allow, deny, later] = widths as [number, number, number]
  expect(Math.abs(allow - deny)).toBeLessThan(2)
  expect(Math.abs(deny - later)).toBeLessThan(2)
  // 铺满：首尾两颗顶到排布行两端（gap 从样式现读，不钉像素）。
  const boxes = []
  for (const button of buttons) {
    boxes.push(await button.boundingBox())
  }
  expect(Math.abs(boxes[0]!.x - rows!.x)).toBeLessThan(2)
  const last = boxes[boxes.length - 1]!
  expect(Math.abs(last.x + last.width - (rows!.x + rows!.width))).toBeLessThan(2)
}

test.describe('审批框（票 ai-operation-modes/01）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('拒绝后 AI 侧收指路文案、框收起；原文可读、三颗等宽铺满（批准/落定/切页/免问/键盘的 wiring 场景已随票 arch-deepening-2/05 迁 vitest useApprovals.test 即删，观感断言归并至此）', async ({
    shell,
  }) => {
    const { page, url } = shell
    await waitLive(page)

    // 没人批之前 send 扣着不答：框带着原文弹出来。
    const pending = send(url, 'whoami')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('whoami', {
      timeout: WAIT,
    })

    // 原文可读、三颗铺满最后一行（approval-dialog-polish）。
    await expectReadableText(page)
    await expectFullRowActions(page)

    // 拒绝：send 的回答是错误，带指路文案（不拒之门外）；框跟着结果事件收起。
    await approvalBox(page).locator('.approval-deny').click()
    await expect
      .poll(async () => (await pending).error ?? '', { timeout: WAIT })
      .toContain('不要原样重发')
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
  })
})
