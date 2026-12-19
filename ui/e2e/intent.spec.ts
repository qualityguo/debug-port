// 票 ai-operation-modes/02 的场景：终端页顶部的意图状态行。AI 经 MCP 的
// `send` 带 `intent`（这里照 MCP 服务的路数：没有 Origin 头的 WebSocket 就是
// AI 外壳，核心按 AI 对待），事件先于回答广播（票 ai-input-visibility/02 的
// 同一条广播路），界面跟着事件就地换行——下一条意图来了替换，缺意图的保持
// 上一条；没申报过的不画可点的意图按钮，但空提示照画（票 ui-polish3/01 起：
// 状态行并入「记录」开关整行常驻；2026-12-19 用户口径：默认态就有空的
// 「🤖 正在做：」提示，格式与有意图时同一份）。调试机那头是假板子。

import { expect, type Page } from '@playwright/test'
import { test } from './harness'

/** AI 外壳的一嘴（ai-toggle.spec 同款）：Node 侧开一条不带 Origin 的
 *  WebSocket，调一个本地接口方法，等带着 id 的回答。连接刚好失败返回
 *  not-ok，交给 expect.poll 去重试——瞬时的握手失败不该炸掉整个 poll。 */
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
      // 假板子的报时会推二进制流帧（Frame::Stream 广播到每个外壳）：AI 外壳
      // 也收得到，不是 JSON，跳过——只认文本帧里的回答。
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

const send = (url: string, intent?: string) =>
  aiCall(url, 'send', {
    page: 'gui:0',
    text: 'ls',
    hex: null,
    append_newline: true,
    ...(intent === undefined ? {} : { intent }),
  })

/** 票 01 的审批门已并（AI 写默认必问）：本票场景里没有人在框上点放行，照
 * Rust 侧 `testutil::auto_approve` 的路数开一条后台 ws，轮询待批单逐条
 * 「放行一次」，send 才能落板。实例关掉后连接断开，轮询自然收摊。 */
function autoApprove(url: string) {
  const host = new URL(url).host
  const token = url.split('#')[1] ?? ''
  const ws = new WebSocket(`ws://${host}/ws?token=${token}`)
  let nextId = 1
  const call = (method: string, params: Record<string, unknown>) =>
    ws.send(JSON.stringify({ id: nextId++, method, params }))
  ws.onopen = () => {
    const timer = setInterval(() => {
      if (ws.readyState !== WebSocket.OPEN) {
        clearInterval(timer)
        return
      }
      call('list_pending_approvals', {})
    }, 100)
  }
  ws.onmessage = (event) => {
    if (typeof event.data !== 'string') return
    const message = JSON.parse(event.data) as {
      result?: { requests?: Array<{ request: number }> }
    }
    for (const each of message.result?.requests ?? []) {
      call('resolve_approval', { request: each.request, choice: 'allow-once' })
    }
  }
}

/** 全量 e2e 负载下实例的广播到界面有延迟：状态行的断言窗口放宽到导航同级。 */
const LINE_TIMEOUT = 15_000

/** 状态行该显示的意图。 */
const expectLine = (page: Page, text: string) =>
  expect(page.locator('.ai-intent-line')).toHaveText(text, { timeout: LINE_TIMEOUT })

test.describe('终端页的意图状态行', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('带意图显示、下一条替换、缺意图保持、点开看历史；无意图时空提示照画', async ({
    shell,
  }) => {
    const { page, url } = shell
    await expect(page.locator('.status')).toHaveText('已连接')
    autoApprove(url)

    // 终端页自己的连接跟上（terminal.spec 的 waitLive 同款）：假板子每两秒
    // 报一次时，xterm 看到「报时」才算页面级的字节流和事件都通了——不然
    // send 的 ai_input 事件会跑在页面连接加入之前，谁也收不到。
    await expect
      .poll(async () => (await page.locator('.xterm-rows').textContent()) ?? '', {
        timeout: 20_000,
      })
      .toContain('报时')

    // 从没申报过：意图提示空着画——空的「🤖 正在做：」，格式与有意图时同一
    // 份（2026-12-19 用户口径）；不带 aria-expanded（不是可点的按钮，没有
    // 历史可展开）。状态行整行常驻（票 ui-polish3/01），「记录」勾选框照旧在。
    await expect(page.locator('.ai-intent-line')).toHaveText('🤖 正在做：', {
      timeout: LINE_TIMEOUT,
    })
    await expect(page.locator('.ai-intent-line')).not.toHaveAttribute('aria-expanded')
    await expect(page.locator('.ai-intent .term-record-toggle')).toBeVisible()

    // 带 intent 的 send：状态行显示该意图。
    await expect.poll(() => send(url, '确认目录结构')).toMatchObject({ ok: true })
    await expectLine(page, '🤖 正在做：确认目录结构')

    // 下一条意图到来时替换。
    await expect.poll(() => send(url, '查看进程')).toMatchObject({ ok: true })
    await expectLine(page, '🤖 正在做：查看进程')

    // 缺 intent 的 send：命令照常落板（回答 ok），状态行保持上一条。
    await expect.poll(() => send(url)).toMatchObject({ ok: true })
    await expectLine(page, '🤖 正在做：查看进程')

    // 点开：近期带意图标记的命令历史（缺意图的那条不在里面）。
    await page.locator('.ai-intent-line').click()
    const history = page.locator('.ai-intent-history li')
    await expect(history).toHaveCount(2, { timeout: LINE_TIMEOUT })
    await expect(history.first()).toContainText('确认目录结构')
    await expect(history.nth(1)).toContainText('ls')
  })
})

test.describe('两页意图行对齐（2026-12-19 用户口径：收发页与终端页的 AI 行不跳位）', () => {
  test('默认两页的意图行同位同高：切页签时这一行纹丝不动', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 默认启动两页都在（收发 1 + 终端 1）。逐页量意图行与空提示的盒。
    // 点页签后等新槽位的意图行现身再量——new_page/切页的渲染与回答是两拍。
    const boxOf = async (tabText: string) => {
      await page.locator('.tabbar .tab', { hasText: tabText }).click()
      const slot = page.locator('.page-slot:not([hidden])')
      await expect(slot.locator('.ai-intent')).toBeVisible()
      const row = await slot.locator('.ai-intent').boundingBox()
      const line = await slot.locator('.ai-intent-line').boundingBox()
      expect(row).not.toBeNull()
      expect(line).not.toBeNull()
      return { row: row!, line: line! }
    }
    const term = await boxOf('终端')
    const sr = await boxOf('收发')

    // 同位同高（±1px 吸收亚像素）：行盒与「🤖 正在做：」的起笔都对得上。
    // 上差曾是 2px（.term-page 顶衬 8px vs .send-receive 10px，切页签整行
    // 跳一下），收口后与左右差、高差一起钉死。
    expect(Math.abs(sr.row.y - term.row.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(sr.row.x - term.row.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(sr.row.height - term.row.height)).toBeLessThanOrEqual(1)
    expect(Math.abs(sr.line.y - term.line.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(sr.line.x - term.line.x)).toBeLessThanOrEqual(1)
  })
})
