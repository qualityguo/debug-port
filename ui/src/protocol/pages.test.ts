import { describe, expect, it } from 'vitest'
import type { PageInfo } from '../generated/PageInfo'
import { choosePage, pageNumberOf } from './pages'

function page(id: string, connType: string): PageInfo {
  return {
    id,
    title: '',
    plugin: 'terminal',
    connected: true,
    conn_type: connType,
    target: '',
    charset: 'utf-8',
    supported: ['send', 'recv'],
    state: 'open',
    clients: [],
    rx_count: 0,
    tx_count: 0,
  }
}

describe('pageNumberOf', () => {
  it('reads the frame page number out of a page id: gui:0 is page 1', () => {
    expect(pageNumberOf('gui:0')).toBe(1)
    expect(pageNumberOf('gui:12')).toBe(13)
  })

  it('gives null for anything that is not a page id', () => {
    expect(pageNumberOf('tcp:1')).toBeNull()
    expect(pageNumberOf('gui:x')).toBeNull()
    expect(pageNumberOf('')).toBeNull()
  })
})

describe('choosePage', () => {
  it('prefers the first SSH page: M0 shows the SSH connection', () => {
    const ssh = page('gui:1', 'ssh')
    const other = page('gui:2', 'ssh')

    expect(choosePage([page('gui:0', 'serial'), ssh, other])).toBe(ssh)
  })

  it('falls back to the first page when there is no SSH page', () => {
    const serial = page('gui:0', 'serial')

    expect(choosePage([serial])).toBe(serial)
  })

  it('gives nothing when there are no pages', () => {
    expect(choosePage([])).toBeUndefined()
  })
})
