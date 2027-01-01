import { describe, expect, it } from 'bun:test'
import { inlineMenuBox, inlineMenuMaxHeight, inlineMenuPosition } from '../inline-menu-position'

const rect = (left: number, top: number, right: number) => ({ left, top, right, x: left, y: top }) as DOMRect

describe('where a composer menu opens', () => {
  it('stays inside the composer when the editor is open beside the chat', () => {
    // The chat's input ends at 700 of a window of 1360; the editor pane, drawn above the chat, begins at 745
    const position = inlineMenuPosition({ getBoundingClientRect: () => rect(300, 740, 700), getCaretRect: () => rect(410, 748, 411) })
    expect(inlineMenuBox(position, 384, 1360)).toEqual({ left: 316, width: 384 })
    expect(inlineMenuBox(position, 260, 1360)).toEqual({ left: 400, width: 260 })
  })

  // With the chat list open too, the menu began under the list: "odebase" for "#codebase" (#1112)
  it('stays right of the chat list, with the room of the whole composer and not only of its input', () => {
    const input = { getBoundingClientRect: () => rect(663, 790, 927), getCaretRect: () => rect(810, 794, 811), getComposerRect: () => rect(622, 778, 1020) }
    expect(inlineMenuBox(inlineMenuPosition(input), 360, 1440)).toEqual({ left: 660, width: 360 })
    expect(inlineMenuBox(inlineMenuPosition(input), 384, 1440)).toEqual({ left: 636, width: 384 })
  })

  it('is narrower where the composer is', () => {
    expect(inlineMenuBox({ x: 700, y: 0, left: 622, right: 920 }, 384, 1440)).toEqual({ left: 622, width: 298 })
    expect(inlineMenuBox({ x: 60, y: 0, left: 16, right: 374 }, 384, 390)).toEqual({ left: 16, width: 358 })
  })

  it('opens at the caret where there is room, and never past an edge of the window', () => {
    expect(inlineMenuBox({ x: 410, y: 0, left: 300, right: 1200 }, 384, 1360)).toEqual({ left: 400, width: 384 })
    expect(inlineMenuBox({ x: 900, y: 0 }, 384, 1000)).toEqual({ left: 608, width: 384 })
    expect(inlineMenuBox({ x: 12, y: 0 }, 384, 390)).toEqual({ left: 8, width: 374 })
  })

  it('opens at the line of the text where the caret is not known', () => {
    const input = { getBoundingClientRect: () => rect(340, 700, 900), getCaretRect: () => null }
    expect(inlineMenuPosition(input, 'one\ntwo\n/co')).toEqual({ x: 340, y: 760, left: 340, right: 900 })
    expect(inlineMenuPosition(input)).toEqual({ x: 340, y: 720, left: 340, right: 900 })
  })
  // On a phone the menu was higher than the chat and lay under the header's buttons (EVR-2)
  it('is no higher than the chat, and never without a row', () => {
    const input = { getBoundingClientRect: () => rect(16, 540, 344), getCaretRect: () => rect(30, 548, 31), getPaneTop: () => 161 }
    expect(inlineMenuPosition(input)).toEqual({ x: 30, y: 548, left: 16, right: 344, top: 161 })
    expect(inlineMenuMaxHeight(inlineMenuPosition(input), 0)).toBe(379)
    // The window that an open keyboard leaves begins further down than the chat does
    expect(inlineMenuMaxHeight({ x: 30, y: 548, top: 161 }, 200)).toBe(332)
    // The home page's message box stands in no chat
    expect(inlineMenuMaxHeight({ x: 30, y: 300 }, 0)).toBe(284)
    expect(inlineMenuMaxHeight({ x: 30, y: 200, top: 161 }, 0)).toBe(140)
  })
})
