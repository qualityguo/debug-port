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
