import { describe, expect, test } from 'bun:test'
import type { Clock } from '../../contracts/index.ts'
import { ManualClock, turn } from '../../testing/manual-clock.ts'
import { pause, systemClock } from '../index.ts'

const DAY = 24 * 3600 * 1000

/** The clock of a machine that somebody sets, in milliseconds from the right time. */
class SetClock implements Clock {
  offMs = 0
  now = () => new Date(Date.now() + this.offMs)
  async waitUntil(time: Date, signal?: AbortSignal): Promise<void> {
    while (this.now() < time) {
      const left = time.getTime() - this.now().getTime()
      await systemClock.waitUntil(new Date(Date.now() + left), signal)
    }
  }
}

describe('a pause', () => {
  test('is over when the time has passed, and never before', async () => {
    const from = performance.now()
    await pause(systemClock, 30)
    expect(performance.now() - from).toBeGreaterThanOrEqual(28)
    await pause(systemClock, 0)
    await pause(systemClock, -5)
  })

  test('is over in time when a clock that was a day ahead is put right meanwhile', async () => {
    const clock = new SetClock()
    clock.offMs = DAY
    const waits = pause(clock, 60)
    clock.offMs = 0
    await waits
    // A wait for a time of the clock goes on: that is why there is a pause
    const waited = new AbortController()
    clock.offMs = DAY
    const until = new Date(clock.now().getTime() + 20)
    clock.offMs = 0
    const waiting = clock.waitUntil(until, waited.signal).then(() => 'over', () => 'cancelled')
    expect(await Promise.race([waiting, pause(systemClock, 200).then(() => 'still waiting')])).toBe('still waiting')
    waited.abort()
    expect(await waiting).toBe('cancelled')
  })

  test('is longer by as much as the clock was set back, and by no more', async () => {
    const clock = new SetClock()
    const from = performance.now()
    const waits = pause(clock, 200)
    clock.offMs = -100
    await waits
    expect(performance.now() - from).toBeGreaterThanOrEqual(295)
    expect(performance.now() - from).toBeLessThan(5_000)
  })

  test('waits for a clock that stands still, however long the test takes', async () => {
    const clock = new ManualClock()
    let isOver = false
    const waits = pause(clock, 5).then(() => { isOver = true })
    // Three times as long as the pause and its moment
    await pause(systemClock, 330)
    expect(isOver).toBe(false)
    await clock.advance(4)
    await turn()
    expect(isOver).toBe(false)
    await clock.advance(1)
    await waits
  })

  test('ends with the reason of its signal, and leaves nothing behind', async () => {
    const clock = new ManualClock()
    const ended = new AbortController()
    const waits = pause(clock, DAY, ended.signal)
    expect(clock.open).toBe(1)
    ended.abort(new Error('the program stops'))
    await expect(waits).rejects.toThrow('the program stops')
    expect(clock.open).toBe(0)
    await expect(pause(clock, 1, ended.signal)).rejects.toThrow('the program stops')
    // What a clock throws itself is no end of a pause
    const broken: Clock = { now: () => new Date(0), waitUntil: () => Promise.reject(new Error('no clock')) }
    await expect(pause(broken, 5)).rejects.toThrow('no clock')
  })
})
