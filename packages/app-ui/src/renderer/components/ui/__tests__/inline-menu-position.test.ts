import { describe, expect, it } from 'bun:test'
import { inlineMenuLeft, inlineMenuPosition } from '../inline-menu-position'

const rect = (left: number, top: number, right: number) => ({ left, top, right, x: left, y: top }) as DOMRect

describe('where a composer menu opens', () => {
  it('stays inside the composer when the editor is open beside the chat', () => {
    // The chat's input ends at 700 of a window of 1360; the editor pane, drawn above the chat, begins at 745
    const position = inlineMenuPosition({ getBoundingClientRect: () => rect(340, 740, 700), getCaretRect: () => rect(410, 748, 411) })
    expect(inlineMenuLeft(position, 384, 1360)).toBe(316)
    expect(inlineMenuLeft(position, 260, 1360)).toBe(400)
  })

  it('opens at the caret where there is room, and never past an edge of the window', () => {
    expect(inlineMenuLeft({ x: 410, y: 0, right: 1200 }, 384, 1360)).toBe(400)
    expect(inlineMenuLeft({ x: 350, y: 0, right: 380 }, 384, 390)).toBe(8)
    expect(inlineMenuLeft({ x: 900, y: 0 }, 384, 1000)).toBe(608)
  })

  it('opens at the line of the text where the caret is not known', () => {
    const input = { getBoundingClientRect: () => rect(340, 700, 900), getCaretRect: () => null }
    expect(inlineMenuPosition(input, 'one\ntwo\n/co')).toEqual({ x: 340, y: 760, right: 900 })
    expect(inlineMenuPosition(input)).toEqual({ x: 340, y: 720, right: 900 })
  })
})
