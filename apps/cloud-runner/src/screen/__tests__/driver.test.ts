import { describe, expect, it } from 'bun:test'
import { nameDialogs, type ScreenWindow } from '../driver.ts'

const window = (id: number, app: string, ownerId?: number): ScreenWindow => ({
  id, app, title: '', bounds: { x: 0, y: 0, width: 1, height: 1 }, frame: { x: 0, y: 0, width: 1, height: 1 }, focused: false, minimized: false, popup: false, ...(ownerId ? { ownerId } : {}),
})
/** One program's windows share the high bits of their ids. */
const programOf = (id: number) => id & ~0xff

describe('a dialog\'s name', () => {
  it('is its program\'s, also for a dialog of a dialog', () => {
    const windows = [window(0x103, 'Question', 0x102), window(0x102, 'TkFDialog', 0x101), window(0x101, 'Till')]
    nameDialogs(windows, programOf)
    expect(windows.map(one => one.app)).toEqual(['Till', 'Till', 'Till'])
  })

  it('stays its own when another program says it belongs to the window, or the window is gone', () => {
    const windows = [window(0x201, 'Mail', 0x101), window(0x101, 'Till'), window(0x102, 'Notes', 0x1ff), window(0x301, 'Loop', 0x301)]
    nameDialogs(windows, programOf)
    expect(windows.map(one => one.app)).toEqual(['Mail', 'Till', 'Notes', 'Loop'])
  })
})
