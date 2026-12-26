import { describe, expect, it } from 'bun:test'
import { placeAtCaret } from '../InlineMenuSurface'

const view = { width: 1400, height: 900 }
const menu = { width: 200, height: 320 }
const line = (top: number, left = 360) => ({ top, bottom: top + 24, left })

describe('the menu at the caret', () => {
  it('goes under the line', () => {
    expect(placeAtCaret(line(200), menu, view)).toEqual({ top: 232, left: 360 })
  })

  it('goes over the line at the end of the window, where only its first pixels showed', () => {
    expect(placeAtCaret(line(840), menu, view)).toEqual({ top: 840 - 8 - 320, left: 360 })
  })

  it('stays inside a window with room on neither side, and at its right edge', () => {
    expect(placeAtCaret(line(200), menu, { width: 400, height: 420 })).toEqual({ top: 92, left: 192 })
    expect(placeAtCaret(line(100), menu, { width: 400, height: 250 }).top).toBe(8)
  })
})
