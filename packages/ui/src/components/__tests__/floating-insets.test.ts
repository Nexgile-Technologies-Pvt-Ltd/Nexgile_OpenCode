import { describe, expect, it } from 'bun:test'
import { insetsAvoiding } from '../floating-insets'

// The window from the bug report: 1536×816, chat on the left, the browser's page beside it
const viewport = { width: 1536, height: 816 }
const chat = { x: 377, y: 56, width: 492, height: 760 }

describe('insetsAvoiding', () => {
  it("keeps the chat's layers left of a browser page beside it", () => {
    const page = { x: 869, y: 130, width: 667, height: 662 }
    // 1536 - 869 + 8: the context ring's tooltip (705..947 before) now ends 8px before the page
    expect(insetsAvoiding(page, chat, viewport)).toEqual({ right: 675 })
  })

  it('keeps them below a browser page above the chat (narrow window)', () => {
    const page = { x: 377, y: 96, width: 492, height: 300 }
    const below = { x: 377, y: 400, width: 492, height: 416 }
    expect(insetsAvoiding(page, below, viewport)).toEqual({ top: 404 })
  })

  it('keeps them right of a page on the left, and above a page below', () => {
    expect(insetsAvoiding({ x: 0, y: 56, width: 300, height: 760 }, { x: 300, y: 56, width: 600, height: 760 }, viewport)).toEqual({ left: 308 })
    expect(insetsAvoiding({ x: 377, y: 600, width: 492, height: 216 }, { x: 377, y: 56, width: 492, height: 544 }, viewport)).toEqual({ bottom: 224 })
  })

  it('adds nothing while the page is closed or stepped aside, or overlaps the chat', () => {
    expect(insetsAvoiding(null, chat, viewport)).toBeNull()
    expect(insetsAvoiding({ x: 869, y: 130, width: 0, height: 0 }, chat, viewport)).toBeNull()
    expect(insetsAvoiding({ x: 500, y: 130, width: 600, height: 600 }, chat, viewport)).toBeNull()
  })
})
