// 票 ai-input-visibility/05 的场景：状态栏「AI 写」toggle。开关存核心（票 04），
// 界面连上查一次初值、之后跟着 ai_write_changed 事件走，按钮在外壳层——多标签/
// 多外壳看到同一状态。点击乐观翻转；AI 侧的「写」按外壳种类判定（票 02）：
// 没有 Origin 头的 WebSocket 就是 AI（MCP 服务走的就是这条路数，这里的错误文案
// 就是 MCP 工具响应里 agent 看到的那句）。调试机那一头照旧是假调试机。

import { expect, type Page } from '@playwright/test'
import { test } from './harness'

/** AI 外壳的一嘴：Node 侧开一条不带 Origin 的 WebSocket（核心按 AI 对待），
 *  调一个本地接口方法，等带着 id 的回答（事件没有 id，别接错）。 */
function aiCall(
  url: string,
  method: string,
  params: Record<string, unknown>,
): Promise<{ ok: boolean; error: string | null }> {
  const host = new URL(url).host
  const token = url.split('#')[1] ?? ''
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${host}/ws?token=${token}`)
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }))
    ws.onmessage = (event) => {
      // 终端流帧走二进制（Blob），只有文本帧才是接口回答，跳过流帧。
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
    ws.onerror = () => reject(new Error('接口连不上'))
  })
}

const SEND = { page: 'gui:0', text: 'probe-from-ai', hex: null, append_newline: false }

/** 在浏览器另一个标签里开同一个外壳地址（新外壳：初值查询走的这条路）。 */
async function secondShell(page: Page, url: string): Promise<Page> {
  const other = await page.context().newPage()
  await other.goto(url)
  return other
}

test.describe('状态栏「AI 写」toggle', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('点击翻转（乐观更新，屏蔽态警示描边）；另一外壳事件跟随、新外壳初值一致；AI 侧被拒的错误在工具响应里', async ({
    shell,
  }) => {
    const toggle = shell.page.locator('.ai-toggle')
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    await expect(toggle).toHaveText('AI 写：允许')

    // 点击即翻（乐观更新）：按钮先变，屏蔽态有警示色描边。
    await toggle.click()
    await expect(toggle).toHaveText('AI 写：已屏蔽')
    await expect(toggle).toHaveClass(/ai-toggle-blocked/)

    // AI 侧被拒：没有 Origin 的外壳就是 AI（MCP 服务同一路），业务层文案
    // 原样回到工具响应里。
    await expect
      .poll(() => aiCall(shell.url, 'send', SEND), { timeout: 10_000 })
      .toEqual({ ok: false, error: '人已在界面屏蔽 AI 输入' })

    // 另一外壳（同地址新开一页）看到同一状态：初值连上查一次——开页时已是屏蔽。
    const other = await secondShell(shell.page, shell.url)
    const otherToggle = other.locator('.ai-toggle')
    await expect(other.locator('.status')).toHaveText('已连接')
    await expect(otherToggle).toHaveText('AI 写：已屏蔽')

    // 那边点回允许，这边跟着事件就地回：两个外壳同一份全局状态。
    await otherToggle.click()
    await expect(toggle).toHaveText('AI 写：允许')
    await expect(toggle).not.toHaveClass(/ai-toggle-blocked/)
    await expect(otherToggle).toHaveText('AI 写：允许')

    // 解除后 AI 写恢复：AI 的写先过审批框（ai-operation-modes/01），批准后
    // 扣着的工具响应兑现 ok，send 落到假调试机上。
    const restored = aiCall(shell.url, 'send', SEND)
    await expect(shell.page.locator('.approval-allow-once')).toBeVisible()
    await shell.page.locator('.approval-allow-once').click()
    await expect(restored).resolves.toMatchObject({ ok: true })
    await other.close()
  })

  test('总闸挨着退出（approval-dialog-polish）：在状态栏里、退出左边', async ({ shell }) => {
    const { page } = shell
    const toggle = page.locator('.statusbar .ai-toggle')
    await expect(toggle).toBeVisible()
    const [toggleBox, exitBox] = await Promise.all([
      toggle.boundingBox(),
      page.locator('.statusbar .exit').boundingBox(),
    ])
    expect(toggleBox).not.toBeNull()
    expect(exitBox).not.toBeNull()
    expect(toggleBox!.x + toggleBox!.width).toBeLessThanOrEqual(exitBox!.x)
  })

  test('样式档位（票 ui-restyle-b/02）：允许挂描边 chip 档（btn-ghost），已屏蔽再挂警示色实底档', async ({
    shell,
  }) => {
    const toggle = shell.page.locator('.statusbar .ai-toggle')
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    // 允许一档：状态栏描边 chip（btn-ghost 打底），没有警示色档。
    await expect(toggle).toHaveText('AI 写：允许')
    await expect(toggle).toHaveClass(/btn-ghost/)
    await expect(toggle).not.toHaveClass(/ai-toggle-blocked/)

    // 已屏蔽一档：仍是描边 chip 档打底，另挂 ai-toggle-blocked 换警示色实底。
    await toggle.click()
    await expect(toggle).toHaveText('AI 写：已屏蔽')
    await expect(toggle).toHaveClass(/btn-ghost/)
    await expect(toggle).toHaveClass(/ai-toggle-blocked/)
    await toggle.click()
    await expect(toggle).not.toHaveClass(/ai-toggle-blocked/)
  })
})
