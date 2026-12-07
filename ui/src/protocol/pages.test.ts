import { describe, expect, it } from 'vitest'
import { pageNumberOf } from './pages'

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

