// 票 22 的场景：文件选择对话框（ADR 0005：路径经本地接口选取，文件由核心读写）
// 与两张页面的记录流程、发送文件数据源。场景名贴票面 checklist 原文
// （docs/场景约定.md）。落盘内容的断言用 Playwright 的 Node 侧读临时目录——
// 断言的是「核心落盘的最终事实」，不算穿透浏览器。
//
// 选文件走对话框的文件名框手敲绝对路径（旧版 QFileDialog 的常用路径之一），
// 目录导航的点击路线在场景 1 里单独钉。

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { connectSerial, openPanel, test, type Shell } from './harness'

/** 终端画面的文本（xterm 各行的并排，照 terminal.spec.ts 的取法）。 */
const rowsText = async (shell: Shell): Promise<string> =>
  (await shell.page.locator('.xterm-rows').textContent()) ?? ''

/** 等页面连接到「已打开」（连接摘要的药丸在面板里，config-popup/02）。 */
async function waitOpen(shell: Shell): Promise<void> {
  await expect(shell.page.locator('.status')).toHaveText('已连接')
  await openPanel(shell.page)
  await expect(shell.page.locator('#config-panel .term-state')).toHaveText('已打开', {
    timeout: 20_000,
  })
}

/** 造一个装测试文件的临时目录，跑完收掉（场景体在里面跑）。 */
async function withFiles<T>(files: Record<string, Buffer | string>, body: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'dbg-e2e-files-'))
  try {
    for (const [name, content] of Object.entries(files)) {
      writeFileSync(join(dir, name), content)
    }
    return await body(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** 可见页面槽里的控件：多个页面同时挂着时（没选中的隐藏），不误中隐藏那份。
 *  （「记录」勾选框与对话框仍在页面里；「文件数据源」等收发设置在面板上——
 *  config-popup/02。） */
function vis(page: Page, selector: string) {
  return page.locator(`.page-slot:not([hidden]) ${selector}`)
}

/** 面板里的控件（config-popup/02）：连接段与收发设置段挂「页面设置」面板。
 *  注意面板是浮层：点页面体（发送、对话框）会被外点收起（config-popup/01
 *  的语义），动面板控件前用 openPanel 重开。 */
function panelOf(page: Page) {
  return page.locator('#config-panel')
}

test.describe('文件选择对话框', () => {
  // 置灰语义（票 ui-availability/02）：操作区要连接开着才能动，所以给一块
  // PTY 调试机先连上——文件对话框是操作区的动作。
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('文件选择对话框：列目录（list_dir 从家目录开始）、上级、进入目录的导航、取消', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    // 点「文件数据源」图标打开对话框（对话框是两种用途共用的一个组件；图标
    // 在数据发送卡头上——票 config-popup/05，connectSerial 已把面板收起，
    // 卡头控件直接可点）。
    await page.locator('.icon-send-file').click()
    const dialog = vis(page, '.file-dialog')
    await expect(dialog).toBeVisible()

    // 不给路径就从家目录开始（list_dir 的约定；夹具把实例的家目录指到小
    // 目录，不碰真用户的家）：列出了条目，当前目录是家目录。
    await expect(dialog.locator('.file-dialog-path')).toHaveText(shell.home)
    const entries = dialog.locator('.file-dialog-list button')
    await expect(entries.first()).toBeVisible()

    // 上级：到家目录的父目录；再点家目录同名条目进回来。
    await dialog.locator('.file-dialog-up').click()
    await expect(dialog.locator('.file-dialog-path')).toHaveText(join(shell.home, '..'))
    await entries.filter({ hasText: basename(shell.home) }).first().click()
    await expect(dialog.locator('.file-dialog-path')).toHaveText(shell.home)

    // 取消：对话框收起，图标不亮、无小片（什么都没选）。
    await dialog.locator('.file-dialog-cancel').click()
    await expect(dialog).not.toBeVisible()
    await expect(page.locator('.icon-send-file')).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('.file-chip')).toHaveCount(0)
  })
})

test.describe('记录类型选择', () => {
  // 同上：操作区在连接开着时才可用（票 ui-availability/02）。
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('记录类型选择照旧版：勾选「记录」后弹类型选择（两个按钮：数据文件/日志文件），选完进对话框挑位置', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    await withFiles({}, async (dir) => {
      // 勾「记录」：先弹类型选择，两个按钮（旧版 send_receive.py 的弹窗语义）。
      await vis(page, '.opt-record').click()
      const kindDialog = vis(page, '.record-kind-dialog')
      await expect(kindDialog).toBeVisible()
      await expect(kindDialog.locator('.record-kind-data')).toBeVisible()
      await expect(kindDialog.locator('.record-kind-log')).toBeVisible()

      // 选「日志文件」：类型弹窗收起，进文件对话框挑位置（界面建议 recv.log）。
      await kindDialog.locator('.record-kind-log').click()
      await expect(kindDialog).not.toBeVisible()
      const dialog = vis(page, '.file-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('.file-dialog-name')).toHaveValue('recv.log')

      // 挑好位置：记录开起来（勾保持勾着），核心按这个路径建了文件（追加打开
      // 就建；没有调试机，内容先空着）。
      const target = join(dir, 'record-a.log')
      await dialog.locator('.file-dialog-name').fill(target)
      await dialog.locator('.file-dialog-ok').click()
      await expect(dialog).not.toBeVisible()
      await expect(vis(page, '.opt-record')).toBeChecked()
      await expect(page.locator('.notice')).toContainText('记录中')
      await expect.poll(() => existsSync(target)).toBe(true)
    })
  })
})

test.describe('收发页记录流程', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('收发页记录流程：选好路径后核心实时落盘；取消选择则「记录」自动取消勾选；再勾选重新选', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    await withFiles({}, async (dir) => {
      // 取消选择：类型弹窗点取消，勾弹回；再勾选重新选，文件对话框点取消，勾也弹回。
      await vis(page, '.opt-record').click()
      await vis(page, '.record-kind-cancel').click()
      await expect(vis(page, '.opt-record')).not.toBeChecked()
      await vis(page, '.opt-record').click()
      await vis(page, '.record-kind-log').click()
      await vis(page, '.file-dialog-cancel').click()
      await expect(vis(page, '.file-dialog')).not.toBeVisible()
      await expect(vis(page, '.opt-record')).not.toBeChecked()

      // 再勾选重新选：这次选到底，发一段，核心实时落盘。
      const target = join(dir, 'record-b.log')
      await vis(page, '.opt-record').click()
      await vis(page, '.record-kind-log').click()
      await vis(page, '.file-dialog-name').fill(target)
      await vis(page, '.file-dialog-ok').click()
      await expect(vis(page, '.opt-record')).toBeChecked()
      await vis(page, '.send-text').fill('live-one')
      await vis(page, '.send-button').click()
      await expect
        .poll(() => {
          try {
            return readFileSync(target, 'utf8')
          } catch {
            return ''
          }
        }, { timeout: 10_000 })
        .toContain('live-one')
    })
  })
})

test.describe('终端页记录', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('终端页记录流程：勾选 → 对话框选文件 → 落盘是洗掉控制序列的可读文本；终端页不提供数据文件类型', async ({
    shell,
  }) => {
    await withFiles({}, async (dir) => {
      const { page } = shell
      // 等连接开起来、调试机在说话（报时行每两秒一条）。waitOpen 开着面板，
      // 「记录」勾选框在页面体上（意图行右端）会被面板盖住——先收起。
      await waitOpen(shell)
      await shell.page.keyboard.press('Escape')
      await expect(shell.page.locator('.config-panel')).toHaveCount(0)
      await expect.poll(async () => rowsText(shell), { timeout: 20_000 }).toContain('报时')

      // 终端页没有数据文件类型：数据文件的选项在界面上不存在。
      await expect(shell.page.locator('.opt-record-data')).toHaveCount(0)

      // 勾「记录」：直接进文件对话框（没有类型选择这一步），挑位置保存。
      const target = join(dir, 'term-record.log')
      await page.locator('.term-record input').click()
      const dialog = page.locator('.term-page .file-dialog')
      await expect(page.locator('.record-kind-dialog')).toHaveCount(0)
      await expect(dialog).toBeVisible()
      await dialog.locator('.file-dialog-name').fill(target)
      await dialog.locator('.file-dialog-ok').click()
      await expect(dialog).not.toBeVisible()
      await expect(page.locator('.term-record input')).toBeChecked()
      await expect(page.locator('.notice')).toContainText('记录中')

      // 落盘的是洗掉控制序列的可读文本：报时的文字在，ANSI 转义序列不在。
      await expect
        .poll(() => {
          try {
            return readFileSync(target, 'utf8')
          } catch {
            return ''
          }
        }, { timeout: 20_000 })
        .toContain('报时')
      const saved = readFileSync(target, 'utf8')
      expect(saved).not.toContain('\x1b')
    })
  })
})

test.describe('落盘内容', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('落盘内容场景：数据文件只存原始数据；日志文件每行带时间戳、方向、字符集（不跟显示日志模式走——方案第 10 节第 17 条的追认语义）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    // 显示日志模式关掉（面板的接收设置段，config-popup/02）：记录照旧带前缀，
    // 不跟显示模式走。开着的面板会盖住页面体右上角的「记录」——动完就收起。
    await openPanel(page)
    await panelOf(page).locator('.opt-log-mode').uncheck()
    await page.keyboard.press('Escape')
    await expect(page.locator('.config-panel')).toHaveCount(0)

    await withFiles({}, async (dir) => {
      // 数据文件：只存原始数据（TX 原文一行、RX 回显一行，没有时间戳前缀）。
      const dataFile = join(dir, 'record-data.bin')
      await vis(page, '.opt-record').click()
      await vis(page, '.record-kind-data').click()
      await vis(page, '.file-dialog-name').fill(dataFile)
      await vis(page, '.file-dialog-ok').click()
      await expect(vis(page, '.opt-record')).toBeChecked()
      await vis(page, '.send-text').fill('one')
      await vis(page, '.send-button').click()
      await expect
        .poll(() => {
          try {
            return readFileSync(dataFile, 'utf8')
          } catch {
            return ''
          }
        }, { timeout: 10_000 })
        .toBe('one\none\n')

      // 日志文件：每行带时间戳、方向、字符集；显示日志模式关着也一样带。
      await vis(page, '.opt-record').uncheck()
      const logFile = join(dir, 'record-log.log')
      await vis(page, '.opt-record').click()
      await vis(page, '.record-kind-log').click()
      await vis(page, '.file-dialog-name').fill(logFile)
      await vis(page, '.file-dialog-ok').click()
      await expect(vis(page, '.opt-record')).toBeChecked()
      await vis(page, '.send-text').fill('two')
      await vis(page, '.send-button').click()
      await expect
        .poll(() => {
          try {
            return readFileSync(logFile, 'utf8')
          } catch {
            return ''
          }
        }, { timeout: 10_000 })
        .toContain('[RX][GBK]two')
      const saved = readFileSync(logFile, 'utf8')
      expect(saved).toContain('[TX][GBK]two')
      expect(saved).toContain('[RX][GBK]two')
      const lines = saved.trim().split('\n')
      expect(lines.length).toBeGreaterThanOrEqual(2)
      for (const line of lines) {
        expect(line).toMatch(/^\[\d{2}:\d{2}:\d{2}\.\d{3}\] \[(TX|RX)\]\[GBK\]two$/)
      }
    })
  })
})

test.describe('暂停期间的记录', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('暂停期间记录语义：暂停显示时收发的帧都不落盘、恢复后继续（票 15 核心语义的界面侧验证；评审 B：暂停对 TX 也全停，spec story 34）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    await withFiles({}, async (dir) => {
      const target = join(dir, 'pause-record.log')
      await vis(page, '.opt-record').click()
      await vis(page, '.record-kind-log').click()
      await vis(page, '.file-dialog-name').fill(target)
      await vis(page, '.file-dialog-ok').click()
      await expect(vis(page, '.opt-record')).toBeChecked()

      // 暂停前：RX 帧照常落盘。
      await vis(page, '.send-text').fill('one')
      await vis(page, '.send-button').click()
      await expect
        .poll(() => readFileSync(target, 'utf8'), { timeout: 10_000 })
        .toContain('[RX][GBK]one')

      // 暂停：收发的帧都不落盘（评审 B：TX 半边也停——spec story 34「显示、
      // 计数和记录都停住」对两个方向都算数；回显 RX 照旧不落）。勾在面板上，
      // 发送交互把它外点收起了，重开。
      await openPanel(page)
      await panelOf(page).locator('.opt-paused').check()
      await vis(page, '.send-text').fill('two')
      await vis(page, '.send-button').click()
      await page.waitForTimeout(700)
      const during = readFileSync(target, 'utf8')
      expect(during).not.toContain('[TX][GBK]two')
      expect(during).not.toContain('[RX][GBK]two')

      // 恢复：新的 RX 帧接着落盘，暂停期间那句不会补上来。
      await openPanel(page)
      await panelOf(page).locator('.opt-paused').uncheck()
      await vis(page, '.send-text').fill('three')
      await vis(page, '.send-button').click()
      await expect
        .poll(() => readFileSync(target, 'utf8'), { timeout: 10_000 })
        .toContain('[RX][GBK]three')
      expect(readFileSync(target, 'utf8')).not.toContain('[RX][GBK]two')
    })
  })
})

test.describe('路径保留', () => {
  // 同上：选路径是操作区的动作，连接开着才能点（票 ui-availability/02）。
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('路径保留：记录文件路径与数据源路径刷新网页后还在（核心 selected_path 随 pages 回来；两种用途在核心是同一份选中状态）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    await withFiles({}, async (dir) => {
      // 先用记录流程把路径选进去（选到一半就够：路径存核心）。
      const target = join(dir, 'kept-path.log')
      await vis(page, '.opt-record').click()
      await vis(page, '.record-kind-log').click()
      await vis(page, '.file-dialog-name').fill(target)
      await vis(page, '.file-dialog-ok').click()
      await expect(vis(page, '.opt-record')).toBeChecked()
      await vis(page, '.opt-record').uncheck()

      // 刷新网页（外壳重开，核心还在）：勾记录再走到对话框，路径还在文件框里。
      await page.reload()
      await expect(page.locator('.status')).toHaveText('已连接')
      await vis(page, '.opt-record').click()
      await vis(page, '.record-kind-log').click()
      await expect(vis(page, '.file-dialog-name')).toHaveValue(target, { timeout: 10_000 })
      await vis(page, '.file-dialog-cancel').click()

      // 数据源用同一份路径：对话框里也是它。（图标在数据发送卡头上，票
      // config-popup/05。）
      await page.locator('.icon-send-file').click()
      await expect(vis(page, '.file-dialog-name')).toHaveValue(target)
      await vis(page, '.file-dialog-cancel').click()
      await expect(page.locator('.icon-send-file')).toHaveAttribute('aria-pressed', 'false')
      await expect(page.locator('.file-chip')).toHaveCount(0)
    })
  })
})

test.describe('刷新后的勾选框如实', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('刷新后勾选框如实：核心在记录 → 勾着且路径可见；取消流程照旧；再勾不撞「已在记录中」', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    await withFiles({}, async (dir) => {
      // 先把记录开起来（对话框流程照票 22）。
      const target = join(dir, 'kept-recording.log')
      await vis(page, '.opt-record').click()
      await vis(page, '.record-kind-log').click()
      await vis(page, '.file-dialog-name').fill(target)
      await vis(page, '.file-dialog-ok').click()
      await expect(vis(page, '.opt-record')).toBeChecked()
      await expect(page.locator('.notice')).toContainText('记录中')

      // 刷新网页（外壳重开，核心还在记录）：勾选框如实勾着，状态栏没有
      // 「已在记录中」的报错——人重新核对时勾选框不再说谎。
      await page.reload()
      await expect(page.locator('.status')).toHaveText('已连接')
      await expect(vis(page, '.opt-record')).toBeChecked({ timeout: 10_000 })
      await expect(page.locator('.notice')).toHaveCount(0)

      // 取消流程照旧：取消勾选，核心停记录。
      await vis(page, '.opt-record').uncheck()
      await expect(vis(page, '.opt-record')).not.toBeChecked()
      await expect(page.locator('.notice')).toContainText('记录已停止')

      // 再勾选：路径还在（核心 selected_path），对话框如实带着它；保存即开，
      // 不撞「已在记录中」。
      await vis(page, '.opt-record').click()
      await vis(page, '.record-kind-log').click()
      await expect(vis(page, '.file-dialog-name')).toHaveValue(target)
      await vis(page, '.file-dialog-ok').click()
      await expect(vis(page, '.opt-record')).toBeChecked()
      await expect(page.locator('.notice')).toContainText(`记录中：${target}`)
      await expect(page.locator('.notice')).not.toContainText('已在记录中，先停止记录')
    })
  })

  test('刷新后勾选框如实：挂着数据源 → 勾着，发送照旧取文件字节', async ({ shell }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    await withFiles({ 'payload.bin': Buffer.from([0xde, 0xad]) }, async (dir) => {
      await vis(page, '.rx-encoding').selectOption('hex')
      // 文件图标开对话框选数据源（票 config-popup/05：图标在数据发送卡头上，
      // 选中后图标亮 + 文件名小片在场）。
      await page.locator('.icon-send-file').click()
      const dialog = vis(page, '.file-dialog')
      await dialog.locator('.file-dialog-name').fill(join(dir, 'payload.bin'))
      await dialog.locator('.file-dialog-ok').click()
      await expect(page.locator('.icon-send-file')).toHaveClass(/lit/)
      await expect(page.locator('.file-chip-name')).toHaveText('payload.bin')

      // 刷新网页：核心的数据源还挂着，图标与小片首帧如实（票 config-popup/05
      // 的惰性初始化；面板默认关不碍事——卡头控件在页面体上）。
      await page.reload()
      await expect(page.locator('.status')).toHaveText('已连接')
      await expect(page.locator('.icon-send-file')).toHaveClass(/lit/, { timeout: 10_000 })
      await expect(page.locator('.file-chip-name')).toHaveText('payload.bin')

      // 发送照旧取文件的原始字节（核心的数据源没因刷新丢）。
      await vis(page, '.send-button').click()
      await expect
        .poll(() => vis(page, '.receive-text').inputValue(), { timeout: 10_000 })
        .toContain('DE AD')
    })
  })
})

test.describe('终端页记录刷新', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('刷新后终端页记录勾选框如实：核心在记录 → 勾着', async ({ shell }) => {
    await withFiles({}, async (dir) => {
      const { page } = shell
      await waitOpen(shell)
      // 「记录」勾选框在页面体上（意图行右端），开着的面板会盖住它——先收起
      // （config-popup/01 的外点语义；不收就点不进去）。
      await page.keyboard.press('Escape')
      await expect(page.locator('.config-panel')).toHaveCount(0)
      const target = join(dir, 'term-kept.log')
      await page.locator('.term-record input').click()
      const dialog = page.locator('.term-page .file-dialog')
      await expect(dialog).toBeVisible()
      await dialog.locator('.file-dialog-name').fill(target)
      await dialog.locator('.file-dialog-ok').click()
      await expect(page.locator('.term-record input')).toBeChecked()

      // 刷新网页：核心还在记录，终端页的勾选框如实勾着（票 26）。勾选框在
      // 页面体上，waitOpen 开着的面板会盖住它——先收起再点。
      await page.reload()
      await waitOpen(shell)
      await shell.page.keyboard.press('Escape')
      await expect(page.locator('.term-record input')).toBeChecked({ timeout: 10_000 })
    })
  })
})

test.describe('发送文件数据源', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('发送文件数据源流程：图标点开对话框选文件（选中后图标亮 + 小片在场）→ 发送文件的原始字节；空文件提示；小片「×」取消数据源', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    await withFiles(
      { 'payload.bin': Buffer.from([0x00, 0x11, 0xff]), 'empty.bin': '' },
      async (dir) => {
        // HEX 显示开着，文件的原始字节（含 00 和 FF）在接收区看得见。文件
        // 图标开对话框（票 config-popup/05），选中后图标亮 + 小片在场。
        await vis(page, '.rx-encoding').selectOption('hex')
        await page.locator('.icon-send-file').click()
        const dialog = vis(page, '.file-dialog')
        await expect(dialog).toBeVisible()
        await dialog.locator('.file-dialog-name').fill(join(dir, 'payload.bin'))
        await dialog.locator('.file-dialog-ok').click()
        await expect(dialog).not.toBeVisible()
        await expect(page.locator('.icon-send-file')).toHaveClass(/lit/)
        await expect(page.locator('.file-chip-name')).toHaveText('payload.bin')

        // 发送的是文件的原始字节（数据源开着时发送框内容不参与）。
        await vis(page, '.send-button').click()
        await expect
          .poll(() => vis(page, '.receive-text').inputValue(), { timeout: 10_000 })
          .toContain('00 11 FF')

        // 空文件：小片「×」清掉再选空文件，发送得到提示而不是崩溃。
        await page.locator('.file-chip-clear').click()
        await expect(page.locator('.file-chip')).toHaveCount(0)
        await page.locator('.icon-send-file').click()
        await vis(page, '.file-dialog-name').fill(join(dir, 'empty.bin'))
        await vis(page, '.file-dialog-ok').click()
        await vis(page, '.send-button').click()
        await expect(page.locator('.notice')).toContainText('文件内容为空')

        // 「×」清除：取消数据源（连路径一起清的旧语义）——小片消失、图标熄灭。
        // （对话框里的「取消」只关框不清已选的数据源，"从无到有取消"的那半
        //   已在上面两个场景各自钉过。）
        await page.locator('.file-chip-clear').click()
        await expect(page.locator('.file-chip')).toHaveCount(0)
        await expect(page.locator('.icon-send-file')).toHaveAttribute('aria-pressed', 'false')
      },
    )
  })
})
