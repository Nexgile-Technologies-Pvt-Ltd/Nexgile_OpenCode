/**
 * A hundred made-up incidents within three days, and beside them a hundred that are none: too short, too few, too fast (OBS, #1971). Three copies of the
 * program look after the area together, are often at work at the same moment, and every third message does not get through at first. Each
 * incident is told once by each way, and once more when it is over. Nothing else is told.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { statesInStore } from '../../models/index.ts'
import type { Got } from '../../programs/testing/index.ts'
import type { AlertKind } from '../index.ts'
import { AlertsWorld, HOUR, MINUTE } from './world.ts'

const DAYS = 3
const START = new Date('2026-12-01T00:00:00.000Z')

let w: AlertsWorld
beforeAll(async () => {
  w = await AlertsWorld.open(START.toISOString())
})
afterAll(() => w?.close())

/** The same numbers in every run: a mistake can be looked at again. */
let seed = 20_261_229
const random = (): number => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
}
const between = (from: number, to: number): number => from + Math.floor(random() * (to - from + 1))
const plus = (at: Date, minutes: number): Date => new Date(at.getTime() + minutes * MINUTE)

/** What happens, and what of it is told: in minutes after its beginning. Null: nothing. */
type Told = { opened: number; over: number } | null
interface Sort {
  /** An incident of this sort, or one that is none, as often as this. */
  times: number
  forMinutes?: number
  when?: object
  /** What it can be about: two troubles of the same one never come close to each other. */
  about: Array<Record<string, string>>
  make(isReal: boolean, about: Record<string, string>, at: Date, place: number): { deeds: Array<[minute: number, deed: (at: Date) => unknown]>; told: Told }
}

const many = (count: number, about: (place: number) => Record<string, string>): Array<Record<string, string>> => Array.from({ length: count }, (_, place) => about(place))
const states = () => statesInStore({ store: w.t.store })

const SORTS: Partial<Record<AlertKind, Sort>> = {
  connection_away: {
    times: 20, forMinutes: 10, about: many(8, (place) => ({ connection: `orders-${place}` })),
    make(isReal, { connection }) {
      const lasts = isReal ? between(14, 170) : between(1, 8)
      return { deeds: [[0, () => w.connections.set(connection!, 'away')], [lasts, () => w.connections.set(connection!, 'yes')]], told: isReal ? { opened: 10, over: lasts } : null }
    },
  },
  model_away: {
    times: 20, forMinutes: 5, about: many(8, (place) => ({ connection: 'main', model: `model-${place}` })),
    make(isReal, about) {
      const place = { connection: about.connection!, model: about.model! }
      const refuses = between(0, 1) === 1
      const fails = (at: Date): Promise<unknown> => (refuses
        ? states().refused('finance', place, { reason: 'refused', message: '401', begun: at, at })
        : states().failed('finance', place, { reason: 'away', message: '503', begun: at, at, retryAfterMs: null, isTry: true }))
      const lasts = isReal ? between(12, 170) : 4
      // a step that waits asks at once, after a minute, after five more, and then every quarter of an hour
      const tries = [0, 1, ...(isReal ? [6, ...Array.from({ length: 11 }, (_, count) => 11 + count * 15)] : [3])].filter((minute) => minute < lasts)
      return { deeds: [...tries.map((minute): [number, (at: Date) => unknown] => [minute, fails]), [lasts, () => states().answered('finance', place)]], told: isReal ? { opened: 6, over: lasts } : null }
    },
  },
  approval_waits: {
    times: 15, forMinutes: 60, about: many(8, (place) => ({ role: `lead-${place}` })),
    make(isReal, { role }, _, place) {
      const lasts = isReal ? between(70, 240) : between(5, 55)
      return { deeds: [[0, (at) => w.approval(`approval-${place}`, at, role)], [lasts, (at) => w.decide(`approval-${place}`, at)]], told: isReal ? { opened: 60, over: lasts } : null }
    },
  },
  schedule_late: {
    times: 10, forMinutes: 15, about: many(5, (place) => ({ schedule: `nightly-${place}` })),
    make(isReal, { schedule }, begins) {
      const lasts = isReal ? between(20, 200) : between(1, 12)
      return { deeds: [[-1, () => w.schedule(schedule!, begins)], [lasts, () => w.schedule(schedule!, plus(START, 30 * 24 * 60))]], told: isReal ? { opened: 15, over: lasts } : null }
    },
  },
  action_unknown: {
    times: 10, forMinutes: 10, about: [{}],
    make(isReal, _, __, place) {
      const lasts = isReal ? between(15, 60) : between(1, 8)
      return { deeds: [[0, (at) => w.action(`action-${place}`, at)], [lasts, (at) => w.cleared(`action-${place}`, at)]], told: isReal ? { opened: 10, over: lasts } : null }
    },
  },
  queue_long: {
    times: 5, forMinutes: 15, when: { runs: 10 }, about: [{}],
    make(isReal) {
      const lasts = between(20, 120)
      const waiting: string[] = []
      return {
        deeds: [
          [0, async (at) => { for (let count = isReal ? 12 : 10; count > 0; count--) waiting.push(await w.begun(at, 'queued', 'queue')) }],
          [lasts, async (at) => { for (const id of waiting) await w.over(id, at, 0, 'canceled') }],
        ],
        told: isReal ? { opened: 15, over: lasts } : null,
      }
    },
  },
  runs_failed: {
    times: 10, when: { percent: 5 }, about: [{}],
    make: (isReal) => ({ deeds: [[0, (at) => w.ended(at, { failed: isReal ? between(3, 9) : 2 })]], told: isReal ? { opened: 0, over: 60 } : null }),
  },
  run_slow: {
    times: 10, when: { seconds: 30 }, about: many(5, (place) => ({ package: 'refunds', workflow: `letter-${place}` })),
    make(isReal, { workflow }) {
      const seconds = isReal ? between(31, 900) : between(1, 29)
      return { deeds: [[0, async (at) => w.over(await w.begun(new Date(at.getTime() - seconds * 1000), 'running', workflow), at, seconds * 1000)]], told: isReal ? { opened: 0, over: 60 } : null }
    },
  },
}

test('100 incidents are told once and end once, and 100 that are none are not told', async () => {
  const deeds: Array<{ at: Date; deed: (at: Date) => unknown }> = []
  const expected: Array<{ alert: string; about: Record<string, string>; opened: Date; over: Date }> = []
  let nones = 0
  for (const [kind, { times, forMinutes = 0, when = {}, about, make }] of Object.entries(SORTS) as Array<[AlertKind, Sort]>) {
    const alert = kind.replaceAll('_', '-')
    const rule = w.rule(alert, { when: { kind, ...when }, forMinutes, tell: [{ by: 'webhook', address: w.receiver.address('on-call') }, { by: 'teams', name: 'Finance agents' }], againMinutes: null })
    await w.secret(alert, 0)
    await w.secret(alert, 1, w.receiver.address('workflows/a1'))
    expect(rule.tell).toHaveLength(2)
    const slots = Math.ceil((2 * times) / about.length)
    const slotMinutes = Math.floor(((DAYS * 24 - 4) * 60) / slots)
    const isReal = Array.from({ length: 2 * times }, (_, place) => place < times).map((real) => ({ real, by: random() })).toSorted((a, b) => a.by - b.by)
    for (const [place, { real }] of isReal.entries()) {
      const its = about[place % about.length]!
      const begins = plus(START, 5 + Math.floor(place / about.length) * slotMinutes + between(0, Math.max(0, slotMinutes - 300)))
      const { deeds: does, told } = make(real, its, begins, place)
      for (const [minute, deed] of does) deeds.push({ at: plus(begins, minute), deed })
      if (told) expected.push({ alert, about: its, opened: plus(begins, told.opened), over: plus(begins, told.over) })
      else nones++
    }
  }
  expect([expected.length, nones]).toEqual([100, 100])
  for (const { connection } of SORTS.connection_away!.about) await w.connection(connection!)
  deeds.sort((a, b) => a.at.getTime() - b.at.getTime())

  const desks = [w.desk(), w.desk(), w.desk()] as const
  const tries = new Map<string, number>()
  const taken: Got[] = []
  // every third message gets through only when it is sent for the third time
  w.receiver.says = (got) => {
    const tried = (tries.get(got.text) ?? 0) + 1
    tries.set(got.text, tried)
    const isLate = [...tries.keys()].indexOf(got.text) % 3 === 0
    if (isLate && tried < 3) return 503
    taken.push(got)
    return 200
  }
  for (const end = START.getTime() + DAYS * 24 * HOUR; w.clock.at.getTime() < end; w.later(MINUTE)) {
    while (deeds[0] && deeds[0].at <= w.clock.at) {
      const { at, deed } = deeds.shift()!
      await deed(at)
    }
    const [one, two, three] = desks
    if (random() < 0.2) await Promise.all([w.step(one), w.step(two), w.step(three)])
    else await w.step(desks[between(0, 2)]!)
  }

  const found = (await w.told()).map(({ alert, about, opened, over }) => ({ alert, about, opened, over }))
  const isNear = (is: Date | null, should: Date): boolean => is !== null && is >= should && is <= plus(should, 2)
  const left = [...found]
  const missed = expected.filter((one) => {
    const at = left.findIndex((it) => it.alert === one.alert && Bun.deepEquals(it.about, one.about) && isNear(it.opened, one.opened) && isNear(it.over, one.over))
    if (at >= 0) left.splice(at, 1)
    return at < 0
  })
  expect({ missed, neverHappened: left }).toEqual({ missed: [], neverHappened: [] })
  expect(found).toHaveLength(100)

  const [hook, teams] = [taken.filter(({ path }) => path === '/on-call'), taken.filter(({ path }) => path === '/workflows/a1')]
  const ofEach = hook.map(({ body }) => `${body.type} ${(body.data as { id: string }).id}`)
  expect([hook.length, new Set(ofEach).size, ofEach.filter((one) => one.startsWith('alert.open')).length]).toEqual([200, 200, 100])
  expect([teams.length, new Set(teams.map(({ text }) => text)).size]).toEqual([200, 200])
  // a third of them came for the third time
  expect(w.receiver.got.length).toBeGreaterThan(600)
}, 600_000)
