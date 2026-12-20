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
import { connectSerial, pickAsciiEncoding, test, waitPageState, type Shell } from './harness'

/** 终端画面的文本（xterm 各行的并排，照 terminal.spec.ts 的取法）。 */
const rowsText = async (shell: Shell): Promise<string> =>
  (await shell.page.locator('.xterm-rows').textContent()) ?? ''

/** 等页面连接到「已打开」（连接状态看接口清单——连接段住页签「⋯」弹层，
 *  plus-direct-create/01 起草稿面板退役，夹具与界面路径解耦）。 */
async function waitOpen(shell: Shell): Promise<void> {
  await expect(shell.page.locator('.status')).toHaveText('已连接')
  await waitPageState(shell.page, 'gui:0', 'open')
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
 *  （「记录」勾选框与对话框仍在页面里；「文件数据源」等收发设置在卡头上
 *  ——config-popup/05。） */
function vis(page: Page, selector: string) {
  return page.locator(`.page-slot:not([hidden]) ${selector}`)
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
    // 默认编码 HEX（f0c0ae0）：本场景按可读文本发/看，切回 ASCII。
    await pickAsciiEncoding(page)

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

  test('记录类型收进「保存」面板的实时保存行：记录类型下拉（数据文件/日志文件两个选项），路径经文件夹钮挑位置（对话框建议名收发日志_时间.txt），开始保存即开记录', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    // 默认编码 HEX（f0c0ae0）：本场景按可读文本发/看，切回 ASCII。
    await pickAsciiEncoding(page)

    await withFiles({}, async (dir) => {
      // 图标点开面板：实时保存行里有记录类型下拉，两个选项（旧版类型弹窗的
      // 两个语义收进一行）。
      await vis(page, '.term-download').click()
      const pop = vis(page, '.record-pop')
      await expect(pop).toBeVisible()
      const kinds = await pop.locator('.record-kind option').allTextContents()
      expect(kinds).toEqual(['数据文件', '日志文件'])

      // 选「日志文件」：文件夹钮进文件对话框挑位置（界面建议名收发日志_年月日
      // _时分秒.txt——不再是指定的 recv.log）。
      await pop.locator('.record-kind').selectOption('log')
      await pop.locator('.record-live-browse').click()
      const dialog = vis(page, '.file-dialog')
      await expect(dialog).toBeVisible()
      await expect(dialog.locator('.file-dialog-name')).toHaveValue(/收发日志_\d{8}_\d{6}\.txt/)

      // 挑好位置回面板，开始保存：图标亮，核心按这个路径建了文件（追加打开
      // 就建；没有调试机，内容先空着）。
      const target = join(dir, 'record-a.log')
      await dialog.locator('.file-dialog-name').fill(target)
      await dialog.locator('.file-dialog-ok').click()
      await expect(dialog).not.toBeVisible()
      await pop.locator('.record-live-start').click()
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)
      await expect(page.locator('.notice')).toContainText('记录中')
      await expect.poll(() => existsSync(target)).toBe(true)
    })
  })
})

test.describe('收发页记录流程', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('收发页记录流程：填路径开始保存核心实时落盘（面板收层不开始、空路径被拒的 wiring 随票 arch-deepening-2/01 迁 vitest）', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    // 默认编码 HEX（f0c0ae0）：落盘内容按可读文本验，切回 ASCII。
    await pickAsciiEncoding(page)

    await withFiles({}, async (dir) => {
      // 面板收层不开始、空路径被拒并提示：hook wiring 断言随票
      // arch-deepening-2/01 迁 vitest（useSavePanel.test）。

      // 选到底：图标开面板，路径填进输入框，开始保存，发一段，核心实时落盘。
      const target = join(dir, 'record-b.log')
      await vis(page, '.term-download').click()
      await vis(page, '.record-pop .record-live-path').fill(target)
      await vis(page, '.record-pop .record-live-start').click()
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)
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

test.describe('终端页保存（2026-12-19 用户口径：下载图标 + 面板，记录勾选框退役）', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('实时保存流程：图标点开面板 → 填路径（可选拆分档）→ 开始保存 → 落盘是洗掉控制序列的可读文本', async ({
    shell,
  }) => {
    await withFiles({}, async (dir) => {
      const { page } = shell
      // 等连接开起来、调试机在说话（报时行每两秒一条）。
      await waitOpen(shell)
      await expect.poll(async () => rowsText(shell), { timeout: 20_000 }).toContain('报时')

      // 图标点开面板：两段都在（保存当前数据 / 实时保存），拆分档三档。
      await page.locator('.term-download').click()
      const pop = page.locator('.term-page .record-pop')
      await expect(pop).toBeVisible()
      await expect(pop.locator('.record-now')).toContainText('保存当前数据')
      await expect(pop.locator('.record-live')).toContainText('实时保存')
      const split = pop.locator('.record-split')
      await expect(split.locator('option')).toHaveText(['不拆分', '10MB', '50MB'])

      // 填路径（对话框的缝也钉一条：浏览钮开的是文件对话框）、选 10MB 档
      // （写不满不会拆，钉的是这一档真送进了核心）、开始保存。
      const target = join(dir, 'term-record.log')
      await pop.locator('.record-live-path').fill(target)
      await split.selectOption('Mb10')
      await pop.locator('.record-live-browse').click()
      const dialog = page.locator('.term-page .file-dialog')
      await expect(dialog).toBeVisible()
      await dialog.locator('.file-dialog-cancel').click()
      await expect(dialog).not.toBeVisible()
      await pop.locator('.record-live-start').click()
      await expect(page.locator('.notice')).toContainText('记录中')
      // 记录中：图标亮（icon-btn-lit）、路径与拆分档锁住、按钮翻「停止保存」。
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)
      await expect(pop.locator('.record-live-path')).toBeDisabled()
      await expect(split).toBeDisabled()
      await expect(pop.locator('.record-live-stop')).toBeVisible()
      await expect(pop.locator('.record-live-start')).toHaveCount(0)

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

      // 停止保存：图标熄掉、按钮翻回「开始保存」。
      await pop.locator('.record-live-stop').click()
      await expect(page.locator('.notice')).toContainText('已停止记录')
      await expect(page.locator('.term-download')).not.toHaveClass(/icon-btn-lit/)
      await expect(pop.locator('.record-live-start')).toBeVisible()
    })
  })

  test('保存当前数据：文件名自动生成（终端日志_年月日_时分秒.txt），对话框挑位置后一次落盘', async ({
    shell,
  }) => {
    await withFiles({}, async (dir) => {
      const { page } = shell
      await waitOpen(shell)
      await expect.poll(async () => rowsText(shell), { timeout: 20_000 }).toContain('报时')

      // 点「保存…」：对话框的文件名框已自动填好终端日志_年月日_时分秒.txt
      // （只验形状，时刻是谁的都不该写死）。
      await page.locator('.term-download').click()
      const pop = page.locator('.term-page .record-pop')
      await expect(pop).toBeVisible()
      await pop.locator('.record-save-now').click()
      const dialog = page.locator('.term-page .file-dialog')
      await expect(dialog).toBeVisible()
      const suggested = await dialog.locator('.file-dialog-name').inputValue()
      expect(suggested).toMatch(/^终端日志_\d{8}_\d{6}\.txt$/)

      // 手敲完整路径（文件名框吃绝对路径，旧版 QFileDialog 的常用路径之一）
      // 再保存：现有内容一次落盘，面板顺带收掉（对话框的「保存」点了）。
      const target = join(dir, 'snapshot.txt')
      await dialog.locator('.file-dialog-name').fill(target)
      await dialog.locator('.file-dialog-ok').click()
      await expect(dialog).not.toBeVisible()
      await expect(page.locator('.notice')).toContainText('已保存')

      // 落盘 = 终端现有内容（报时的文字在，ANSI 转义序列不在）。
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
    // 默认编码 HEX（f0c0ae0）：本场景按可读文本发/看，切回 ASCII。
    await pickAsciiEncoding(page)
    // 显示日志模式关掉（数据日志卡头的图标，票 config-popup/03）：记录照旧带
    // 前缀，不跟显示模式走。
    await page.locator('.icon-log-mode').click()
    await expect(page.locator('.icon-log-mode')).not.toHaveClass(/icon-btn-lit/)

    await withFiles({}, async (dir) => {
      // 数据文件：只存原始数据（TX 原文一行、RX 回显一行，没有时间戳前缀）。
      const dataFile = join(dir, 'record-data.bin')
      await vis(page, '.term-download').click()
      await vis(page, '.record-pop .record-kind').selectOption('data')
      await vis(page, '.record-pop .record-live-path').fill(dataFile)
      await vis(page, '.record-pop .record-live-start').click()
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)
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
      // 发送那几下把面板点外收掉了（点外收是弹层的既有语义），重开面板再
      // 停止保存（老「取消勾选」），换档换路径开下一段。
      await vis(page, '.term-download').click()
      await vis(page, '.record-pop .record-live-stop').click()
      await expect(page.locator('.term-download')).not.toHaveClass(/icon-btn-lit/)
      const logFile = join(dir, 'record-log.log')
      await vis(page, '.record-pop .record-kind').selectOption('log')
      await vis(page, '.record-pop .record-live-path').fill(logFile)
      await vis(page, '.record-pop .record-live-start').click()
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)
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
    // 默认编码 HEX（f0c0ae0）：本场景按可读文本发/看，切回 ASCII。
    await pickAsciiEncoding(page)

    await withFiles({}, async (dir) => {
      const target = join(dir, 'pause-record.log')
      await vis(page, '.term-download').click()
      await vis(page, '.record-pop .record-live-path').fill(target)
      await vis(page, '.record-pop .record-live-start').click()
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)

      // 暂停前：RX 帧照常落盘。
      await vis(page, '.send-text').fill('one')
      await vis(page, '.send-button').click()
      await expect
        .poll(() => readFileSync(target, 'utf8'), { timeout: 10_000 })
        .toContain('[RX][GBK]one')

      // 暂停：收发的帧都不落盘（评审 B：TX 半边也停——spec story 34「显示、
      // 计数和记录都停住」对两个方向都算数；回显 RX 照旧不落）。暂停是数据
      // 日志卡头的两态图标（票 config-popup/03），页面体上直接点。
      await page.locator('.icon-paused').click()
      await expect(page.locator('.icon-paused')).toHaveClass(/icon-btn-lit/)
      await vis(page, '.send-text').fill('two')
      await vis(page, '.send-button').click()
      await page.waitForTimeout(700)
      const during = readFileSync(target, 'utf8')
      expect(during).not.toContain('[TX][GBK]two')
      expect(during).not.toContain('[RX][GBK]two')

      // 恢复：新的 RX 帧接着落盘，暂停期间那句不会补上来。
      await page.locator('.icon-paused').click()
      await expect(page.locator('.icon-paused')).not.toHaveClass(/icon-btn-lit/)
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
    // 默认编码 HEX（f0c0ae0）：本场景按可读文本发/看，切回 ASCII。
    await pickAsciiEncoding(page)

    await withFiles({}, async (dir) => {
      // 先用记录流程把路径选进去：填路径、开始保存、停止保存（路径存核心，
      // 记录开过一轮再停，跟老「选到一半就够」等价）。
      const target = join(dir, 'kept-path.log')
      await vis(page, '.term-download').click()
      await vis(page, '.record-pop .record-live-path').fill(target)
      await vis(page, '.record-pop .record-live-start').click()
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)
      await vis(page, '.record-pop .record-live-stop').click()
      await expect(page.locator('.term-download')).not.toHaveClass(/icon-btn-lit/)

      // 刷新网页（外壳重开，核心还在）：再开面板，路径框里还是它（打开面板
      // 那一拍核心 selected_path 种进路径框）。
      await page.reload()
      await expect(page.locator('.status')).toHaveText('已连接')
      await vis(page, '.term-download').click()
      await expect(vis(page, '.record-pop .record-live-path')).toHaveValue(target, { timeout: 10_000 })
      await page.keyboard.press('Escape')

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

  test('刷新后图标如实：核心在记录 → 图标亮着且路径可见；停止照旧；再开始不撞「已在记录中」', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 调试机')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)
    // 默认编码 HEX（f0c0ae0）：本场景按可读文本发/看，切回 ASCII。
    await pickAsciiEncoding(page)

    await withFiles({}, async (dir) => {
      // 先把记录开起来（面板流程：填路径、开始保存）。
      const target = join(dir, 'kept-recording.log')
      await vis(page, '.term-download').click()
      await vis(page, '.record-pop .record-live-path').fill(target)
      await vis(page, '.record-pop .record-live-start').click()
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)
      await expect(page.locator('.notice')).toContainText('记录中')

      // 刷新网页（外壳重开，核心还在记录）：图标如实亮着，状态栏没有
      // 「已在记录中」的报错——人重新核对时图标不再说谎。
      await page.reload()
      await expect(page.locator('.status')).toHaveText('已连接')
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/, { timeout: 10_000 })
      await expect(page.locator('.notice')).toHaveCount(0)

      // 停止照旧：面板里翻停止保存，核心停记录。
      await vis(page, '.term-download').click()
      await vis(page, '.record-pop .record-live-stop').click()
      await expect(page.locator('.term-download')).not.toHaveClass(/icon-btn-lit/)
      await expect(page.locator('.notice')).toContainText('已停止记录')

      // 再开始：路径还在（面板打开时核心 selected_path 种进路径框）；保存即开，
      // 不撞「已在记录中」。
      await expect(vis(page, '.record-pop .record-live-path')).toHaveValue(target)
      await vis(page, '.record-pop .record-live-start').click()
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)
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
    // 默认编码 HEX（f0c0ae0）：本场景按可读文本发/看，切回 ASCII。
    await pickAsciiEncoding(page)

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

test.describe('终端页实时保存刷新', () => {
  test.use({ startup: { kind: 'ssh' } })

  test('刷新后终端页保存入口如实：核心在记录 → 图标亮着', async ({ shell }) => {
    await withFiles({}, async (dir) => {
      const { page } = shell
      await waitOpen(shell)
      const target = join(dir, 'term-kept.log')
      await page.locator('.term-download').click()
      const pop = page.locator('.term-page .record-pop')
      await expect(pop).toBeVisible()
      await pop.locator('.record-live-path').fill(target)
      await pop.locator('.record-live-start').click()
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/)

      // 刷新网页：核心还在记录，终端页的图标如实亮着（票 26）；面板重开时
      // 按钮翻在「停止保存」那档。
      await page.reload()
      await waitOpen(shell)
      await expect(page.locator('.term-download')).toHaveClass(/icon-btn-lit/, {
        timeout: 10_000,
      })
      await page.locator('.term-download').click()
      await expect(page.locator('.term-page .record-pop .record-live-stop')).toBeVisible()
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
    // 默认编码 HEX（f0c0ae0）：本场景按可读文本发/看，切回 ASCII。
    await pickAsciiEncoding(page)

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
