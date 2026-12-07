// 票 19 的场景。场景约定（docs/场景约定.md）：对齐清单（方案第 6 节）「标签壳」
// 段一条非纯外观要点 = 一条场景，名字贴清单原文。接口层的断言归接缝 1
// （crates/dbg-app/tests/tab_shell.rs），场景只断言界面上的表现。

import { expect } from '@playwright/test'
import { test } from './harness'

test.describe('加号新建，弹出页面种类菜单', () => {
  test('加号新建，弹出页面种类菜单，点选后标签按核心命名出现', async ({ shell }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 菜单两项：收发页、终端页；指令页不出现在菜单（迁移范围不含指令页）。
    await page.locator('.tab-add').click()
    const menu = page.locator('.tab-menu')
    await expect(menu).toBeVisible()
    await expect(menu.getByRole('menuitem')).toHaveText(['收发页', '终端页'])
    await expect(menu).not.toContainText('指令页')

    // 点选就新建：首次默认两页占了「收发」「终端」，新终端页叫终端 2。
    await menu.getByRole('menuitem', { name: '终端页' }).click()
    await expect(menu).toBeHidden()
    await expect(page.locator('.tabbar .tab', { hasText: '终端 2' })).toBeVisible()

    // 同种类再开一条：叫收发 2（票 18 的冒烟场景借接口开过收发页，那是没有
    // 加号时的办法；这里走的是加号本身）。
    await page.locator('.tab-add').click()
    await page.locator('.tab-menu').getByRole('menuitem', { name: '收发页' }).click()
    await expect(page.locator('.tabbar .tab', { hasText: '收发 2' })).toBeVisible()
    // 标签的次序就是页面的次序：新建的接在后面。
    await expect(page.locator('.tabbar .tab')).toHaveText(['收发', '终端', '终端 2', '收发 2'])
  })
})
