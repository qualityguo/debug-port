// 票 18 的冒烟场景。场景约定（docs/场景约定.md）：对齐清单里一条非纯外观要点 =
// 一条场景，名字贴清单原文；这几条出自票 18 的 checklist 原文。
// 页面区按种类渲染、退出入口的完整对齐场景由 19–23 各自积累。

import { expect } from '@playwright/test'
import { test } from './harness'

test.describe('冒烟：开壳后状态栏到「已连接」', () => {
  test('开壳后状态栏到「已连接」', async ({ shell }) => {
    await expect(shell.page.locator('.status')).toHaveText('已连接')
  })
})

test.describe('冒烟：--serial 启动页', () => {
  test.use({ startup: { kind: 'serial' } })

  test('带 --serial 启动页时标签栏可见对应标签', async ({ shell }) => {
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    await expect(shell.page.locator('.tabbar .tab', { hasText: '终端' })).toBeVisible()
  })
})

test.describe('冒烟：--ssh 启动页', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('带 --ssh 启动页时标签栏可见对应标签', async ({ shell }) => {
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    await expect(shell.page.locator('.tabbar .tab', { hasText: '终端' })).toBeVisible()
  })

  test('终端页占位保住 M0 的键入路径（watchPage、流帧、onData）', async ({ shell }) => {
    // 键入走 M0 的路：xterm onData → 写入帧 → 核心 → 板子，回显从流帧回来。
    // 报时行证明流帧在进终端；键入的回显证明 onData 在发。
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    await expect
      .poll(async () => shell.page.locator('.xterm-rows').textContent(), { timeout: 15_000 })
      .toContain('报时')
    await shell.page.keyboard.type('hi')
    await shell.page.keyboard.press('Enter')
    await expect
      .poll(async () => shell.page.locator('.xterm-rows').textContent(), { timeout: 15_000 })
      .toContain('you typed it')
  })
})

test.describe('冒烟：收发页占位', () => {
  test('收发页显示连接区与已关闭态（票 20 的表单落地后替掉占位断言）', async ({ shell }) => {
    // 外壳还没有加号（票 19），页面区路由得有别的办法见到收发页：经接口开一页，
    // 刷新让外壳重取页面列表（页面列表事件广播也是票 19 的）。
    await shell.page.evaluate(
      () =>
        new Promise<string>((resolve, reject) => {
          const ws = new WebSocket(`ws://${location.host}/ws?token=${location.hash.slice(1)}`)
          ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'new_page', params: { plugin: 'send_receive' } }))
          ws.onmessage = (event) => {
            const answer = JSON.parse(String(event.data)) as { ok: boolean; error: string | null }
            resolve(answer.ok ? 'opened' : `failed: ${answer.error}`)
            ws.close()
          }
          ws.onerror = () => reject(new Error('接口连不上'))
        }),
    )
    await shell.page.reload()
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    // 连接区亮出三态与类型，标签栏可见收发页。
    // 首次默认两页在（票 19：收发、终端），经接口开的这条叫收发 2，认准它那份。
    const created = shell.page.locator('.page-slot').nth(2)
    await expect(created.locator('.conn-state')).toContainText('已关闭')
    await expect(created.locator('.conn-type')).toHaveValue('serial')
    await expect(shell.page.locator('.tabbar .tab', { hasText: '收发 2' })).toBeVisible()
  })
})

test.describe('冒烟：退出入口', () => {
  test('点「退出」调 exit，核心收尾，外壳显示已断开态', async ({ shell }) => {
    // 开壳是连着的，退出入口在状态栏右端。
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    await shell.page.locator('.exit').click()
    // 三态文案沿用 M0 语义：核心收尾退出，连接断开，外壳如实显示。
    await expect(shell.page.locator('.status')).toHaveText(
      '和核心的连接断了。重新启动 debug-port，再刷新这一页。',
    )
  })
})
