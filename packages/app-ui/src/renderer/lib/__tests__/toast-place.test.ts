import { describe, expect, test } from 'bun:test'
import { toastBesideButtons, toastBottomOver, toastBottomOverDialog } from '../toast-place'

const box = (left: number, top: number, width: number, height: number) => ({ left, right: left + width, top, bottom: top + height, height })
const toast = { left: 304, width: 356 }

describe('where a notice stands in the content card\'s corner', () => {
  test('above the message box that is there, so that "+" and Send stay free', () => {
    // A window of 900 px, the chat right of the sidebar: the box from 772 to 826, its row of choices under it
    expect(toastBottomOver([box(318, 772, 410, 54)], toast, 900)).toBe(136)
    // Two chats side by side: only the one under the notice counts
    expect(toastBottomOver([box(318, 772, 300, 54), box(1000, 500, 300, 330)], toast, 900)).toBe(136)
  })

  test('in the corner itself when no box is under it', () => {
    expect(toastBottomOver([], toast, 900)).toBe(16)
    // A list is the first pane and the chat is right of it
    expect(toastBottomOver([box(700, 772, 600, 54)], toast, 900)).toBe(16)
    // The terminal is open under the chat: there is room below the box
    expect(toastBottomOver([box(318, 500, 410, 54)], toast, 900)).toBe(16)
    // A chat behind another page has no size
    expect(toastBottomOver([box(0, 0, 0, 0)], toast, 900)).toBe(16)
  })
})

describe('where a notice stands with the buttons of a card right above the message box', () => {
  // A window of 720 px, the box from 592 to 645 and up to 1243 px; the notices stand at 304 and end 8 px above it
  const corner = { left: 304, width: 356, bottom: 136 }
  const button = (left: number, top: number, width = 60) => ({ left, right: left + width, top, bottom: top + 28 })
  const start = button(343, 532)

  test('at the right end of the box, so that Start can be pressed', () => {
    expect(toastBesideButtons(corner, { right: 1243 }, [start, button(410, 532)], 720)).toEqual({ ...corner, left: 887 })
  })

  test('in the corner while nothing is there, also when it stood elsewhere before', () => {
    expect(toastBesideButtons(corner, { right: 1243 }, [], 720, { ...corner, left: 887 })).toEqual(corner)
    expect(toastBesideButtons(corner, { right: 1243 }, [button(343, 420), button(700, 532)], 720)).toEqual(corner)
  })

  test('above the button where the chat is narrow, or where both ends have one', () => {
    const above = { ...corner, bottom: 196 }
    expect(toastBesideButtons(corner, { right: 690 }, [start, button(630, 532)], 720)).toEqual(above)
    expect(toastBesideButtons(corner, { right: 1243 }, [start, button(1100, 532)], 720)).toEqual(above)
    // it stays there when the button at the right goes: a notice that somebody reads does not jump
    expect(toastBesideButtons(corner, { right: 1243 }, [start], 720, above)).toEqual(above)
  })

  test('where the fewest are, when no place is free', () => {
    const row = [300, 250, 200].flatMap(top => [button(343, top + 232), button(410, top + 232)])
    expect(toastBesideButtons(corner, { right: 1243 }, [...row, button(1100, 532)], 720)).toEqual({ ...corner, left: 887 })
  })
})

describe('where a notice stands with a dialog open', () => {
  test('above the row of buttons of a dialog that leaves no room under it', () => {
    // The dialog ends at 832 of 900 px, its buttons begin at 782: "Copy prompt to clipboard" was under the notice
    expect(toastBottomOverDialog({ bottom: 832 }, { top: 782, height: 34 }, 900)).toBe(126)
    // No buttons: just inside its lower edge
    expect(toastBottomOverDialog({ bottom: 832 }, null, 900)).toBe(80)
    expect(toastBottomOverDialog({ bottom: 832 }, { top: 0, height: 0 }, 900)).toBe(80)
  })

  test('under a dialog that leaves room', () => {
    expect(toastBottomOverDialog({ bottom: 600 }, { top: 550, height: 34 }, 900)).toBe(16)
  })
})
