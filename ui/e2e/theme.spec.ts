// 票 23 的场景。场景约定（docs/场景约定.md）：名字贴对齐清单（方案第 6 节）
// 「外观与约定」段的原文——124 是两套主题跟随系统，125 是环境变量指定主题。
// 主题的接口语义归接缝 1（crates/dbg-app/tests/theme.rs），场景只断言界面上
// 看得见的表现：根元素的 data-theme 与真的换上去的配色。
//
// 夹具导航用的地址带着令牌片段：再 goto 同一个地址是同文档导航，不算刷新。
// 「刷新后」的断言用 page.reload()（真重载）。

import { expect } from '@playwright/test'
import { test } from './harness'

/** 界面生效主题的读法：根元素的 data-theme。 */
const themeOf = (page: import('@playwright/test').Page) =>
  page.evaluate(() => document.documentElement.dataset.theme ?? '')

/** 外壳背景的计算色：两套主题各有一份，切换看得见才作数。 */
const shellBackground = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const shell = document.querySelector('.shell')
    return shell === null ? '' : getComputedStyle(shell).backgroundColor
  })

test.describe('界面有浅色和深色两套主题并跟随系统', () => {
  test('界面有浅色和深色两套主题并跟随系统（不刷新就切）', async ({ page, shell }) => {
    // 未设 DEBUG_ASSISTANT_THEME：跟随系统。夹具的导航是系统默认浅色起步。
    await page.goto(shell.url)
    await expect(page.locator('.status')).toHaveText('已连接')
    await expect.poll(themeOf.bind(null, page)).toBe('light')

    // 没刷新过的记号：换个主题之后它还在，证明切换是 live 的。
    await page.evaluate(() => {
      ;(window as unknown as { live: boolean }).live = true
    })

    // 系统换深色：matchMedia 实时跟着换，不刷新就切。
    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(themeOf.bind(null, page)).toBe('dark')
    const darkBackground = await shellBackground(page)
    expect(darkBackground).not.toBe('')

    // 再换浅色，往返都成立；记号还在——没刷新就切了两次。
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(themeOf.bind(null, page)).toBe('light')
    const lightBackground = await shellBackground(page)
    expect(lightBackground).not.toEqual(darkBackground)
    expect(await page.evaluate(() => (window as unknown as { live?: boolean }).live)).toBe(true)

    // 刷新后首屏就是系统对应的主题（初始化那一次也不等接口、不闪错色）。
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.reload()
    await expect(page.locator('.status')).toHaveText('已连接')
    await expect.poll(themeOf.bind(null, page)).toBe('dark')
    expect(await shellBackground(page)).toEqual(darkBackground)
  })
})
