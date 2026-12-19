// 票 ai-operation-modes/01 的外壳侧场景（评审补的 e2e）：AI 写默认必问，
// 界面的审批框是唯一的授权面。三条路各验一遍——批准（命令落板、框收起）、
// 拒绝（AI 侧收指路文案）、同类免问（登记后同类的命令不再弹框）。
// 调试机那头是假板子；本 spec 刻意不挂全局 autoApprove——挂了框就永不弹。

import { expect, type Page } from '@playwright/test'
import { callMethod, createPage, test } from './harness'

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

  test('AI 写弹框，批准后命令落板、框收起', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)

    // 没人批之前 send 扣着不答：框带着原文弹出来。
    const pending = send(url, 'uname -a')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('uname -a', {
      timeout: WAIT,
    })

    // 原文可读、三颗铺满最后一行（approval-dialog-polish）。
    await expectReadableText(page)
    await expectFullRowActions(page)

    // 批准：回答兑现，框收起，命令落板（假板子回显键入）。
    await approvalBox(page).locator('.approval-allow-once').click()
    await expect.poll(() => pending).toMatchObject({ ok: true })
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
    await expect
      .poll(async () => (await page.locator('.xterm-rows').textContent()) ?? '', {
        timeout: WAIT,
      })
      .toContain('uname -a')
  })

  test('拒绝后 AI 侧收指路文案、框收起', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)

    const pending = send(url, 'whoami')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('whoami', {
      timeout: WAIT,
    })
    await expectReadableText(page)

    // 拒绝：send 的回答是错误，带指路文案（不拒之门外）；框跟着结果事件收起。
    await approvalBox(page).locator('.approval-deny').click()
    await expect
      .poll(async () => (await pending).error ?? '', { timeout: WAIT })
      .toContain('不要原样重发')
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
  })

  test('勾选「本次不再询问」登记后，同类命令不再弹框', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)

    // 第一条 df：框上勾「本次不再询问」再点允许，登记归类标签 df 后放行。
    const first = send(url, 'df -h')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('df -h', {
      timeout: WAIT,
    })
    await expectReadableText(page)
    await approvalBox(page).locator('.approval-again input').check()
    await approvalBox(page).locator('.approval-allow-once').click()
    await expect.poll(() => first).toMatchObject({ ok: true })
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })

    // 白名单登记到了核心（人的授权面可查）。
    await expect
      .poll(async () => {
        const answer = await callMethod<{ classes?: string[] }>(page, 'list_exemptions', {})
        return answer.result?.classes
      }, { timeout: WAIT })
      .toEqual(['df'])

    // 同类的第二条 df：不再弹框，直接落板回答 ok。
    const second = send(url, 'df -h')
    await expect.poll(() => second).toMatchObject({ ok: true })
    await expect(approvalBox(page)).toHaveCount(0)
  })
})

test.describe('豁免白名单的独立入口（票 ai-write-waiting）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('没有待批时也能从状态栏查看与清理白名单', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)

    // 先登记一条豁免（框上勾「本次不再询问」再点允许）。
    const first = send(url, 'df -h')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('df -h', {
      timeout: WAIT,
    })
    await approvalBox(page).locator('.approval-again input').check()
    await approvalBox(page).locator('.approval-allow-once').click()
    await expect.poll(() => first).toMatchObject({ ok: true })
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })

    // 现在没有任何待批、框也不在：状态栏入口照样能打开面板、看到条目。
    await page.locator('.exemptions-standalone .approval-exemptions-toggle').click()
    const popover = page.locator('.exemptions-popover')
    await expect(popover.locator('.approval-exemption-class')).toHaveText('df', {
      timeout: WAIT,
    })

    // 单条清除：清完面板如实显示「暂无豁免条目」，核心那边也查不到了。
    await popover.locator('.approval-exemption-clear').click()
    await expect(popover.locator('.approval-exemptions-empty')).toHaveText('暂无豁免条目', {
      timeout: WAIT,
    })
    await expect
      .poll(async () => {
        const answer = await callMethod<{ classes?: string[] }>(page, 'list_exemptions', {})
        return answer.result?.classes
      }, { timeout: WAIT })
      .toEqual([])
  })
})

test.describe('批准后自动切到目标页（票 approval-follow-page/01）', () => {
  test.use({ startup: { kind: 'ssh' } })

  // 场景地基：send 写死目标页 gui:0（启动页「终端 1」）；人先经夹具起第二个
  // 页签「收发 1」（建页自动选中，tab-shell 的既有语义）——「当前选中的页签」
  // 就离开了目标页。页签选中断言照 tab-shell.spec：.tabbar .tab.tab-current .tab-title。
  const currentTabTitle = (page: Page) => page.locator('.tabbar .tab.tab-current .tab-title')

  test('在第二个页签上点「允许」：选中的页签切回目标页，写入落地看得见', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)
    await createPage(page, '收发页')
    // 本地接口建页不自动选中（选中的是人的偏好）：人点上第二个页签——
    // 这正是用户故事里「人在收发页看日志」的动作。
    await page.locator('.tabbar .tab', { hasText: '收发 1' }).click()
    await expect(currentTabTitle(page)).toHaveText('收发 1', { timeout: WAIT })

    // 没人批之前框先弹出来，目标页带着标题（搭车小项）：批前就能对上号是哪个页签。
    const pending = send(url, 'uname -a')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('uname -a', {
      timeout: WAIT,
    })
    await expect(approvalBox(page)).toContainText('写入页面：终端 1')

    // 批准：回答兑现、框收起，选中的页签切回目标页——页面都挂着（隐藏不卸载），
    // 切回来正好亲眼看着命令回显落地。
    await approvalBox(page).locator('.approval-allow-once').click()
    await expect.poll(() => pending).toMatchObject({ ok: true })
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
    await expect(currentTabTitle(page)).toHaveText('终端 1', { timeout: WAIT })
    await expect
      .poll(async () => (await page.locator('.xterm-rows').textContent()) ?? '', { timeout: WAIT })
      .toContain('uname -a')
  })

  test('键盘 Enter 批准：同样切到目标页', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)
    await createPage(page, '收发页')
    // 本地接口建页不自动选中（选中的是人的偏好）：人点上第二个页签——
    // 这正是用户故事里「人在收发页看日志」的动作。
    await page.locator('.tabbar .tab', { hasText: '收发 1' }).click()
    await expect(currentTabTitle(page)).toHaveText('收发 1', { timeout: WAIT })

    const pending = send(url, 'whoami')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('whoami', {
      timeout: WAIT,
    })
    // 框开着即聚焦框体（一键化）：Enter 就是全局批准键，与鼠标批行为一致。
    await page.keyboard.press('Enter')
    await expect.poll(() => pending).toMatchObject({ ok: true })
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
    await expect(currentTabTitle(page)).toHaveText('终端 1', { timeout: WAIT })
  })

  test('勾「本次不再询问」再点允许：同样切到目标页', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)
    await createPage(page, '收发页')
    // 本地接口建页不自动选中（选中的是人的偏好）：人点上第二个页签——
    // 这正是用户故事里「人在收发页看日志」的动作。
    await page.locator('.tabbar .tab', { hasText: '收发 1' }).click()
    await expect(currentTabTitle(page)).toHaveText('收发 1', { timeout: WAIT })

    const pending = send(url, 'df -h')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('df -h', {
      timeout: WAIT,
    })
    await approvalBox(page).locator('.approval-again input').check()
    await approvalBox(page).locator('.approval-allow-once').click()
    await expect.poll(() => pending).toMatchObject({ ok: true })
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
    await expect(currentTabTitle(page)).toHaveText('终端 1', { timeout: WAIT })
  })

  test('点「拒绝」不切页', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)
    await createPage(page, '收发页')
    // 本地接口建页不自动选中（选中的是人的偏好）：人点上第二个页签——
    // 这正是用户故事里「人在收发页看日志」的动作。
    await page.locator('.tabbar .tab', { hasText: '收发 1' }).click()
    await expect(currentTabTitle(page)).toHaveText('收发 1', { timeout: WAIT })

    const pending = send(url, 'whoami')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('whoami', {
      timeout: WAIT,
    })
    await approvalBox(page).locator('.approval-deny').click()
    await expect
      .poll(async () => (await pending).error ?? '', { timeout: WAIT })
      .toContain('不要原样重发')
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
    // 拒绝就是拒绝：人手头的页签不动。
    await expect(currentTabTitle(page)).toHaveText('收发 1', { timeout: WAIT })
  })

  test('「暂不处理」不切页；从状态栏「N 条待批」唤回再批照样切（story 12）', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)
    await createPage(page, '收发页')
    // 本地接口建页不自动选中（选中的是人的偏好）：人点上第二个页签——
    // 这正是用户故事里「人在收发页看日志」的动作。
    await page.locator('.tabbar .tab', { hasText: '收发 1' }).click()
    await expect(currentTabTitle(page)).toHaveText('收发 1', { timeout: WAIT })

    const pending = send(url, 'uname -a')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('uname -a', {
      timeout: WAIT,
    })
    // 暂不处理只收框：单据挂着，页签不动。
    await approvalBox(page).locator('.approval-collapse').click()
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
    await expect(currentTabTitle(page)).toHaveText('收发 1', { timeout: WAIT })

    // 状态栏的待批提示唤回框，这时批准：切页行为不丢。
    await page.locator('.approval-summon').click()
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('uname -a', {
      timeout: WAIT,
    })
    await approvalBox(page).locator('.approval-allow-once').click()
    await expect.poll(() => pending).toMatchObject({ ok: true })
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
    await expect(currentTabTitle(page)).toHaveText('终端 1', { timeout: WAIT })
  })

  test('目标页先关掉：单据由核心收起，界面不切页、无异常', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)
    await createPage(page, '收发页')
    // 本地接口建页不自动选中（选中的是人的偏好）：人点上第二个页签——
    // 这正是用户故事里「人在收发页看日志」的动作。
    await page.locator('.tabbar .tab', { hasText: '收发 1' }).click()
    await expect(currentTabTitle(page)).toHaveText('收发 1', { timeout: WAIT })

    const pending = send(url, 'uname -a')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('uname -a', {
      timeout: WAIT,
    })
    // 关掉目标页：审批框的幕布盖着页签，界面路径点不到 ×——夹具借本地接口
    // 关页（票 18 借接口开页的先例；确认框交互归 tab-shell 的专属场景）。
    await callMethod(page, 'close_page', { page: 'gui:0' })
    // 核心「页面关」落定路：单据作废落拒（PAGE_CLOSED_GUIDANCE，不是人拒的
    // 指路文案），框跟着结果事件收起。
    await expect
      .poll(async () => (await pending).error ?? '', { timeout: WAIT })
      .toContain('这条待批的写作废')
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
    // 界面不切页：人还停在第二个页签上，外壳↔内核的连接也如实健在。
    await expect(currentTabTitle(page)).toHaveText('收发 1', { timeout: WAIT })
    await expect(page.locator('.status')).toHaveText('已连接')
  })

  test('本来就在目标页上批准：选中不动、页签不闪不抖', async ({ shell }) => {
    const { page, url } = shell
    await waitLive(page)
    await expect(currentTabTitle(page)).toHaveText('终端 1', { timeout: WAIT })

    const pending = send(url, 'uname -a')
    await expect(approvalBox(page).locator('.approval-text')).toHaveText('uname -a', {
      timeout: WAIT,
    })
    await approvalBox(page).locator('.approval-allow-once').click()
    await expect.poll(() => pending).toMatchObject({ ok: true })
    await expect(approvalBox(page)).toHaveCount(0, { timeout: WAIT })
    // 同值 setSelected React 免渲染：选中的页签原样不动。
    await expect(currentTabTitle(page)).toHaveText('终端 1', { timeout: WAIT })
  })
})
