/** The clock of a program that runs tests, and the one time that all rooms share. */
import { describe, expect, test } from 'bun:test'
import { SharedTime, TestClock } from '../clock.ts'

const HOUR = 3_600_000
const START = new Date('2027-01-04T08:00:00.000Z')
const after = (ms: number) => new Date(START.getTime() + ms)
/** Whether something is over by now. */
const isOver = (work: Promise<unknown>) => Promise.race([work.then(() => true), Bun.sleep(5).then(() => false)])

describe('the clock', () => {
  test('begins at a time, goes on by itself, and never back', async () => {
    const clock = new TestClock(START)
    expect(clock.now().getTime() - START.getTime()).toBeWithin(0, 1_000)
    await clock.waitUntil(after(clock.now().getTime() - START.getTime() + 20))
    expect(clock.now().getTime()).toBeGreaterThanOrEqual(after(20).getTime())
    clock.goOnTo(after(HOUR))
    clock.goOnTo(after(0))
    expect(clock.now().getTime()).toBeGreaterThanOrEqual(after(HOUR).getTime())
    expect(Math.abs(new TestClock().now().getTime() - Date.now())).toBeLessThan(1_000)
  })

  test('a wait ends when somebody sets the time, also one of years, and an aborted one ends with its reason', async () => {
    const clock = new TestClock(START)
    const long = clock.waitUntil(after(3 * 366 * 24 * HOUR))
    const longer = clock.waitUntil(after(4 * 366 * 24 * HOUR))
    expect(await isOver(long)).toBe(false)
    clock.goOnTo(after(3 * 366 * 24 * HOUR))
    expect([await isOver(long), await isOver(longer)]).toEqual([true, false])
    const over = new AbortController()
    const aborted = clock.waitUntil(after(9 * 366 * 24 * HOUR), over.signal)
    over.abort(new Error('enough'))
    await expect(aborted).rejects.toThrow('enough')
    await expect(clock.waitUntil(START, over.signal)).rejects.toThrow('enough')
    expect(await isOver(clock.waitUntil(START))).toBe(true)
    clock.goOnTo(after(4 * 366 * 24 * HOUR))
    await longer
  })

  test('says which steps of a run only wait for a time, and until when', async () => {
    let step: { runId: string; key: string } | null = null
    const clock = new TestClock(START, () => step)
    const waitIn = (own: typeof step, ms: number) => {
      step = own
      return clock.waitUntil(after(ms))
    }
    const book = { runId: 'run-1', key: 'book' }
    const waits = [waitIn(book, 2 * HOUR), waitIn(book, HOUR), waitIn({ runId: 'run-2', key: 'other' }, HOUR), waitIn(null, 1_000)]
    expect([...clock.pausesOf('run-1')]).toEqual([['book', { number: 2, until: after(HOUR) }]])
    clock.goOnTo(after(HOUR))
    expect([...clock.pausesOf('run-1')]).toEqual([['book', { number: 1, until: after(2 * HOUR) }]])
    clock.goOnTo(after(2 * HOUR))
    await Promise.all(waits)
    expect(clock.pausesOf('run-1').size).toBe(0)
  })
})

describe('the time of all rooms', () => {
  const world = () => {
    const jumps: string[] = []
    const clock = new TestClock(START)
    const time = new SharedTime(clock, () => jumps.push(clock.now().toISOString().slice(0, 16)))
    return { clock, time, jumps }
  }
  const nothing = async () => {}

  test('goes on only when every room waits, and to the first of their times', async () => {
    const { time, jumps } = world()
    const leave = [time.enter(), time.enter(), time.enter()]
    const first = time.forwardTo(after(2 * HOUR), nothing)
    const second = time.forwardTo(after(HOUR), nothing)
    expect([await isOver(first), await isOver(second), jumps]).toEqual([false, false, []])
    // the third one is at work until now
    leave[2]!()
    expect([await isOver(second), await isOver(first), jumps]).toEqual([true, false, ['2027-01-04T09:00']])
    leave[1]!()
    // whoever leaves twice has left once
    leave[1]!()
    await first
    expect(jumps).toEqual(['2027-01-04T09:00', '2027-01-04T10:00'])
  })

  test('each room hears how much time goes by before it does, and one whose systems are away does not stop the others', async () => {
    const { time, clock } = world()
    time.enter()
    time.enter()
    const told: number[] = []
    const good = time.forwardTo(after(HOUR), async (ms) => void told.push(Math.round(ms / 60_000), clock.now().getUTCHours()))
    const bad = time.forwardTo(after(HOUR), () => Promise.reject(new Error('away')))
    await expect(bad).rejects.toThrow('away')
    await good
    expect(told).toEqual([60, 8])
  })

  test('a time that is over needs nobody', async () => {
    const { time, clock, jumps } = world()
    time.enter()
    time.enter()
    await time.forwardTo(after(-1), nothing)
    expect(jumps).toEqual([])
    time.set(after(HOUR))
    expect([clock.now().getUTCHours(), jumps]).toEqual([9, ['2027-01-04T09:00']])
  })
})
