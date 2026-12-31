import { describe, expect, test } from 'bun:test'
import { Tidying } from '../parts.ts'

const MB = 1024 * 1024

/** A program in which it takes so long to tidy up, and that moves one part of 1 MB every `everyMs`. */
function program(takesMs: number, everyMs: number) {
  let now = 0
  const at: number[] = []
  const tidying = new Tidying(() => {
    at.push(now)
    now += takesMs
  }, () => now)
  return {
    at,
    move(parts: number) {
      for (let i = 0; i < parts; i++) {
        now += everyMs
        tidying.after(MB)
      }
      return now
    },
  }
}

describe('Tidying', () => {
  test('after each 64 MB while it is quick', () => {
    const quick = program(20, 50)
    quick.move(640)
    expect(quick.at).toHaveLength(10)
  })

  test('in a program with much work it takes at most a twentieth of the time', () => {
    const busy = program(200, 50)
    const all = busy.move(2_000)
    expect(busy.at.length * 200).toBeLessThanOrEqual(all / 20 + 200)
    expect(busy.at.length).toBeGreaterThan(20)
    for (const [i, at] of busy.at.entries()) if (i > 0) expect(at - busy.at[i - 1]!).toBeGreaterThanOrEqual(200 * 20)
  })

  test('at the latest after 256 MB, however long it takes', () => {
    const flooded = program(200, 1)
    flooded.move(64 + 10 * 256)
    // the first after 64 MB, then after each 256 MB
    expect(flooded.at).toHaveLength(11)
  })

  test('nothing for few bytes', () => {
    const quiet = program(20, 1_000)
    quiet.move(63)
    expect(quiet.at).toHaveLength(0)
  })
})
