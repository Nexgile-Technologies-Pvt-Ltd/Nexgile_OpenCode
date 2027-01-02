/** The calls of a day that the whole company shares (docs/agents/connections.md#the-calls-of-a-day): how many the Runtime takes, and what it leaves to the others. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { listConnectionDays, listConnectionUsesOfDay, listTroubles } from '../../../store/index.ts'
import type { DayCall, DayShare } from '../../http/day.ts'
import { DayCalls, NEARLY_TROUBLE, SHARE_TROUBLE } from '../index.ts'
import { type AreaWorld, areaWorld } from './world.ts'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
let w: AreaWorld
let warnings: string[]
beforeAll(async () => void (w = await areaWorld()))
afterAll(() => w?.drop())
beforeEach(async () => {
  await w.reset()
  warnings = []
  await w.sql`delete from troubles`
  await w.sql`delete from connection_day_uses`
  await w.sql`delete from connection_days`
  // ten in the morning in Berlin, where the area is
  w.clock.forward(Math.ceil(w.clock.now().getTime() / (24 * HOUR)) * 24 * HOUR + 9 * HOUR - w.clock.now().getTime())
})

const program = (): DayCalls => new DayCalls({ store: w.t.store, clock: w.clock, log: { warn: (event, details) => void warnings.push(`${event} ${String(details.why)}`) } })
const NONE: DayShare = { perDay: null, keptForOthers: null }
const call = (more: Partial<DayCall> = {}): DayCall => ({ areaId: 'finance', connection: 'crm', runId: null, isNeeded: false, ...more })
const asked = async (days: DayCalls, share: Partial<DayShare>, more?: Partial<DayCall>): Promise<string> =>
  days.begin(call(more), { ...NONE, ...share }).then(() => 'gone', (error: unknown) => `${(error as { kind: string }).kind} ${(error as { code: string }).code}: ${(error as Error).message}`)
const days = (connection = 'crm') => w.inArea((tx) => listConnectionDays(tx, connection, '2000-01-01'))
const troubles = async () => (await w.inArea((tx) => listTroubles(tx, { withNoted: true }))).map(({ code, about, message }) => [code, about.connection, message])
const LIMIT = 'not_sent day_used_up: The system "crm" was not called: the Runtime may make 10 calls there on one day, and has made them today.'

describe('a limit for a day', () => {
  test('holds over all programs, to the call, and begins anew at midnight on the clock of the area', async () => {
    const programs = [program(), program(), program()]
    const went = await Promise.all(Array.from({ length: 24 }, (_, index) => asked(programs[index % 3]!, { perDay: 10 })))
    expect([went.filter((one) => one === 'gone').length, new Set(went)]).toEqual([10, new Set(['gone', LIMIT])])
    expect(await days()).toMatchObject([{ calls: 10, said: null }])
    // 23:30 there, and then 00:30
    w.clock.forward(13.5 * HOUR)
    expect(await asked(programs[0]!, { perDay: 10 })).toBe(LIMIT)
    w.clock.forward(HOUR)
    expect(await asked(programs[0]!, { perDay: 10 })).toBe('gone')
    expect((await days()).map(({ calls }) => calls)).toEqual([1, 10])
  })

  test('somebody allows more, or less: it holds from the next call on', async () => {
    const one = program()
    for (let index = 0; index < 10; index++) expect(await asked(one, { perDay: 10 })).toBe('gone')
    expect(await asked(one, { perDay: 10 })).toBe(LIMIT)
    const codes = async () => (await troubles()).map(([code]) => code)
    expect(await codes()).toEqual([SHARE_TROUBLE])
    // what the operators read goes with it: nearly used up, and then not even that
    expect(await asked(one, { perDay: 12 })).toBe('gone')
    expect(await codes()).toEqual([NEARLY_TROUBLE])
    expect(await asked(one, { perDay: 100 })).toBe('gone')
    expect(await codes()).toEqual([])
    expect(await asked(one, { perDay: 5 })).toContain('may make 5 calls there')
    expect(await asked(one, NONE)).toBe('gone')
  })

  test('a look whether something has happened, and what a person tries, always goes, and is counted', async () => {
    const one = program()
    for (let index = 0; index < 10; index++) await asked(one, { perDay: 10 })
    expect(await asked(one, { perDay: 10 }, { isNeeded: true })).toBe('gone')
    expect(await asked(one, { perDay: 10 })).toBe(LIMIT)
    expect(await days()).toMatchObject([{ calls: 11 }])
  })

  test('the operators hear of it at 80 %, and then once that it is used up; the next day it is gone', async () => {
    const [one, other] = [program(), program()]
    for (let index = 0; index < 7; index++) await asked(one, { perDay: 10 })
    expect(await troubles()).toEqual([])
    await asked(other, { perDay: 10 })
    expect(await troubles()).toEqual([[NEARLY_TROUBLE, 'crm', expect.stringMatching(/^The Runtime has made 8 of the 10 calls that it may make through the connection "crm" today\./)]])
    for (let index = 0; index < 5; index++) await asked(index % 2 ? one : other, { perDay: 10 })
    expect(await troubles()).toEqual([[SHARE_TROUBLE, 'crm', expect.stringMatching(/^The Runtime has made the 10 calls that it may make .* on one day\. Runs that need it wait/)]])
    w.clock.forward(24 * HOUR)
    // a program that has never seen the limit takes it away too
    expect(await asked(program(), { perDay: 10 })).toBe('gone')
    expect(await troubles()).toEqual([])
  })

  test('each connection and each area has its own', async () => {
    const one = program()
    for (let index = 0; index < 3; index++) await asked(one, { perDay: 3 })
    expect([await asked(one, { perDay: 3 }, { connection: 'shop' }), await asked(one, { perDay: 3 }, { areaId: 'sales' })]).toEqual(['gone', 'gone'])
  })
})

describe('what the others need', () => {
  const said = (one: DayCalls, used: number) => one.said({ areaId: 'finance', connection: 'crm' }, { used, all: 1_000 })

  test('the last tenth of the calls stays for them, as soon as the system says that the rest is used', async () => {
    const one = program()
    expect(await asked(one, { keptForOthers: 10 })).toBe('gone')
    said(one, 899)
    expect(await asked(one, { keptForOthers: 10 })).toBe('gone')
    said(one, 900)
    expect(await asked(one, { keptForOthers: 10 })).toBe('not_sent day_used_up: The system "crm" was not called: the company has used 90 % of the calls that it takes in a day, and the last 10 % stay for the other programs of the company.')
    expect(await asked(one, { keptForOthers: 10 }, { isNeeded: true })).toBe('gone')
    expect(await troubles()).toEqual([[SHARE_TROUBLE, 'crm', expect.stringContaining('The company has used 90 % of the 1,000 calls')]])
    // somebody leaves less to them, or nothing
    expect([await asked(one, { keptForOthers: 5 }), await asked(one, { keptForOthers: 0 }), await asked(one, NONE)]).toEqual(Array(3).fill('gone'))
    expect(await troubles()).toEqual([])
  })

  test('one call in ten minutes finds out whether there are calls again, also after a restart', async () => {
    const one = program()
    await asked(one, NONE)
    said(one, 950)
    await one.write()
    const next = program()
    expect(await asked(next, { keptForOthers: 10 })).toStartWith('not_sent')
    w.clock.forward(10 * MINUTE)
    expect([await asked(next, { keptForOthers: 10 }), await asked(next, { keptForOthers: 10 })]).toEqual(['gone', expect.stringContaining('not_sent')])
    // the system has a new day
    said(next, 3)
    expect(await asked(next, { keptForOthers: 10 })).toBe('gone')
    expect(await troubles()).toEqual([])
  })
})

describe('the numbers of a day', () => {
  test('are written for each workflow, by all programs together, and a limit counts no call twice', async () => {
    const runId = await w.people.newRun()
    const [one, other] = [program(), program()]
    for (let index = 0; index < 5; index++) await asked(one, NONE, { runId })
    for (let index = 0; index < 3; index++) await asked(other, { perDay: 100 }, { runId })
    await asked(other, NONE)
    await Promise.all([one.write(), other.write()])
    const [today, ...more] = await days()
    expect([today, more]).toEqual([{ day: expect.any(String), calls: 9, said: null }, []])
    const uses = await w.inArea((tx) => listConnectionUsesOfDay(tx, { connection: 'crm', day: today!.day, limit: 10 }))
    expect(uses).toEqual([{ package: expect.any(String), workflow: expect.any(String), calls: 8 }, { package: null, workflow: null, calls: 1 }])
    // nothing is left to write
    await one.write()
    expect((await days())[0]!.calls).toBe(9)
  })

  test('the database is away for a moment: the call goes on, and only these numbers are lost', async () => {
    let isAway = false
    const inArea: typeof w.t.store.inArea = (area, work, name) => (isAway && name === 'connection_days.note' ? Promise.reject(new Error('away')) : w.t.store.inArea(area, work, name))
    const one = new DayCalls({ store: { inArea }, clock: w.clock, log: { warn: (event, details) => void warnings.push(`${event} ${String(details.why)}`) } })
    expect(await asked(one, NONE)).toBe('gone')
    isAway = true
    await one.write()
    expect(warnings).toEqual(['connection_calls_not_noted Error'])
    isAway = false
    expect(await asked(one, NONE)).toBe('gone')
    await one.write()
    expect(await days()).toMatchObject([{ calls: 1 }])
  })
})
