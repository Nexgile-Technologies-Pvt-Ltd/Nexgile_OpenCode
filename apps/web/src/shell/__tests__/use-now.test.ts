/** #1865: what a page says of a time goes on by itself: one timer for all parts, none while nobody sees the page or nobody listens. */
import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Glob } from 'bun'
import { MINUTE_MS, onEachMinute } from '../use-now'

const before = (globalThis as { document?: unknown }).document
let visibilityState = 'visible'
let onVisibility = new Set<() => void>()

beforeEach(() => {
  visibilityState = 'visible'
  onVisibility = new Set()
  ;(globalThis as { document?: unknown }).document = {
    get visibilityState() { return visibilityState },
    addEventListener: (_: string, listener: () => void) => onVisibility.add(listener),
    removeEventListener: (_: string, listener: () => void) => onVisibility.delete(listener),
  }
  jest.useFakeTimers()
})
afterEach(() => {
  jest.useRealTimers()
  ;(globalThis as { document?: unknown }).document = before
})

const see = (state: 'visible' | 'hidden') => {
  visibilityState = state
  for (const listener of [...onVisibility]) listener()
}

describe('each minute', () => {
  test('all that listen are told, and nobody after the last one went', () => {
    let first = 0
    let second = 0
    const offFirst = onEachMinute(() => first++)
    const offSecond = onEachMinute(() => second++)
    jest.advanceTimersByTime(3 * MINUTE_MS)
    expect([first, second]).toEqual([3, 3])
    offFirst()
    jest.advanceTimersByTime(MINUTE_MS)
    expect([first, second]).toEqual([3, 4])
    offSecond()
    expect(onVisibility.size).toBe(0)
    jest.advanceTimersByTime(MINUTE_MS)
    expect([first, second]).toEqual([3, 4])
    // and it begins again
    const off = onEachMinute(() => first++)
    jest.advanceTimersByTime(MINUTE_MS)
    expect(first).toBe(4)
    off()
  })

  test('a page that nobody sees waits, and is right at once when somebody comes back', () => {
    let told = 0
    const off = onEachMinute(() => told++)
    see('hidden')
    jest.advanceTimersByTime(10 * MINUTE_MS)
    expect(told).toBe(0)
    see('visible')
    expect(told).toBe(1)
    off()
  })
})

/** Parts that are drawn by another one of the same page, which goes on with the minutes and gives them the time. */
const DRAWN_BY: Readonly<Record<string, string>> = {
  'home/WorkParts.tsx': 'home/HomePage.tsx',
  'settings/code-index/code-index-columns.tsx': 'settings/code-index/CodeIndexPanel.tsx',
}
/** Specs, Studio and the company map have their own ways to read again. */
const ELSEWHERE = /^(specs|studio|company-map|agent-store)\/|__tests__/

test('every page that says how long ago something was goes on with the minutes (#2305)', () => {
  const src = join(import.meta.dir, '../..')
  const read = (file: string) => readFileSync(join(src, file), 'utf8')
  const goesOn = (file: string) => /\b(useNow|useDrawnEachMinute|EachMinute)\b/.test(read(file))
  const says = [...new Glob('**/*.tsx').scanSync(src)].filter((file) => !ELSEWHERE.test(file) && /\bformatRelative\(/.test(read(file)))
  expect(says.length).toBeGreaterThan(40)
  expect(says.filter((file) => !goesOn(DRAWN_BY[file] ?? file)).sort()).toEqual([])
  expect(Object.keys(DRAWN_BY).filter((file) => !says.includes(file))).toEqual([])
})
