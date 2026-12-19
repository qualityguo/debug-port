// 票 18 的冒烟场景。场景约定（docs/场景约定.md）：对齐清单里一条非纯外观要点 =
// 一条场景，名字贴清单原文；这几条出自票 18 的 checklist 原文。
// 页面区按种类渲染、退出入口的完整对齐场景由 19–23 各自积累。

import { expect } from '@playwright/test'
import { callMethod, openConnPop, test } from './harness'

test.describe('冒烟：开壳后状态栏到「已连接」', () => {
  test('开壳后状态栏到「已连接」', async ({ shell }) => {
    await expect(shell.page.locator('.status')).toHaveText('已连接')
  })
})

test.describe('冒烟：--serial 启动页', () => {
  test.use({ startup: { kind: 'serial' } })

  test('带 --serial 启动页时标签栏可见对应标签', async ({ shell }) => {
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    // --serial 启动页是终端页但没连（目标设备不存在，连接如实回已关闭）：
    // 页签维持页名（config-popup/02 的摘要只属已连接）。--ssh 那条冒烟才是
    // 连着进来的（页签是「SSH · …」摘要）。
    await expect(shell.page.locator('.tabbar .tab', { hasText: '终端' })).toBeVisible()
  })
})

test.describe('冒烟：--ssh 启动页', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('带 --ssh 启动页时标签栏可见对应标签', async ({ shell }) => {
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    // --ssh 启动页一上来就连（调试机是假件）：页签文本是「SSH · …」摘要
    // （config-popup/02）。--serial 那条冒烟没连，页签维持页名。
    await expect(shell.page.locator('.tabbar .tab', { hasText: 'SSH ·' })).toBeVisible()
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
  test('收发页显示连接区与已关闭态（连接段住页签「⋯」的弹层——plus-direct-create/01 后唯一的表单宿主）', async ({ shell }) => {
    // 外壳还没有界面建页路径时（票 19），页面区路由得有别的办法见到收发页：
    // 经接口开一页，刷新让外壳重取页面列表（页面列表事件广播也是票 19 的）。
    await callMethod(shell.page, 'new_page', { plugin: 'send_receive' })
    await shell.page.reload()
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    // 标签栏可见收发页；选中收发 2 开它的「⋯」弹层：连接区在场、状态是
    // 已关闭（这一页的连接段——plus-direct-create/01 起草稿面板退役，
    // ⋯ 弹层是唯一的表单宿主）。
    await shell.page.locator('.tabbar .tab', { hasText: '收发 2' }).click()
    await openConnPop(shell.page, '收发 2')
    await expect(shell.page.locator('.conn-pop .conn-state')).toBeVisible()
    await expect(shell.page.locator('.conn-pop .conn-state')).toHaveText(/已关闭/)
    await expect(shell.page.locator('.tabbar .tab', { hasText: '收发 2' })).toBeVisible()
    await shell.page.keyboard.press('Escape')
  })
})

test.describe('冒烟：退出入口', () => {
  test('点「退出」调 exit，核心收尾，外壳显示已断开态', async ({ shell }) => {
    // 开壳是连着的，退出入口在状态栏右端。
    await expect(shell.page.locator('.status')).toHaveText('已连接')
    await shell.page.locator('.exit').click()
    // 退出先确认（ui-polish2/02）：确认框里点「退出」才真的走。
    await shell.page.locator('.confirm-yes').click()
    // 三态文案沿用 M0 语义：核心收尾退出，连接断开，外壳如实显示。
    await expect(shell.page.locator('.status')).toHaveText(
      '和核心的连接断了。重新启动 debug-port，再刷新这一页。',
    )
  })
})
