import { afterEach, describe, expect, setSystemTime, test } from 'bun:test'
import { afterMs, onWake, steadyNow } from '../steady-clock.ts'

const NIGHT = 14 * 3_600_000
/** As on a Mac and on Linux: the time of the day goes on, `performance.now()` and the timers do not. */
const sleeps = (ms: number) => setSystemTime(new Date(Date.now() + ms))

afterEach(() => { setSystemTime() })

describe('a clock that goes on while the computer sleeps', () => {
  test('counts a night during which the other one stood still', () => {
    const [before, own] = [steadyNow(), performance.now()]
    sleeps(NIGHT)
    expect(performance.now() - own).toBeLessThan(1_000)
    const after = steadyNow() - before
    expect(after).toBeGreaterThan(NIGHT - 1)
    expect(after).toBeLessThan(NIGHT + 1_000)
    sleeps(60_000)
    expect(steadyNow() - before - after).toBeGreaterThan(59_990)
  })

  test('never goes back when somebody sets the clock back, and goes on from there', () => {
    const before = steadyNow()
    sleeps(-NIGHT)
    const after = steadyNow()
    expect(after).toBeGreaterThanOrEqual(before)
    expect(after - before).toBeLessThan(1_000)
    sleeps(60_000)
    expect(steadyNow() - after).toBeGreaterThan(59_990)
  })

  test('is no faster than the time, however often it is asked', async () => {
    const [before, own] = [steadyNow(), performance.now()]
    while (performance.now() - own < 100) steadyNow()
    expect(Math.abs(steadyNow() - before - (performance.now() - own))).toBeLessThan(5)
  })
})

/** A little more than the time between two looks. */
const LOOKED_MS = 2_100

describe('what begins anew after a sleep', () => {
  test('is called once, and not for a minute in which nobody slept long, and not after its end', async () => {
    let [calls, others] = [0, 0]
    const off = onWake(() => { calls += 1 })
    const offOther = onWake(() => { others += 1 })
    sleeps(10_000)
    await Bun.sleep(LOOKED_MS)
    expect(calls).toBe(0)
    sleeps(NIGHT)
    await Bun.sleep(LOOKED_MS)
    expect([calls, others]).toEqual([1, 1])
    off()
    sleeps(NIGHT)
    await Bun.sleep(LOOKED_MS)
    expect([calls, others]).toEqual([1, 2])
    offOther()
  }, 10_000)

  test('comes when it is due, and not later by the night', async () => {
    const came: string[] = []
    afterMs(3_600_000, () => came.push('in the night'))
    afterMs(NIGHT + 3_600_000, () => came.push('an hour after it'))
    const off = afterMs(3_600_000, () => came.push('called off'))
    off()
    const offLater = afterMs(NIGHT + 60_000, () => came.push('called off after it'))
    sleeps(NIGHT)
    await Bun.sleep(LOOKED_MS)
    expect(came).toEqual(['in the night'])
    offLater()
    sleeps(3_600_000)
    await Bun.sleep(LOOKED_MS)
    expect(came).toEqual(['in the night', 'an hour after it'])
  }, 10_000)
})
