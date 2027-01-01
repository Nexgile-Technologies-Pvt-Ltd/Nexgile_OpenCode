import { describe, expect, test } from 'bun:test'
import { watchWriting } from '../too-soon.ts'

function page(): { at(now: number): void; writes(): void; isTooSoon(cameAt: number): boolean } {
  let clock = 0
  let heard: () => void = () => {}
  const place = { addEventListener: (type: string, listener: () => void) => type === 'input' && (heard = listener) }
  const isTooSoon = watchWriting(place as never, () => clock)
  return { at: (now) => void (clock = now), writes: () => heard(), isTooSoon }
}

describe('a press so soon after something came', () => {
  test('does nothing: it was meant for what was there before', () => {
    const { at, isTooSoon } = page()
    at(1_300)
    expect(isTooSoon(1_000)).toBe(true)
    at(1_700)
    expect(isTooSoon(1_000)).toBe(false)
  })

  test('counts when the person has written or chosen something there', () => {
    const { at, writes, isTooSoon } = page()
    at(1_200)
    writes()
    at(1_300)
    expect(isTooSoon(1_000)).toBe(false)
  })

  test('does not count for what they wrote before it came, nor while it has not come yet', () => {
    const { at, writes, isTooSoon } = page()
    at(900)
    writes()
    at(1_300)
    expect(isTooSoon(1_000)).toBe(true)
    expect(isTooSoon(Infinity)).toBe(true)
  })
})
