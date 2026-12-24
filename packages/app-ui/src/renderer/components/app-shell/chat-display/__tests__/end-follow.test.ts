import { describe, expect, it } from 'bun:test'
import { EndFollow } from '../end-follow'

/** A chat of 600 px room; `height` grows as text and cards arrive. */
function chat(height: number, scrollTop = height - 600) {
  const at = { scrollTop, scrollHeight: height, clientHeight: 600 }
  const end = new EndFollow()
  const to = (top: number) => { at.scrollTop = top; end.scrolled(at) }
  return { at, end, to }
}

describe('EndFollow', () => {
  it('stays with the end when a card arrives during the chat\'s own smooth scroll to it (#1113)', () => {
    const { at, end, to } = chat(1000)
    at.scrollHeight = 1200 // the answer
    end.startMove(at)
    to(450)
    to(540)
    at.scrollHeight = 1360 // the sign-in card, while the scroll still runs to the old end
    to(590)
    to(600)
    expect(end.follows).toBe(true)
    // The next motion takes it to the card
    end.startMove(at)
    to(700)
    to(760)
    expect(end.follows).toBe(true)
  })

  it('leaves the end when the person scrolls up, also against the chat\'s own motion, and follows again back there', () => {
    const { at, end, to } = chat(1000)
    to(300)
    expect(end.follows).toBe(false)
    to(350)
    expect(end.follows).toBe(false)
    to(395)
    expect(end.follows).toBe(true)

    at.scrollHeight = 1500
    end.startMove(at)
    to(500)
    to(420)
    expect(end.follows).toBe(false)
    to(600) // on their way down, not yet at the end
    expect(end.follows).toBe(false)
  })

  it('a jump into the middle of an opened chat, such as to a search result, is no motion to the end', () => {
    const { end, to } = chat(5000, 0)
    to(2000)
    expect(end.follows).toBe(false)
  })
})
