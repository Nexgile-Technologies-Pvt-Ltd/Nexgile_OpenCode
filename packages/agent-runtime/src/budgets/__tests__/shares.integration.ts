/**
 * Limits of a unit that Studio divides between several Runtimes (BLD-10, docs/agents/units.md#limits-over-several-runtimes), in one Runtime with two areas,
 * with the real tables, the real starts and the real keeper. The test says what Studio would say, moves the clock, and writes what a model has used.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { StudioLinkShare } from '@nexgile/agent-spec/studio-link'
import type { JsonObject, RunEvent, RunScope } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { listAreaEvents, listTroubles, putStudioShares } from '../../store/index.ts'
import type { StartResult } from '../../triggers/index.ts'
import { KEYS, StartsWorld, type TestArea } from '../../triggers/__tests__/world.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import type { BudgetSeen, UnitLimit } from '../index.ts'
import { spending } from '../testing/index.ts'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const LINK = 'made-up-key'.padEnd(43, 'x')
const ID = 'company-own-day-tokens'
const NAME = `studio:${ID}`

let world: StartsWorld
let north: TestArea
let south: TestArea
let record: StoredRunRecord
beforeAll(async () => {
  world = await StartsWorld.open()
  await world.sql`insert into studio_link (runtime_id, name, organization, public_key, private_key, key_id, paired_by, paired_at) values ('r1', 'North', 'Acme', ${LINK}, 'x', 'k', 'test', now())`
})
afterAll(() => world?.drop())
beforeEach(() => open())
afterEach(async () => {
  await world.sql`update starts set given_at = now() where given_at is null`
})
/** Monday, the 4th of January 2027, 9:00 in Berlin. Both areas belong to one Runtime. */
async function open(start = '2027-01-04T08:00:00Z'): Promise<void> {
  const clock = new ManualClock(start)
  north = await world.area(clock)
  south = await world.area(clock)
  north.together.push(south.id)
  south.together.push(north.id)
  record = new StoredRunRecord({ store: world.t.store, clock, keys: KEYS })
  await world.sql`update studio_link set shares = '{}', heard_at = null`
  for (const area of [north, south]) await area.activate(spending({ tokens: '1000', money: '1.00' }))
}

const limit = (tokens: number, more: Partial<UnitLimit> = {}): UnitLimit => ({ for: 'unit', unit: 'Sales', packages: null, per: 'day', tokens, atEnd: 'wait', asks: 'calls', shared: ID, timeZone: 'Europe/Berlin', ...more })
const holds = (budget: UnitLimit): void => {
  north.budgets = south.budgets = { [NAME]: budget }
}
/** Studio says this. `isNow`: it was heard in this moment. */
async function told(share: Partial<StudioLinkShare>, { isNow = false } = {}): Promise<void> {
  await world.t.store.asAdministrator((tx) => putStudioShares(tx, LINK, [{ id: ID, number: 1, share: 0, most: share.share ?? 0, elsewhere: 0, runtimes: 2, ...share }]))
  await world.sql`update studio_link set heard_at = ${isNow ? north.clock.now() : null}`
}

let events = 0
async function spend(area: TestArea, runId: string, tokens: number, costUsd: string | null = null): Promise<void> {
  const [{ caseId, digest }] = (await world.sql`select r.case_id as "caseId", l.digest from runs r join releases l on l.id = r.release_id where r.id = ${runId} and r.area_id = ${area.id}`) as [{ caseId: string; digest: string }]
  const scope: RunScope = { areaId: area.id, runId, caseId, releaseDigest: digest }
  const event: RunEvent = { type: 'model.called', v: 1, step: 'ask-1', role: 'main', model: { connection: 'house', model: 'a', version: null }, usage: { input: tokens, output: 0, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd, failure: null }
  await record.append({ scope, actor: { kind: 'agent', id: 'clerk' }, eventKey: `call ${events++}`, event })
}
const order = (n: number | string): JsonObject => ({ order: `A-${n}` })
async function used(area: TestArea, tokens: number, costUsd: string | null = null): Promise<string> {
  const run = await area.started(order(events))
  await spend(area, run, tokens, costUsd)
  await area.end(run)
  return run
}
const seen = async (area = north): Promise<BudgetSeen> => (await area.program.budgets.list(area.id))!.budgets.find(({ id }) => id === NAME)!.all!
const settle = async (): Promise<void> => {
  for (const area of [north, south]) {
    await area.program.keeper.round()
    await area.program.keeper.idle()
  }
}
const given = (area: TestArea): string[] => area.program.given.map(({ scope }) => scope.runId)
const said = (result: StartResult): string => (result.kind === 'refused' ? `${result.reason}: ${result.message}` : 'started')

describe('one share for all areas of a Runtime', () => {
  test('what one area uses is gone for the other one too, and more of it lets in who waits, wherever they are', async () => {
    holds(limit(10_000))
    await told({ share: 3000, elsewhere: 2500 })
    await used(north, 2000)
    // a run may use 1000, which is what is left of the share
    const first = await south.started(order('first'))
    await settle()
    expect(given(south)).toEqual([first])
    const waits = await north.started(order('waits'))
    await settle()
    expect(given(north)).not.toContain(waits)
    await spend(south, first, 1000)
    await south.end(first)
    await settle()
    expect(given(north)).not.toContain(waits)
    expect(await seen()).toMatchObject({ limit: '10000', used: '5500', isFull: true, hasNothingFree: true, waiting: 1, share: { limit: '3000', used: '3000', runtimes: 2, grows: false } })
    expect((await seen()).used).toBe((await seen(south)).used)
    // Studio had room for more
    await told({ share: 6000, number: 2, elsewhere: 2500 })
    await settle()
    expect(given(north)).toContain(waits)
  })

  test('a late word does not take the place of a newer one, and a limit that is gone takes its share along', async () => {
    holds(limit(10_000))
    await told({ share: 3000, number: 5 })
    await told({ share: 9000, number: 4 })
    expect((await seen()).share).toMatchObject({ limit: '3000' })
    await world.t.store.asAdministrator((tx) => putStudioShares(tx, LINK, []))
    const [{ shares }] = (await world.sql`select shares from studio_link`) as [{ shares: object }]
    expect(shares).toEqual({})
    // a limit whose share nobody has told holds everything back
    expect(await seen()).toMatchObject({ share: { limit: '0' }, isFull: true })
  })

  test('what was given for a time is over at its moment also when Studio is away, and each Runtime gives back its part of it', async () => {
    holds(limit(10_000, { more: { amount: '4000', until: '2027-01-04T08:30:00.000Z' } }))
    await told({ share: 5000 })
    await used(north, 3000)
    expect(await seen()).toMatchObject({ limit: '10000', used: '3000', isFull: false, share: { limit: '5000' } })
    await north.clock.advance(30 * MINUTE)
    // 6,000 of 10,000 are left, so of its 5,000 this one has 3,000. Studio still counts with 5,000 until it has heard of another share
    expect(await seen()).toMatchObject({ limit: '6000', used: '3000', isFull: true, share: { limit: '3000' } })
    expect(await north.program.budgets.limitsNow()).toMatchObject([{ number: 1, share: 5000 }])
    const waits = await south.started(order('after'))
    await settle()
    expect(given(south)).not.toContain(waits)
  })

  test('starts and calls of both areas at once never go beyond the share together', async () => {
    holds(limit(100, { tokens: undefined, runs: 100 }))
    await told({ share: 7 })
    const starts = await Promise.all(Array.from({ length: 24 }, (_, n) => (n % 2 ? north : south).start(order(`at-once-${n}`))))
    expect(starts.every(({ kind }) => kind === 'started')).toBe(true)
    await settle()
    expect(given(north).length + given(south).length).toBe(7)
    // the same for calls that are on their way
    holds(limit(10_000))
    await told({ share: 2000, number: 2 })
    const [a, b] = [given(north)[0]!, given(south)[0]!]
    const asked = await Promise.all(Array.from({ length: 40 }, (_, n) => {
      const [area, runId] = n % 2 ? [north, a] as const : [south, b] as const
      return area.program.budgets.askCall({ areaId: area.id, runId, step: `ask-${n}`, agentId: 'clerk', callKey: `call-${n}`, place: `ask-${n}`, most: { usd: null, tokens: 300 }, lastsMs: HOUR, hasWaited: false })
    }))
    // the seventh begins while there is something left, as each one does
    expect(asked.filter(({ kind }) => kind === 'goes')).toHaveLength(7)
    expect(north.shorts.length + south.shorts.length).toBeGreaterThan(0)
    expect(await north.program.budgets.limitsNow()).toMatchObject([{ id: ID, number: 2, share: 2000, used: 2100, until: '2027-01-04T23:00:00.000Z' }])
  })
})

describe('at the end of the share', () => {
  test('others do not need theirs: a start that would be refused waits a moment, and one whose asker sits there is refused with that sentence', async () => {
    holds(limit(10_000, { atEnd: 'refuse' }))
    await told({ share: 1000, most: 8000 }, { isNow: true })
    await used(north, 1000)
    const waits = await north.start(order('waits'))
    expect(waits).toMatchObject({ kind: 'started' })
    expect((await seen())).toMatchObject({ isFull: false, waiting: 1, share: { grows: true } })
    const [row] = (await world.sql`select waits from budget_runs where area_id = ${north.id} and waits_budget is not null`) as [{ waits: { until: string; share: object } }]
    expect(row.waits).toMatchObject({ limit: '1000', share: { of: '10000', runtimes: 2, grows: true }, until: '2027-01-04T08:00:10.000Z' })
    // Studio is away now: what is left somewhere else helps nobody here
    await told({ share: 1000, most: 8000 })
    expect(said(await south.start(order('refused')))).toBe('budget_over: The share of this Runtime in the budget of "Sales" in Studio for today is used up. New runs can begin on 2027-01-05 at 00:00 (Europe/Berlin), or when somebody gives it more in Studio.')
    // all of it is used: nobody speaks of shares
    await told({ share: 1000, most: 1000, elsewhere: 9000, number: 2 }, { isNow: true })
    expect(said(await south.start(order('all')))).toBe('budget_over: The budget of "Sales" in Studio for today is used up. New runs can begin on 2027-01-05 at 00:00 (Europe/Berlin), or when somebody gives it more in Studio.')
  })

  test('another Runtime does not answer, so the larger share does not come: after 20 seconds that is a no, and a while later somebody tries again', async () => {
    holds(limit(10_000, { atEnd: 'refuse' }))
    await told({ share: 1000, most: 8000 }, { isNow: true })
    await used(north, 1000)
    expect(await north.start(order('first'))).toMatchObject({ kind: 'started' })
    await north.clock.advance(19_000)
    await told({ share: 1000, most: 8000 }, { isNow: true })
    expect(await north.start(order('second'))).toMatchObject({ kind: 'started' })
    await north.clock.advance(1_000)
    expect(said(await north.start(order('third')))).toContain('The share of this Runtime in the budget of "Sales" in Studio for today is used up.')
    expect((await seen())).toMatchObject({ isFull: true, share: { grows: false } })
    // those that stand in the line read it too, with the moment when a new day begins
    const inLine = async () => (await world.sql`select waits -> 'share' ->> 'grows' as grows, waits ->> 'until' as until from budget_runs where area_id = ${north.id} and waits_budget is not null`).map(({ grows, until }: { grows: string | null; until: string }) => [grows, until])
    expect(await inLine()).toEqual([['true', '2027-01-04T08:00:10.000Z'], ['true', '2027-01-04T08:00:29.000Z']])
    await settle()
    expect(await inLine()).toEqual([[null, '2027-01-04T23:00:00.000Z'], [null, '2027-01-04T23:00:00.000Z']])
    // another share: there is hope again
    await told({ share: 900, most: 8000, number: 2 }, { isNow: true })
    expect(await north.start(order('fourth'))).toMatchObject({ kind: 'started' })
    await north.clock.advance(20_000)
    await told({ share: 900, most: 8000, number: 2 }, { isNow: true })
    expect(await north.start(order('fifth'))).toMatchObject({ kind: 'refused' })
    await north.clock.advance(70_000)
    await told({ share: 900, most: 8000, number: 2 }, { isNow: true })
    expect(await north.start(order('sixth'))).toMatchObject({ kind: 'started' })
  })

  test('zero closes with its sentence, whatever the share says', async () => {
    holds(limit(0, { atEnd: 'refuse', says: 'Sales is closed until the audit is over.' }))
    await told({ share: 0 })
    expect(said(await north.start(order('closed')))).toBe('budget_over: The budget of "Sales" in Studio for today is closed. Sales is closed until the audit is over.')
  })

  test('one that only tells holds nobody back, and is told by the whole and not by the share', async () => {
    holds(limit(10_000, { atEnd: 'warn' }))
    await told({ share: 1000, elsewhere: 3000 })
    await used(north, 1900)
    await used(south, 200)
    expect(given(north).length + given(south).length).toBe(2)
    // 5100 of 10000
    expect(await north.program.budgets.round(north.id)).toMatchObject([{ mark: '50', limit: '10000', used: '5100' }])
    expect(await north.inArea((tx) => listTroubles(tx))).toEqual([])
    await told({ share: 1000, elsewhere: 6000, number: 2 })
    expect((await north.program.budgets.round(north.id)).map(({ mark }) => mark)).toEqual(['80'])
    expect((await north.inArea((tx) => listTroubles(tx))).map(({ message }) => message)).toEqual(['The budget of "Sales" in Studio for today (10000 tokens): at least 80 % is used.'])
  })

  test('nobody gives more here, and the record of the area says once a day that it held somebody back', async () => {
    holds(limit(10_000))
    await told({ share: 1000 })
    await used(north, 1000)
    await north.start(order('one'))
    await north.start(order('two'))
    expect(await north.program.budgets.giveMore(north.id, { id: 'x', budget: NAME, amount: '1000', reason: 'More', by: { id: 'olga' } })).toEqual({ kind: 'refused', why: 'of_unit' })
    const events = (await north.inArea((tx) => listAreaEvents(tx, { limit: 50 }))).filter(({ type }) => type === 'budget.stopped')
    expect(events).toHaveLength(1)
    expect(events[0]!.details).toMatchObject({ budget: NAME, unit: 'Sales', limit: '1000', share: { of: '10000', runtimes: 2 } })
  })
})

describe('the time of a limit', () => {
  test('is that of its own time zone, whatever the area has', async () => {
    // 9:00 in Berlin is 13:30 in Kolkata, where the day ends at 19:30 of Berlin
    holds(limit(1000, { timeZone: 'Asia/Kolkata' }))
    await told({ share: 1000 })
    await used(north, 1000)
    expect(await seen()).toMatchObject({ isFull: true, roomAt: new Date('2027-01-04T18:30:00Z') })
    await north.clock.advance(10 * HOUR + 30 * MINUTE - SECOND)
    expect(await seen()).toMatchObject({ isFull: true })
    await north.clock.advance(SECOND)
    expect(await seen()).toMatchObject({ used: '0', isFull: false })
  })

  test('a month there counts from its first minute, also what was used before anybody had a limit', async () => {
    await open('2027-01-31T18:20:00Z')
    // ten minutes before the month begins in Kolkata, in its first minutes, and three weeks later
    await used(north, 100)
    await north.clock.advance(12 * MINUTE)
    await used(north, 20)
    await used(south, 3)
    await north.clock.advance(22 * DAY)
    await used(south, 4000)
    holds(limit(100_000, { per: 'month', timeZone: 'Asia/Kolkata' }))
    await told({ share: 50_000 })
    expect((await seen()).share).toMatchObject({ used: '4023' })
    // the next days delete what nobody needs any more
    for (let day = 0; day < 4; day++) {
      await north.clock.advance(DAY)
      for (const area of [north, south]) await area.program.budgets.round(area.id)
    }
    expect((await seen(south)).share).toMatchObject({ used: '4023' })
    // the month ends on the last day of February at 18:30 of UTC
    await north.clock.advance(new Date('2027-02-28T18:29:59Z').getTime() - north.clock.now().getTime())
    expect((await seen()).share).toMatchObject({ used: '4023' })
    await north.clock.advance(SECOND)
    expect((await seen()).share).toMatchObject({ used: '0' })
  })

  test('one that rolls gives the room back when the old use leaves it, in both areas', async () => {
    holds(limit(1000, { per: 'any_24_hours', timeZone: null }))
    await told({ share: 1000 })
    await used(south, 700)
    await north.clock.advance(HOUR)
    await used(north, 300)
    expect(await seen()).toMatchObject({ isFull: true, roomAt: new Date('2027-01-05T08:00:01Z') })
    expect(await north.program.budgets.limitsNow()).toMatchObject([{ used: 1000, until: null }])
    await north.clock.advance(23 * HOUR + SECOND)
    expect(await seen()).toMatchObject({ used: '300', isFull: false, roomAt: null })
  })
})

describe('what Studio hears', () => {
  test('what is used, what is set aside and what the line needs, in whole numbers', async () => {
    holds(limit(0, { tokens: undefined, money: '5.00' }))
    await told({ share: 2_000_000 })
    await used(north, 10, '0.1234567')
    await south.started(order('at-work'))
    await settle()
    // each run may use a dollar: one is at work, and one waits for it
    const waits = await north.started(order('waits'))
    await settle()
    expect(given(north)).not.toContain(waits)
    expect(await south.program.budgets.limitsNow()).toEqual([{ id: ID, number: 1, share: 2_000_000, used: 123_457, wants: 2_123_457, until: '2027-01-04T23:00:00.000Z' }])
  })
  test('nothing where no limit is divided', async () => {
    north.budgets = { day: { for: 'area', per: 'day', money: '1.00', atEnd: 'wait' } }
    expect(await north.program.budgets.limitsNow()).toEqual([])
  })
})
