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
    end.placed(at)
    to(450)
    to(540)
    at.scrollHeight = 1360 // the sign-in card, while the scroll still runs to the old end
    to(590)
    to(600)
    expect(end.follows).toBe(true)
    // The next motion takes it to the card
    end.placed(at)
    to(700)
    to(760)
    expect(end.follows).toBe(true)
  })

  it('stays with the end when the message box shrinks after sending and the app moves the chat up by that much (#1113)', () => {
    const { at, end } = chat(1000)
    at.scrollHeight = 1080 // the message that was sent
    end.placed(at)
    at.scrollTop -= 26
    at.clientHeight += 26
    end.placed(at)
    at.scrollHeight = 1300 // the answer begins before the scroll event comes
    end.scrolled(at)
    expect(end.follows).toBe(true)
  })

  it('stays with the end when a list of steps folds up and the answer grows before the scroll event comes (#1113)', () => {
    const { at, end } = chat(1400)
    end.scrolled(at)
    at.scrollHeight = 1100
    at.scrollTop = 500 // the browser takes the chat back to what is left
    end.placed(at)
    at.scrollHeight = 1480
    end.scrolled(at)
    expect(end.follows).toBe(true)
  })

  it('stays with the end when a row is replaced: the browser took the chat back while the row was gone (#1111)', () => {
    const { at, end } = chat(1400)
    end.scrolled(at)
    at.scrollTop -= 111 // the chat without the row
    at.scrollHeight -= 63 // the row that took its place is there again when the scroll event comes
    end.scrolled(at)
    expect(end.follows).toBe(true)
    end.placed(at)
    at.scrollTop -= 100 // nothing changed its height now: the person
    end.scrolled(at)
    expect(end.follows).toBe(false)
  })

  it('stays with the end when the chat grew above what is on the screen: the browser moved it down (#1111)', () => {
    const { at, end } = chat(1000)
    end.placed(at)
    at.scrollTop += 480
    at.scrollHeight += 570
    end.scrolled(at)
    expect(end.follows).toBe(true)
  })

  it('stays with the end when the chat was shorter for a moment and is higher than before by the scroll event (#1111)', () => {
    const { at, end } = chat(1000)
    end.placed(at)
    at.scrollTop -= 132
    at.scrollHeight += 48
    end.scrolled(at)
    expect(end.follows).toBe(true)
  })

  it('stands where a jump to a search result took it, although older turns were loaded for it', () => {
    const { at, end } = chat(1000)
    end.placed(at)
    at.scrollHeight = 9000
    at.scrollTop = 200
    end.jumped(at)
    end.scrolled(at)
    expect(end.follows).toBe(false)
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
    end.placed(at)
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
