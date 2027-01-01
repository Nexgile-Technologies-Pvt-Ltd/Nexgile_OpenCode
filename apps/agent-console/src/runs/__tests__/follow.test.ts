/** Following a run: every event once and in its order, whatever happens to the Runtime, and no question that nobody needs. */
import { describe, expect, test } from 'bun:test'
import { ApiError, Unreachable, type Answer } from '../../api/client.ts'
import { type Followed, RunFollower, type RunStateName } from '../follow.ts'
import { lasted } from '../step-words.ts'

type Page = Answer<'runs.events'>
const FAST = { everyMs: 2, restMs: 10_000 }

/** A run that the test writes, and a Runtime that gives `size` events at once. */
class MadeUpRun {
  readonly asked: number[] = []
  events: Page['events'] = []
  state: RunStateName = 'running'
  isAwake = true
  isLeft = false
  fails: Error | null = null
  /** While it is not over, an answer is made and stays on its way. */
  holdAnswer: PromiseWithResolvers<void> | null = null
  readonly follower: RunFollower
  constructor(size = 500, options: { everyMs?: number; restMs?: number } = FAST) {
    this.follower = new RunFollower({
      isAwake: () => this.isAwake,
      isLeft: () => this.isLeft,
      ask: async (after) => {
        this.asked.push(after)
        await Promise.resolve()
        if (this.fails) throw this.fails
        const events = this.events.filter(({ number }) => number > after).slice(0, size)
        await this.holdAnswer?.promise
        return { events, people: Object.fromEntries(events.map(({ number }) => [`p${number}`, `Person ${number}`])), keys: {}, state: this.state, more: events.length === size }
      },
      ...options,
    })
  }
  write(count = 1): void {
    for (let n = 0; n < count; n++) this.events = [...this.events, { number: this.events.length + 1, at: '2026-12-25T08:00:00.000Z', actor: { kind: 'system' }, event: { type: 'step.started', v: 1 }, values: 'shown' }]
  }
  follow(): () => void {
    return this.follower.subscribe(() => {})
  }
  async until(holds: (known: Followed) => boolean): Promise<Followed> {
    for (let left = 1000; left > 0; left--) {
      if (holds(this.follower.get())) return this.follower.get()
      await Bun.sleep(1)
    }
    throw new Error('It did not come')
  }
}
const numbers = ({ events }: Followed) => events.map(({ number }) => number)

describe('following a run', () => {
  test('that still goes on is asked for seldom on a page that nobody touches, and at once when somebody is there again', async () => {
    const run = new MadeUpRun()
    run.isLeft = true
    run.write(2)
    const off = run.follow()
    await run.until(({ isComplete }) => isComplete)
    const { length } = run.asked
    run.write()
    await Bun.sleep(20)
    expect(run.asked).toHaveLength(length)
    run.isLeft = false
    await run.follower.askNow()
    expect(numbers(run.follower.get())).toEqual([1, 2, 3])
    run.write()
    await run.until(({ events }) => events.length === 4)
    off()
  })
  test('that is over is asked for seldom, but soon when somebody has asked while an answer was on its way', async () => {
    const run = new MadeUpRun()
    run.write(2)
    run.state = 'failed'
    const off = run.follow()
    await run.until(({ isComplete }) => isComplete)
    await run.follower.askNow()
    const { length } = run.asked
    await Bun.sleep(20)
    expect(run.asked).toHaveLength(length)

    run.holdAnswer = Promise.withResolvers<void>()
    const asking = run.follower.askNow()
    await Bun.sleep(1)
    // the answer was made before this event
    run.write()
    await run.follower.askNow()
    run.holdAnswer.resolve()
    await asking
    expect(numbers(run.follower.get())).toEqual([1, 2])
    expect(numbers(await run.until(({ events }) => events.length === 3))).toEqual([1, 2, 3])
    off()
  })

  test('begins anew when the Runtime came back from a backup, and only then', async () => {
    const run = new MadeUpRun(3)
    run.write(5)
    const off = run.follow()
    await run.until(({ isComplete }) => isComplete)
    run.asked.length = 0
    await run.follower.back()
    expect(numbers(run.follower.get())).toEqual([1, 2, 3, 4, 5])
    expect(run.asked[0]).toBe(4)
    expect(run.asked).not.toContain(0)

    // the backup had three of them, and the run went another way since
    const before = run.follower.get()
    run.events = [...run.events.slice(0, 3), { ...run.events[3]!, at: '2026-12-26T08:00:00.000Z' }]
    run.state = 'waiting'
    await run.follower.back()
    await run.until(({ state }) => state === 'waiting')
    expect(numbers(run.follower.get())).toEqual([1, 2, 3, 4])
    expect(run.follower.get().events[3]).not.toEqual(before.events[3])
    // and another event behind the same number
    run.events = [...run.events.slice(0, 3), { ...run.events[3]!, at: '2026-12-27T08:00:00.000Z' }]
    await run.follower.back()
    await run.until(({ events }) => events[3]?.at === '2026-12-27T08:00:00.000Z')
    expect(numbers(run.follower.get())).toEqual([1, 2, 3, 4])
    off()
  })

  test('takes a long record page after page, and then the new events only', async () => {
    const run = new MadeUpRun(3)
    run.write(8)
    const off = run.follow()
    expect(numbers(await run.until(({ isComplete }) => isComplete))).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(run.asked.slice(0, 3)).toEqual([0, 3, 6])
    run.write()
    const known = await run.until(({ events }) => events.length === 9)
    expect(numbers(known)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    expect(known.people).toMatchObject({ p1: 'Person 1', p9: 'Person 9' })
    expect(run.asked.slice(3).every((after) => after >= 8)).toBe(true)
    off()
  })

  test('keeps what is here while there is no answer or no session, and goes on after that', async () => {
    const run = new MadeUpRun()
    run.write(2)
    const off = run.follow()
    await run.until(({ events }) => events.length === 2)
    for (const error of [new Unreachable(false), new ApiError(401, 'not_signed_in', '', [], null)] as Error[]) {
      run.fails = error
      const asked = run.asked.length
      await run.until(() => run.asked.length > asked + 1)
      expect(run.follower.get()).toMatchObject({ error: null, state: 'running' })
      expect(numbers(run.follower.get())).toHaveLength(run.events.length)
      run.fails = null
      run.write()
      await run.until(({ events }) => events.length === run.events.length)
    }
    off()
  })

  test('a run that this person may not see any more leaves nothing on the page', async () => {
    const run = new MadeUpRun()
    run.write(2)
    const off = run.follow()
    await run.until(({ events }) => events.length === 2)
    run.fails = new ApiError(404, 'not_found', '', [], null)
    expect(await run.until(({ error }) => error !== null)).toMatchObject({ events: [], people: {}, state: null })
    off()
  })

  test('the same no once more is nothing new, and keeps the number of the first', async () => {
    const run = new MadeUpRun(500, { everyMs: 2, restMs: 2 })
    let code = 'not_found'
    Object.defineProperty(run, 'fails', { get: () => new ApiError(404, code, '', [], crypto.randomUUID()) })
    const off = run.follow()
    const first = (await run.until(({ error }) => error !== null)).error
    const asked = run.asked.length
    await run.until(() => run.asked.length > asked + 2)
    expect(run.follower.get().error).toBe(first)
    code = 'forbidden'
    expect((await run.until(({ error }) => error !== first)).error).toMatchObject({ code: 'forbidden' })
    off()
  })

  test('asks seldom when the run is over, not at all while nobody looks, and never after the page is closed', async () => {
    const run = new MadeUpRun()
    run.write(2)
    run.state = 'done'
    const off = run.follow()
    await run.until(({ state }) => state === 'done')
    await Bun.sleep(20)
    expect(run.asked).toHaveLength(1)
    // a person lets the failed step go again: whoever comes back to the page sees it at once
    run.state = 'running'
    run.write()
    await run.follower.askNow()
    expect(run.follower.get()).toMatchObject({ state: 'running' })
    run.isAwake = false
    await Bun.sleep(10)
    const asked = run.asked.length
    run.write()
    await Bun.sleep(20)
    expect(run.asked).toHaveLength(asked)
    run.isAwake = true
    await run.until(({ events }) => events.length === 4)
    off()
    await Bun.sleep(10)
    const last = run.asked.length
    await Bun.sleep(20)
    expect(run.asked).toHaveLength(last)
  })

  test('tells its listeners only when something is new', async () => {
    const run = new MadeUpRun()
    run.write(2)
    let told = 0
    const off = run.follower.subscribe(() => told++)
    await run.until(({ isComplete }) => isComplete)
    const known = run.follower.get()
    const asked = run.asked.length
    await run.until(() => run.asked.length > asked + 3)
    expect([told, run.follower.get() === known]).toEqual([1, true])
    off()
  })
})

test('how long a step took: the two largest parts, in both languages', () => {
  const [second, minute, hour, day] = [1000, 60_000, 3_600_000, 86_400_000]
  expect([0, 340, 9900, 12 * second, 4 * minute + 12 * second, 2 * hour, 2 * hour + 59 * second, 2 * day + 3 * hour + 5 * minute, -5].map((ms) => lasted('en', ms))).toEqual(['0 sec', '0.3 sec', '9.9 sec', '12 sec', '4 min 12 sec', '2 hr', '2 hr', '2 days 3 hr', '0 sec'])
  expect(lasted('de', 340)).toBe('0,3 Sek.')
})
