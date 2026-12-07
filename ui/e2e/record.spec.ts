// 票 22 的场景：文件选择对话框（ADR 0005：路径经本地接口选取，文件由核心读写）
// 与两张页面的记录流程、发送文件数据源。场景名贴票面 checklist 原文
// （docs/场景约定.md）。落盘内容的断言用 Playwright 的 Node 侧读临时目录——
// 断言的是「核心落盘的最终事实」，不算穿透浏览器。
//
// 选文件走对话框的文件名框手敲绝对路径（旧版 QFileDialog 的常用路径之一），
// 目录导航的点击路线在场景 1 里单独钉。

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, type Page } from '@playwright/test'
import { test } from './harness'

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

/** 可见页面槽里的控件：多个页面同时挂着时（没选中的隐藏），不误中隐藏那份。 */
function vis(page: Page, selector: string) {
  return page.locator(`.page-slot:not([hidden]) ${selector}`)
}

/** 把设备路径填进串口设备框并点「打开连接」。 */
async function connectSerial(page: Page, device: string) {
  await vis(page, '.conn-device').fill(device)
  await vis(page, '.conn-toggle').click()
  await expect(vis(page, '.conn-state')).toContainText('已打开')
}

test.describe('文件选择对话框', () => {
  test.use({ startup: { kind: 'send-receive' } })

  test('文件选择对话框：列目录（list_dir 从家目录开始）、上级、进入目录的导航、取消', async ({
    shell,
  }) => {
    const { page } = shell
    await expect(page.locator('.status')).toHaveText('已连接')

    // 勾「文件数据源」打开对话框（对话框是两种用途共用的一个组件）。
    await vis(page, '.opt-send-file').click()
    const dialog = vis(page, '.file-dialog')
    await expect(dialog).toBeVisible()

    // 不给路径就从家目录开始（list_dir 的约定）：列出了条目，当前目录是家目录。
    await expect(dialog.locator('.file-dialog-path')).toHaveText(homedir())
    const entries = dialog.locator('.file-dialog-list button')
    await expect(entries.first()).toBeVisible()

    // 上级：到家目录的父目录；再点家目录同名条目进回来。
    await dialog.locator('.file-dialog-up').click()
    await expect(dialog.locator('.file-dialog-path')).toHaveText(join(homedir(), '..'))
    await entries.filter({ hasText: basename(homedir()) }).first().click()
    await expect(dialog.locator('.file-dialog-path')).toHaveText(homedir())

    // 取消：对话框收起，勾选弹回（什么都没选）。
    await dialog.locator('.file-dialog-cancel').click()
    await expect(dialog).not.toBeVisible()
    await expect(vis(page, '.opt-send-file')).not.toBeChecked()
  })
})

test.describe('发送文件数据源', () => {
  test.use({ startup: { kind: 'send-receive-pty' } })

  test('发送文件数据源流程：勾选 → 对话框选文件 → 发送文件的原始字节；空文件提示；取消选择则「文件数据源」自动取消勾选', async ({
    shell,
  }) => {
    const { page, board } = shell
    if (board === undefined) {
      throw new Error('夹具没给出 PTY 板子')
    }
    await expect(page.locator('.status')).toHaveText('已连接')
    await connectSerial(page, board.path)

    await withFiles(
      { 'payload.bin': Buffer.from([0x00, 0x11, 0xff]), 'empty.bin': '' },
      async (dir) => {
        // HEX 显示开着，文件的原始字节（含 00 和 FF）在接收区看得见。
        await vis(page, '.opt-hex').check()
        await vis(page, '.opt-send-file').click()
        const dialog = vis(page, '.file-dialog')
        await expect(dialog).toBeVisible()
        await dialog.locator('.file-dialog-name').fill(join(dir, 'payload.bin'))
        await dialog.locator('.file-dialog-ok').click()
        await expect(dialog).not.toBeVisible()
        await expect(vis(page, '.opt-send-file')).toBeChecked()

        // 发送的是文件的原始字节（数据源开着时发送框内容不参与）。
        await vis(page, '.send-button').click()
        await expect
          .poll(() => vis(page, '.receive-text').inputValue(), { timeout: 10_000 })
          .toContain('00 11 FF')

        // 空文件：重新选一个空文件，发送得到提示而不是崩溃。
        await vis(page, '.opt-send-file').uncheck()
        await vis(page, '.opt-send-file').click()
        await vis(page, '.file-dialog-name').fill(join(dir, 'empty.bin'))
        await vis(page, '.file-dialog-ok').click()
        await vis(page, '.send-button').click()
        await expect(page.locator('.notice')).toContainText('文件内容为空')

        // 对话框里取消：勾选弹回，界面状态和实际一致。
        await vis(page, '.opt-send-file').uncheck()
        await vis(page, '.opt-send-file').click()
        await vis(page, '.file-dialog-cancel').click()
        await expect(vis(page, '.file-dialog')).not.toBeVisible()
        await expect(vis(page, '.opt-send-file')).not.toBeChecked()
      },
    )
  })
})
