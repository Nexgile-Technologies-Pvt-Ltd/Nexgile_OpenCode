import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import { EVENTS_SETTLE_MS, LOOK_EVERY_MS, LOOKS_IN_A_ROW, LooksInARow, lookSoon } from '../looks-in-a-row'

let now = 0
beforeEach(() => {
  now = 0
  jest.useFakeTimers()
})
afterEach(() => {
  jest.useRealTimers()
})

/** Time passes; `each` happens every `every` milliseconds of it. */
function pass(ms: number, every = 10, each: () => void = () => {}) {
  for (let t = 0; t < ms; t += 10) {
    if (t % every === 0) each()
    now += 10
    jest.advanceTimersByTime(10)
  }
}

function page() {
  const at: number[] = []
  const looks = lookSoon(() => at.push(now), () => now)
  return { at, ...looks }
}

describe('looks in a row', () => {
  test('one change, or many in the same moment, is one look a quarter of a second later', () => {
    const p = page()
    for (let i = 0; i < 40; i++) p.soon()
    pass(5_000)
    expect(p.at).toEqual([EVENTS_SETTLE_MS])
  })

  test('an agent that changes something five times a second for a minute: ten looks at once, then one every three seconds, and the last change is seen', () => {
    const p = page()
    pass(60_000, 200, p.soon)
    const quick = p.at.filter((at) => at <= 5_000)
    expect(quick.length).toBeGreaterThanOrEqual(LOOKS_IN_A_ROW)
    expect(quick.length).toBeLessThanOrEqual(LOOKS_IN_A_ROW + 2)
    const later = p.at.filter((at) => at > 6_000)
    for (const [i, at] of later.entries()) if (i > 0) expect(at - later[i - 1]!).toBeGreaterThanOrEqual(LOOK_EVERY_MS - 20)
    // it was 171 looks
    expect(p.at.length).toBeLessThanOrEqual(LOOKS_IN_A_ROW + 60_000 / LOOK_EVERY_MS + 1)
    const seen = p.at.length
    pass(LOOK_EVERY_MS + 20)
    expect(p.at.length - seen).toBeLessThanOrEqual(1)
    expect(p.at.at(-1)!).toBeGreaterThanOrEqual(59_800)
    // and then it is quiet
    const last = p.at.length
    pass(20_000)
    expect(p.at).toHaveLength(last)
  })

  test('a team that changes something every three seconds is never held up', () => {
    const p = page()
    const told: number[] = []
    pass(300_000, LOOK_EVERY_MS, () => {
      told.push(now)
      p.soon()
    })
    expect(p.at).toHaveLength(100)
    for (const [i, at] of p.at.entries()) expect(at - told[i]!).toBeLessThanOrEqual(EVENTS_SETTLE_MS + 10)
  })

  test('a pause gives the quick looks back, one for each three seconds and ten at most', () => {
    const row = new LooksInARow(() => now)
    for (let i = 0; i < LOOKS_IN_A_ROW; i++) {
      expect(row.wait()).toBe(0)
      row.look()
    }
    expect(row.wait()).toBe(LOOK_EVERY_MS)
    now += 1_000
    expect(row.wait()).toBe(2_000)
    now += 2 * LOOK_EVERY_MS
    row.look()
    row.look()
    expect(row.wait()).toBeGreaterThan(0)
    now += 60 * 60_000
    for (let i = 0; i < LOOKS_IN_A_ROW; i++) row.look()
    expect(row.wait()).toBe(LOOK_EVERY_MS)
  })

  test('a page that is closed looks no more, also when a look was waiting', () => {
    const p = page()
    p.soon()
    p.stop()
    pass(1_000)
    expect(p.at).toEqual([])
  })
})
