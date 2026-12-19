// 票 23 的场景：对齐清单（方案第 6 节）收发页段第 55 条原文——「分隔条的位置被
// 记住（所有页面共用最后调的那一次）」。刷新与重启都保留；位置存 window/splitter
// （接缝 1 的设置读写归 crates/dbg-app/tests/settings.rs），场景只断言界面上
// 看得见的表现：真拖、真落盘、真回来。

import { expect, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { callMethod, startServe, test } from './harness'

const settingsPath = (configDir: string) => join(configDir, 'debug-port', 'settings.json')

/** 接收区当下多高（分隔条调的就是它）。只看选中的那页（没选中的挂着但隐藏）。 */
const receiveHeight = (page: Page) =>
  page.evaluate(() => {
    const area = document.querySelector('.page-slot:not([hidden]) .receive-area')
    return area === null ? 0 : area.getBoundingClientRect().height
  })

/** 拖一把分隔条：按住、往下挪 dy 像素、松手。 */
const dragSplitter = async (page: Page, dy: number) => {
  const handle = page.locator('.page-slot:not([hidden]) .splitter')
  await handle.waitFor({ state: 'visible' })
  const box = await handle.boundingBox()
  if (box === null) {
    throw new Error('分隔条量不到尺寸')
  }
  const centerX = box.x + box.width / 2
  const centerY = box.y + box.height / 2
  await page.mouse.move(centerX, centerY)
  await page.mouse.down()
  await page.mouse.move(centerX, centerY + dy, { steps: 8 })
  await page.mouse.up()
}

/** 等设置文件里出现 window.splitter（落盘才走，写回时机在页面）。 */
const waitForSplitterOnDisk = async (configDir: string) => {
  await expect
    .poll(() => {
      try {
        const text = readFileSync(settingsPath(configDir), 'utf8')
        return /"splitter":\s*\[\s*\d+/.test(text) ? text : ''
      } catch {
        return ''
      }
    })
    .not.toBe('')
}

test.describe('分隔条的位置被记住（所有页面共用最后调的那一次）', () => {
  test('分隔条的位置被记住（所有页面共用最后调的那一次）：刷新与重启保留', async ({
    page,
  }) => {
    const work = mkdtempSync(join(tmpdir(), 'dbg-e2e-splitter-'))
    const configDir = join(work, 'config')
    try {
      let afterDrag = 0
      const first = await startServe({
        configDir,
        instanceDir: join(work, 'instances'),
        startup: { kind: 'send-receive' },
      })
      try {
        await page.goto(first.url)
        await expect(page.locator('.status')).toHaveText('已连接')

        // 再开一条收发页：共用说的是「所有页面」。
        await callMethod(page, 'new_page', { plugin: 'send_receive' })
        await expect(page.locator('.tabbar .tab .tab-title')).toHaveText(['收发 1', '收发 2'])

        // 拖一把：接收区往下压，高度真的变了。
        await dragSplitter(page, 120)
        afterDrag = await receiveHeight(page)
        expect(afterDrag).toBeGreaterThan(0)
        await waitForSplitterOnDisk(configDir)

        // 所有页面共用最后调的那一次：切到收发 2，它落的是同一份位置。
        await page.locator('.tab:has(.tab-title:text-is("收发 2"))').click()
        await expect.poll(receiveHeight.bind(null, page)).toBeCloseTo(afterDrag, 0)

        // 刷新保留：同一份设置回来，位置还在。
        await page.reload()
        await expect(page.locator('.status')).toHaveText('已连接')
        await page.locator('.tab:has(.tab-title:text-is("收发 1"))').click()
        await expect.poll(receiveHeight.bind(null, page)).toBeCloseTo(afterDrag, 0)
      } finally {
        await first.stop()
      }

      // 重启保留：新实例、同一份设置目录，页面归核心重建，分隔条照旧落。
      const second = await startServe({
        configDir,
        instanceDir: join(work, 'instances-b'),
        startup: { kind: 'send-receive' },
      })
      try {
        await page.goto(second.url)
        await expect(page.locator('.status')).toHaveText('已连接')
        await expect.poll(receiveHeight.bind(null, page)).toBeCloseTo(afterDrag, 0)
      } finally {
        await second.stop()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})

test.describe('发送框随发送区伸缩（验收修复：原 4.5rem 定高，拖分隔条看不出变化）', () => {
  test('分隔条往上拖，发送框跟着变高，且和发送区高度对得上', async ({ page }) => {
    const work = mkdtempSync(join(tmpdir(), 'dbg-e2e-sendtext-'))
    try {
      const serve = await startServe({
        configDir: join(work, 'config'),
        instanceDir: join(work, 'instances'),
        startup: { kind: 'send-receive' },
      })
      try {
        await page.goto(serve.url)
        await expect(page.locator('.status')).toHaveText('已连接')

        const sendTextHeight = (page: Page) =>
          page.evaluate(() => {
            const el = document.querySelector('.page-slot:not([hidden]) .send-text')
            return el === null ? 0 : el.getBoundingClientRect().height
          })

        const before = await sendTextHeight(page)
        await dragSplitter(page, -100)
        const after = await sendTextHeight(page)
        expect(after).toBeGreaterThan(before)

        // 窗格和输入行一致：顶行 + 发送框行（发送框与发送按钮同行，票
        // sr-side-groups/01）+ 间距 + 卡片衬垫 ≈ 发送区总高（看得见的对齐；
        // 卡片衬垫是票 sr-relayout/01 起的分层底）。等式按 border-box 算：
        // §4.5 卡描边 +2（上下各 1px 在 areaBox 里、不在 padding 里）、
        // 卡头下距 +2（.sr-card-head margin-bottom），两项都要补进左侧。
        const disagreement = await page.evaluate(() => {
          const slot = '.page-slot:not([hidden])'
          const area = document.querySelector(`${slot} .send-area`)
          const head = document.querySelector(`${slot} .send-area .options-row`)
          const row = document.querySelector(`${slot} .send-area .send-row`)
          if (area === null || head === null || row === null) return Number.NaN
          const areaBox = area.getBoundingClientRect()
          const headBox = head.getBoundingClientRect()
          const rowBox = row.getBoundingClientRect()
          const style = getComputedStyle(area)
          const gap = parseFloat(style.rowGap)
          const pad =
            parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
          // §4.5 卡描边 +2、卡头下距 +2（.sr-card-head margin-bottom: 2px）。
          return Math.abs(
            headBox.height + gap + rowBox.height + pad + 2 + 2 - areaBox.height,
          )
        })
        expect(disagreement).toBeLessThan(2)
      } finally {
        await serve.stop()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})

test.describe('陈旧高度现夹（2026-12-19 用户报：旧窗口存档的大分隔条把发送卡挤成负高，发送框连按钮溢出卡壳压到状态栏）', () => {
  test('档案里塞一条超大的接收区高度：落定时现夹，发送框连按钮不出卡壳', async ({ page }) => {
    const work = mkdtempSync(join(tmpdir(), 'dbg-e2e-splitter-clamp-'))
    const configDir = join(work, 'config')
    try {
      // 档案先于服务写好：模拟「很高窗口存的分隔条」落到矮窗口。
      mkdirSync(dirname(settingsPath(configDir)), { recursive: true })
      writeFileSync(settingsPath(configDir), JSON.stringify({ window: { splitter: [100000, 300] } }))

      const serve = await startServe({
        configDir,
        instanceDir: join(work, 'instances'),
        startup: { kind: 'send-receive' },
      })
      try {
        await page.goto(serve.url)
        await expect(page.locator('.status')).toHaveText('已连接')

        // 发送框与按钮整体留在发送卡壳之内：两者的底都不越过卡的底
        // （压到状态栏上就是这条的红）。落定现夹后接收区也到不了天文数字。
        // 用 poll 等一拍：页面起来先按档案粗画、随即被 applyRecvHeight 现夹，
        // 中途那一帧量到的是夹前的布局。
        await expect
          .poll(() =>
            page.evaluate(() => {
              const slot = '.page-slot:not([hidden])'
              const area = document.querySelector(`${slot} .send-area`)
              const button = document.querySelector(`${slot} .send-button`)
              const text = document.querySelector(`${slot} .send-text`)
              if (area === null || button === null || text === null) return Number.NaN
              const areaBox = area.getBoundingClientRect()
              return Math.max(
                button.getBoundingClientRect().bottom - areaBox.bottom,
                text.getBoundingClientRect().bottom - areaBox.bottom,
              )
            }),
          )
          .toBeLessThanOrEqual(1)
        const recv = await receiveHeight(page)
        expect(recv).toBeLessThan(1000)

        // 现夹之后发送卡到手 ≥ 最小高 100px（SEND_CARD_MIN_PX，2026-12-19
        // 用户口径）：卡头 + 一整行可见的发送框，不许挤成一指宽。
        const cardHeight = await page.evaluate(() => {
          const area = document.querySelector('.page-slot:not([hidden]) .send-area')
          return area === null ? 0 : area.getBoundingClientRect().height
        })
        expect(cardHeight, '发送卡被挤到最小高以下了').toBeGreaterThanOrEqual(100)
      } finally {
        await serve.stop()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})
