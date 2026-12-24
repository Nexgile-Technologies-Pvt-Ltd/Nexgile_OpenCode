import { describe, expect, it } from 'bun:test'
import { followsNewest, NewestFollower } from '../follow-newest'

const size = { scrollHeight: 4502, clientHeight: 716 }

describe('the project chat follows its newest entry (#1115)', () => {
  it('stops when the person scrolls up, and goes on when they come back', () => {
    expect(followsNewest(true, size, { ...size, scrollTop: 3000 })).toBe(false)
    expect(followsNewest(false, size, { ...size, scrollTop: 3786 })).toBe(true)
    expect(followsNewest(false, null, { ...size, scrollTop: 3780 })).toBe(true)
  })

  it('goes on when the browser moved the text because the chat got narrower or its entries filled in', () => {
    // The editor opens beside the chat: 87 px short of the end, with nobody scrolling
    expect(followsNewest(true, size, { scrollHeight: 6043, clientHeight: 716, scrollTop: 5240 })).toBe(true)
    // The entries' text arrives after their frames: still at the top
    expect(followsNewest(true, { scrollHeight: 716, clientHeight: 716 }, { ...size, scrollTop: 0 })).toBe(true)
  })

  it('does not take somebody down who reads further up', () => {
    expect(followsNewest(false, size, { scrollHeight: 6043, clientHeight: 716, scrollTop: 5240 })).toBe(false)
  })

  it('shows a message the person sends after scrolling up, and what is answered to it', () => {
    const el = { ...size, scrollTop: 3786 }
    const follower = new NewestFollower(el)
    follower.resized(false)
    const enter = () => { el.scrollHeight += 100; follower.entered() }
    el.scrollTop = 1000
    follower.scrolled()
    enter()
    expect(el.scrollTop).toBe(1000)

    follower.sent()
    expect(el.scrollTop).toBe(el.scrollHeight)
    enter()
    expect(el.scrollTop).toBe(el.scrollHeight)
  })
})
