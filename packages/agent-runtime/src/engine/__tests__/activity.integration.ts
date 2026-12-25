/** What a run does right now, for a program that sets the clock (`activity`), and that waits end when it was set (`clockWasSet`). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { StepOptions } from '../../contracts/index.ts'
import { ManualClock } from '../../testing/index.ts'
import type { Activity, PostgresEngine } from '../index.ts'
import { createWorld, until, type World } from './world.ts'

const ONCE: StepOptions = { timeoutMs: 60_000, attempts: 1, backoffMs: 10, retryOn: 'never' }
const DAY = 24 * 3_600_000
const clock = new ManualClock('2027-01-04T08:00:00.000Z')
const later = (days: number) => new Date(Date.parse('2027-01-04T08:00:00.000Z') + days * DAY)
let world: World
let engine: PostgresEngine
let gate = Promise.withResolvers<string>()

beforeAll(async () => {
  world = await createWorld()
  // a look only once in an hour: what goes on here goes on because somebody was told
  engine = world.engine({ clock, workerId: 'first', lookEveryMs: 3_600_000, deadAfterMs: 3_600_000 })
  engine.register('waits@1', async (ctx, input) => {
    const { first, second } = input as { first: number; second: number }
    const said = await ctx.waitFor<string>('go', { until: later(first) })
    await ctx.sleepUntil(later(second))
    return said.kind === 'signal' ? said.value : said.kind
  })
  engine.register('both@1', async (ctx) =>
    ctx.all([() => ctx.step('book', () => gate.promise, ONCE), async () => ((await ctx.waitFor<string>('go', {})) as { value: string }).value], { atOnce: 2 }),
  )
  engine.register('retries@1', async (ctx) => {
    let tries = 0
    return ctx.step('book', async () => (++tries === 1 ? Promise.reject(new Error('away')) : tries), { ...ONCE, attempts: 2, backoffMs: 60_000, retryOn: 'any_error' })
  })
  await engine.open()
}, 60_000)
afterAll(async () => {
  gate.resolve('over')
  await engine?.close()
  await world?.drop()
}, 60_000)

const doing = (runId: string, how: (activity: Activity) => boolean = () => true) =>
  until(async () => {
    const activity = await engine.activity(runId)
    return activity !== null && how(activity) && activity
  }, { what: () => engine.openRuns() })
const over = (runId: string) => until(() => engine.result(runId), { what: () => engine.openRuns() })

test('a run that waits says for what and until when, and it goes on at once when the clock was set', async () => {
  await engine.start({ runId: 'waits', program: 'waits@1', input: { first: 30, second: 60 } })
  const first = await doing('waits')
  expect(first).toMatchObject({ steps: [], waits: [{ signal: 'go', until: later(30) }] })
  // the same as long as nothing moves
  expect(await engine.activity('waits')).toEqual(first)

  await clock.jump(later(31))
  // its time is over, and what comes next is not known
  expect(await engine.activity('waits')).toBeNull()
  engine.clockWasSet()
  const second = await doing('waits')
  expect(second).toMatchObject({ steps: [], waits: [{ signal: null, until: later(60) }] })
  expect(second.state).not.toBe(first.state)

  await clock.jump(later(61))
  engine.clockWasSet()
  expect(await over('waits')).toEqual({ status: 'done', output: 'deadline' })
  expect(await engine.activity('waits')).toBeNull()
})

test('a signal that is on its way counts, also before the run has heard of it', async () => {
  await engine.start({ runId: 'signaled', program: 'waits@1', input: { first: 90, second: 95 } })
  await doing('signaled')
  await engine.signal({ runId: 'signaled', name: 'other', value: 'nobody waits for it', signalId: 'signaled other' })
  expect(await doing('signaled')).toMatchObject({ waits: [{ signal: 'go' }] })
  await engine.signal({ runId: 'signaled', name: 'go', value: 'yes', signalId: 'signaled go' })
  // from this moment on never again the wait for "go"
  for (let look = 0; look < 20; look++) expect((await engine.activity('signaled'))?.waits[0]?.signal ?? null).toBeNull()
  await doing('signaled')
  await clock.jump(later(100))
  engine.clockWasSet()
  expect(await over('signaled')).toEqual({ status: 'done', output: 'yes' })
})

test('a step that is at work, beside a wait', async () => {
  gate = Promise.withResolvers()
  await engine.start({ runId: 'both', program: 'both@1', input: null })
  expect(await doing('both', ({ steps, waits }) => steps.length > 0 && waits.length > 0)).toMatchObject({ steps: ['book'], waits: [{ signal: 'go', until: null }] })
  gate.resolve('booked')
  expect((await doing('both', ({ steps }) => steps.length === 0)).waits).toEqual([{ signal: 'go', until: null }])
  await engine.signal({ runId: 'both', name: 'go', value: 'yes', signalId: 'both go' })
  expect(await over('both')).toEqual({ status: 'done', output: ['booked', 'yes'] })
})

test('a step between two attempts is at work, and nobody knows of runs that are not here', async () => {
  await engine.start({ runId: 'retries', program: 'retries@1', input: null })
  await until(() => clock.next !== null)
  expect(await engine.activity('retries')).toMatchObject({ steps: ['book'], waits: [] })
  await clock.advance(60_000)
  expect(await over('retries')).toEqual({ status: 'done', output: 2 })
  expect(await engine.activity('nobody')).toBeNull()
})
