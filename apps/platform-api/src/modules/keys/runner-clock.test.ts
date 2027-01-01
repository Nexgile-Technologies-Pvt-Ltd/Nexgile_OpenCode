/** The time of the tokens for runners (LST-4): right again after the first refusal, and nobody asks for it before. */
import { describe, expect, test } from 'bun:test'
import { RunnerClock } from './runner-clock.ts'

const MINUTE = 60_000

describe('the time of the tokens for runners', () => {
  const world = (own = 0) => {
    const at = { own, database: 0, asked: 0, isAway: false }
    const clock = new RunnerClock(() => at.own, async () => {
      at.asked++
      if (at.isAway) throw new Error('the database is away')
      return new Date(at.database)
    })
    return { at, clock }
  }

  test('a clock that is ten minutes ahead, or five behind, counts as the database says after a refusal, and as itself when it is right again', async () => {
    for (const off of [10 * MINUTE, -5 * MINUTE]) {
      const { at, clock } = world(off)
      expect([clock.now(), at.asked]).toEqual([off, 0])
      expect(await clock.look()).toBe(true)
      expect(clock.now()).toBe(0)
      // the clock was set right: the tokens are wrong by as much in the other direction, until the next refusal
      at.own = 0
      expect(clock.now()).toBe(-off)
      expect(await clock.look()).toBe(true)
      expect(clock.now()).toBe(0)
    }
  })

  test('a refusal for another reason changes nothing: the clocks agree, or nobody can say', async () => {
    const { at, clock } = world(4_000)
    expect(await clock.look()).toBe(false)
    expect(clock.now()).toBe(4_000)
    at.own = 10 * MINUTE
    at.isAway = true
    expect(await clock.look()).toBe(false)
    expect(clock.now()).toBe(10 * MINUTE)
    // and it asks again with the next one
    at.isAway = false
    expect(await clock.look()).toBe(true)
  })

  test('many that are refused at once ask once, and one whose token was still on its way may try again too', async () => {
    const { at, clock } = world(10 * MINUTE)
    expect(await Promise.all([clock.look(), clock.look(), clock.look()])).toEqual([true, true, true])
    expect(at.asked).toBe(1)
    expect(await clock.look()).toBe(true)
  })
})
