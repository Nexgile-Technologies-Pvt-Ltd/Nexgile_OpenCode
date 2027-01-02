import { expect, test } from 'bun:test'
import { COMPUTES_FROM, COMPUTES_OVER_MS, JobSigns } from '../job-signs.ts'

test('a program shows that it does something when it writes, and when the machine computes for a minute', () => {
  let [at, used, wrote] = [0, 0, 0]
  let isReadable = true
  const signs = new JobSigns({ lastOutputAt: () => wrote, cpuTime: () => (isReadable ? { at, used } : null), now: () => 1_000_000 + at })
  const minute = (share: number) => {
    at += COMPUTES_OVER_MS
    used += share * COMPUTES_OVER_MS
    return signs.lastAt()
  }
  expect(signs.lastAt()).toBe(0)
  expect(minute(COMPUTES_FROM - 0.01)).toBe(0)
  expect(minute(COMPUTES_FROM)).toBe(1_000_000 + at)
  const last = signs.lastAt()
  expect(minute(0.01)).toBe(last)

  // a second of work within the minute is what a server needs for a page
  at += 1_000
  used += 1_000
  expect(signs.lastAt()).toBe(last)
  at += COMPUTES_OVER_MS - 1_000
  expect(signs.lastAt()).toBe(last)

  wrote = last + 5
  expect(signs.lastAt()).toBe(wrote)
  isReadable = false
  expect(signs.lastAt()).toBe(wrote)
})
