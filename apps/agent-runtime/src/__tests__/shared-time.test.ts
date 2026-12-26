import { expect, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import type { Log } from '../log.ts'
import { SettingsError } from '../settings.ts'
import { createSharedTime } from '../shared-time.ts'

const DAY = 24 * 3_600_000

function world(ahead = 0) {
  const lines: Array<Record<string, unknown>> = []
  const write = (level: string) => (event: string, fields: object = {}) => void lines.push({ level, event, ...fields })
  const w = {
    lines,
    /** Milliseconds by which the clock is ahead of the true time. */
    machine: ahead,
    database: 0,
    isAway: false,
    machineClock: { ...systemClock, now: () => new Date(Date.now() + w.machine) },
    timeOf: async () => {
      if (w.isAway) throw Object.assign(new Error('Connection refused'), { code: 'ECONNREFUSED' })
      return new Date(Date.now() + w.database)
    },
    log: { info: write('info'), warn: write('warn'), error: write('error') } as unknown as Log,
  }
  return w
}

test('far apart at the start: the problem names the clock, both times, and what to do', async () => {
  const w = world(40 * DAY)
  const err = await createSharedTime(w.machineClock, w.timeOf, w.log).catch((err: unknown) => err)
  expect(err).toBeInstanceOf(SettingsError)
  expect((err as Error).message).toMatch(/^clock: it is 20\S+Z on this machine and 20\S+Z in its database, and nobody can say here which one is right\. .+ Set the wrong clock right, and start again\. Nothing was changed$/)
  expect(w.lines).toEqual([])
})

test.each(['machine', 'database'] as const)('the log says once that the clock of the %s has jumped, once that it is right again, and that nobody could compare', async (which) => {
  const w = world()
  const { clock, measure } = await createSharedTime(w.machineClock, w.timeOf, w.log)
  await measure()
  expect(w.lines).toEqual([])
  w[which] = 3 * 3_600_000
  await measure()
  await measure()
  const time = (ms: number) => expect.stringMatching(new RegExp(`^${new Date(Date.now() + ms).toISOString().slice(0, 13)}`))
  const seconds = which === 'machine' ? -10_800 : 10_800
  expect(w.lines).toEqual([{ level: 'error', event: 'clock_is_wrong', of: which, seconds, machine: time(w.machine), database: time(w.database), hint: expect.stringContaining('Set the clock right before it starts again') }])
  expect(Math.abs(clock.now().getTime() - Date.now())).toBeLessThan(100)
  w[which] = 0
  await measure()
  w.isAway = true
  await measure()
  expect(w.lines.slice(1)).toMatchObject([{ level: 'warn', event: 'clock_is_right_again' }, { level: 'warn', event: 'clock_not_compared' }])
})

test('a few minutes: the time is that of the database, and the log says by how much', async () => {
  const w = world(-10 * 60_000)
  const { clock } = await createSharedTime(w.machineClock, w.timeOf, w.log)
  expect(Math.abs(clock.now().getTime() - Date.now())).toBeLessThan(100)
  expect(w.lines).toEqual([{ level: 'warn', event: 'clock_differs_from_database', seconds: 600 }])
})

test('with a clock of its own, as in a test or a recording, there is nothing to compare', async () => {
  const w = world(40 * DAY)
  const { clock, measure } = await createSharedTime(w.machineClock, null, w.log)
  await measure()
  expect(clock).toBe(w.machineClock)
  expect(w.lines).toEqual([])
})

test('a machine that slept has the right time as soon as it is awake, and one whose clock has not jumped asks nobody', async () => {
  const w = world()
  let asked = 0
  const { clock, measureAfterJump } = await createSharedTime(w.machineClock, () => (asked++, w.timeOf()), w.log)
  await measureAfterJump()
  expect(asked).toBe(1)
  const waits = clock.waitUntil(new Date(Date.now() + 3_600_000))
  w.machine = w.database = 8 * 3_600_000
  await measureAfterJump()
  await measureAfterJump()
  expect(asked).toBe(2)
  await waits
  expect(Math.abs(clock.now().getTime() - Date.now() - 8 * 3_600_000)).toBeLessThan(100)
  expect(w.lines).toEqual([])
})
