/** When a page has its network again, or its computer wakes up. */
import { describe, expect, test } from 'bun:test'
import { CLOCK_MS, onComesBack, SLEPT_MS } from '../comes-back.ts'

function page() {
  let now = 1_000_000
  let timer: (() => void) | null = null
  const target = new EventTarget()
  const back: number[] = []
  const off = onComesBack(() => back.push(now), {
    window: { addEventListener: (type, l) => target.addEventListener(type, l), removeEventListener: (type, l) => target.removeEventListener(type, l) },
    now: () => now,
    setTimer: (fn, ms) => (expect(ms).toBe(CLOCK_MS), (timer = fn)),
    clearTimer: () => void (timer = null),
  })
  /** The clock is looked at after `ms`. */
  const after = (ms: number) => {
    now += ms
    const fn = timer
    timer = null
    fn?.()
  }
  return { back, off, after, online: () => target.dispatchEvent(new Event('online')), waits: () => timer !== null }
}

describe('onComesBack', () => {
  test('told at once when the browser is online again', () => {
    const { back, online, off } = page()
    online()
    online()
    expect(back).toHaveLength(2)
    off()
    online()
    expect(back).toHaveLength(2)
  })

  test('told once after the computer slept, not by a slow page or a tab in the background', () => {
    const { back, after, off, waits } = page()
    for (const ms of [CLOCK_MS, CLOCK_MS + 5_000, 60_000, CLOCK_MS + SLEPT_MS]) after(ms)
    expect(back).toEqual([])
    after(8 * 3_600_000)
    expect(back).toHaveLength(1)
    after(CLOCK_MS)
    expect(back).toHaveLength(1)
    expect(waits()).toBe(true)
    off()
    expect(waits()).toBe(false)
  })

  test('a clock that is put back says nothing', () => {
    const { back, after } = page()
    after(-3_600_000)
    after(CLOCK_MS)
    expect(back).toEqual([])
  })

  test('without a window nothing is told, and nothing is left running', () => {
    expect(() => onComesBack(() => undefined, { window: null })()).not.toThrow()
  })
})
