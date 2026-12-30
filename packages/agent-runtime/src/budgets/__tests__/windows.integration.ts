/** Budgets for an hour and for windows that roll (BLD-10), with the real tables, the real starts and the real keeper. The test moves the clock, and writes into the record what a model has cost. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject, RunEvent, RunScope } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { listAreaEvents, listTroubles } from '../../store/index.ts'
import type { StartResult } from '../../triggers/index.ts'
import { KEYS, StartsWorld, type TestArea } from '../../triggers/__tests__/world.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import type { Budget, BudgetPer, BudgetSeen } from '../index.ts'
import { spending } from '../testing/index.ts'

const SECOND = 1_000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
const MIA = { by: { kind: 'person', id: 'mia' } } as const
const KEY = { by: { kind: 'api', id: 'shop-key' } } as const
const OLGA = { id: 'olga' }

let world: StartsWorld
let area: TestArea
let record: StoredRunRecord
beforeAll(async () => {
  world = await StartsWorld.open()
  await world.sql`insert into people (id, issuer, subject, name, created_at) values ('mia', 'test', 'mia', 'Mia', now()), ('tom', 'test', 'tom', 'Tom', now()), ('olga', 'test', 'olga', 'Olga', now()) on conflict do nothing`
})
afterAll(() => world?.drop())
beforeEach(() => open())
afterEach(async () => {
  await world.sql`update starts set given_at = now() where given_at is null`
})
/** Monday, the 4th of January 2027, 9:00 in Berlin. */
async function open(start?: string): Promise<void> {
  area = await world.area(start === undefined ? undefined : new ManualClock(start))
  record = new StoredRunRecord({ store: world.t.store, clock: area.clock, keys: KEYS })
}

let events = 0
async function spend(runId: string, costUsd: string | null, { agent = 'clerk', input = 1_000, output = 0 } = {}): Promise<void> {
  const [{ caseId, digest }] = (await world.sql`select r.case_id as "caseId", l.digest from runs r join releases l on l.id = r.release_id where r.id = ${runId}`) as [{ caseId: string; digest: string }]
  const scope: RunScope = { areaId: area.id, runId, caseId, releaseDigest: digest }
  const event: RunEvent = { type: 'model.called', v: 1, step: 'ask-1', role: 'main', model: { connection: 'house', model: 'a', version: null }, usage: { input, output, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd, failure: null }
  await record.append({ scope, actor: { kind: 'agent', id: agent }, eventKey: `call ${events++}`, event })
}
const given = (): string[] => area.program.given.map(({ scope }) => scope.runId)
const seen = async (id: string): Promise<BudgetSeen> => {
  const { all, each } = (await area.program.budgets.list(area.id))!.budgets.find((one) => one.id === id)!
  return all ?? each!.those[0]!
}
const said = (result: StartResult): string => (result.kind === 'refused' ? `${result.reason}: ${result.message}` : 'started')
const order = (n: number | string): JsonObject => ({ order: `A-${n}` })
const settle = async (): Promise<void> => {
  await area.program.keeper.round()
  await area.program.keeper.idle()
}
/** A run that begins and is over at once, with what it has used. */
async function used(n: number | string, usd: string, more: Parameters<TestArea['started']>[1] = {}): Promise<string> {
  const run = await area.started(order(n), more)
  await spend(run, usd)
  await area.end(run)
  return run
}

describe('an hour', () => {
  test('holds until the next one begins, on the clock of the area', async () => {
    await area.activate(spending({ money: '0.50' }))
    area.budgets = { hour: { for: 'area', per: 'hour', money: '1.00', atEnd: 'wait' } }
    await area.clock.advance(20 * MINUTE)
    await used(1, '0.50')
    await used(2, '0.50')
    const later = await area.started(order(3))
    await settle()
    expect(given()).toHaveLength(2)
    expect(await seen('hour')).toMatchObject({ used: '1', isFull: true, waiting: 1, roomAt: new Date('2027-01-04T09:00:00Z') })
    await area.clock.advance(40 * MINUTE - SECOND)
    await settle()
    expect(given()).toHaveLength(2)
    await area.clock.advance(SECOND)
    await settle()
    expect(given().at(-1)).toBe(later)
    expect(await seen('hour')).toMatchObject({ used: '0', isFull: false, waiting: 0, roomAt: null })
  })

  test('stops a loop of a program inside the hour, and tells it when to come again', async () => {
    await area.activate(spending())
    area.budgets = { shop: { for: 'access_key', per: 'hour', runs: 3, atEnd: 'refuse' } }
    const answers: StartResult[] = []
    for (let n = 0; n < 10; n++) {
      answers.push(await area.start(order(n), KEY))
      await area.clock.advance(MINUTE)
    }
    expect(answers.map(({ kind }) => kind)).toEqual(['started', 'started', 'started', ...Array(7).fill('refused')])
    // what is left after each one that began
    expect(answers.slice(0, 3).map((one) => one.kind === 'started' && one.own)).toEqual([{ what: 'runs', limit: 3, left: 2, seconds: 3600 }, { what: 'runs', limit: 3, left: 1, seconds: 3540 }, { what: 'runs', limit: 3, left: 0, seconds: 3480 }])
    expect(said(answers[3]!)).toBe('budget_over: The budget of this access key for this hour is used up. New runs can begin on 2027-01-04 at 10:00 (Europe/Berlin), or when an administrator gives more. Its limit is 3 runs.')
    expect(answers[3]).toMatchObject({ stop: { own: { what: 'runs', limit: 3, left: 0 }, seconds: 57 * 60, until: '2027-01-04T09:00:00.000Z' } })
    // another key has its own part, and a person none
    expect([said(await area.start(order(20), { by: { kind: 'api', id: 'other-key' } })), said(await area.start(order(21), MIA))]).toEqual(['started', 'started'])
    await area.clock.advance(50 * MINUTE)
    expect(said(await area.start(order(22), KEY))).toBe('started')
  })

  test('on the two days on which the clocks change: the hour that is there twice is two hours, and the one that is not there none', async () => {
    // 25 October 2026: 02:30 comes twice in Berlin
    await open('2026-10-25T00:30:00Z')
    area.isForTests = true
    await area.activate(spending())
    area.budgets = { hour: { for: 'area', per: 'hour', runs: 1, atEnd: 'refuse' }, day: { for: 'area', per: 'day', runs: 30, atEnd: 'refuse' } }
    const kinds: string[] = []
    for (let half = 0; half < 6; half++) {
      kinds.push(`${area.clock.now().toISOString().slice(11, 16)} ${(await area.start(order(half))).kind}`)
      await area.clock.advance(30 * MINUTE)
    }
    expect(kinds).toEqual(['00:30 started', '01:00 started', '01:30 refused', '02:00 started', '02:30 refused', '03:00 started'])
    expect((await seen('day')).used).toBe('4')
  })
})

describe('a window that rolls', () => {
  test('gives room back bit by bit, exactly when each use leaves it', async () => {
    await area.activate(spending())
    area.budgets = { any: { for: 'area', per: 'any_60_minutes', runs: 3, atEnd: 'wait' } }
    // 9:00:00, 9:10:00 and 9:25:30
    for (const after of [0, 10 * MINUTE, 15 * MINUTE + 30 * SECOND]) {
      await area.clock.advance(after)
      await area.end(await area.started(order(`old-${after}`)))
    }
    const later: string[] = []
    for (let n = 0; n < 4; n++) {
      later.push(await area.started(order(n)))
      await area.clock.advance(1)
    }
    await settle()
    expect(given()).toHaveLength(3)
    expect(await seen('any')).toMatchObject({ used: '3', isFull: true, waiting: 4, roomAt: new Date('2027-01-04T09:00:01Z') })
    const begins = async (at: string): Promise<number> => {
      await area.clock.advance(new Date(`2027-01-04T${at}Z`).getTime() - area.clock.now().getTime())
      await settle()
      return given().length - 3
    }
    // a second leaves when all of it is an hour old
    expect([await begins('09:00:00'), await begins('09:00:00.999'), await begins('09:00:01')]).toEqual([0, 0, 1])
    expect([await begins('09:10:00'), await begins('09:10:01')]).toEqual([1, 2])
    expect([await begins('09:25:30'), await begins('09:25:31')]).toEqual([2, 3])
    // and the first of those that waited is now itself the oldest use
    expect([await begins('10:00:01'), await begins('10:00:02')]).toEqual([3, 4])
    expect(given().slice(3)).toEqual(later)
  })

  test('says when there is room again: when enough has left, and not when all has', async () => {
    await area.activate(spending({ money: '0.10' }))
    area.budgets = { any: { for: 'area', per: 'any_24_hours', money: '1.00', atEnd: 'wait' } }
    for (const [n, usd] of ['0.05', '0.25', '0.90'].entries()) {
      await used(n, usd)
      await area.clock.advance(2 * HOUR)
    }
    // 1.20 is used: 0.05 and 0.25 have to leave before there is anything
    const one = await seen('any')
    expect([one.used, one.roomAt]).toEqual(['1.2', new Date('2027-01-05T10:00:01Z')])
  })

  test('counts what was used before the budget was made, from the record', async () => {
    await area.activate(spending({ money: '0.10' }))
    area.budgets = { month: { for: 'area', per: 'month', money: '100', atEnd: 'warn' } }
    await used('a', '0.30', MIA)
    await area.clock.advance(30 * MINUTE)
    await used('b', '0.40', MIA)
    await area.clock.advance(20 * MINUTE)
    area.budgets = { any: { for: 'area', per: 'any_60_minutes', money: '1.00', atEnd: 'wait' }, mia: { for: 'person', per: 'any_60_minutes', runs: 10, atEnd: 'wait' }, seven: { for: 'package', package: 'orders', per: 'any_7_days', tokens: 5_000, atEnd: 'wait' } }
    expect([await seen('any'), await seen('mia'), await seen('seven')].map(({ used: sum }) => sum)).toEqual(['0.7', '2', '2000'])
    await area.clock.advance(11 * MINUTE)
    expect([await seen('any'), await seen('mia'), await seen('seven')].map(({ used: sum }) => sum)).toEqual(['0.4', '1', '2000'])
  })

  test('knows a run that began before the area had any budget, and counts nothing twice', async () => {
    await area.activate(spending({ money: '0.10' }))
    const run = await area.started(order(1), MIA)
    await spend(run, '0.30')
    await area.clock.advance(MINUTE)
    area.budgets = { any: { for: 'area', per: 'any_60_minutes', runs: 10, atEnd: 'wait' }, usd: { for: 'area', per: 'any_60_minutes', money: '10', atEnd: 'wait' } }
    expect([(await seen('any')).used, (await seen('usd')).used]).toEqual(['1', '0.3'])
    await spend(run, '0.20')
    await used(2, '0.10')
    expect([(await seen('any')).used, (await seen('usd')).used]).toEqual(['2', '0.6'])
  })
})

describe('a played week', () => {
  /** The sums of the same window, from the record itself. */
  const real = async (since: Date, until: Date): Promise<{ usd: number; tokens: number; runs: number }> => {
    const [row] = (await world.sql`
      select coalesce(sum((details ->> 'costUsd')::numeric), 0)::float8 as usd, coalesce(sum((details #>> '{usage,input}')::bigint + (details #>> '{usage,output}')::bigint), 0)::int as tokens,
        (select count(*)::int from starts where area_id = ${area.id} and begun_at > ${since} and begun_at <= ${until}) as runs
      from run_events where area_id = ${area.id} and type = 'model.called' and at > ${since} and at <= ${until}`) as [{ usd: number; tokens: number; runs: number }]
    return row
  }

  test('with the change of the clocks in it: every window has to the token and to the cent what stands in the record', async () => {
    // Wednesday, the 24th of March 2027. On Sunday the clocks go from 2 to 3
    await open('2027-03-24T10:17:23Z')
    area.isForTests = true
    await area.activate(spending({ money: '0.01' }))
    const pers: BudgetPer[] = ['hour', 'day', 'week', 'month', 'any_60_minutes', 'any_24_hours', 'any_7_days']
    area.budgets = Object.fromEntries(pers.flatMap((per) => ([['money', { money: '900000' }], ['tokens', { tokens: 1_000_000_000 }], ['runs', { runs: 1_000_000 }]] as const).map(([what, limit]) => [`${per.replaceAll('_', '-')}-${what}`, { for: 'area', per, ...limit, atEnd: 'wait' } as Budget])))
    // the same numbers each time
    let seed = 20270324
    const random = (): number => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648)
    const LENGTH: Partial<Record<BudgetPer, number>> = { any_60_minutes: HOUR, any_24_hours: DAY, any_7_days: 7 * DAY }
    let [usdOff, tokensOff, runsOff, looks] = [0, 0, 0, 0]
    for (let n = 0; n < 260; n++) {
      const run = await area.started(order(n), n % 3 === 0 ? MIA : {})
      for (let call = 0; call < Math.floor(random() * 3); call++) {
        await spend(run, (random() * 2).toFixed(6), { input: Math.floor(random() * 9000), output: Math.floor(random() * 900) })
        await area.clock.advance(Math.floor(random() * 90 * SECOND))
      }
      await area.end(run)
      await area.clock.advance(Math.floor(random() * 78 * MINUTE))
      if (n % 13 !== 0) continue
      looks++
      const now = area.clock.now()
      for (const { id, budget, window, all } of (await area.program.budgets.list(area.id))!.budgets) {
        const length = LENGTH[budget.per]
        // a window that rolls holds whole seconds: one is in it until all of it is over
        const since = length === undefined ? new Date(window.start.getTime() - 1) : new Date(Math.floor((now.getTime() - length) / SECOND) * SECOND - 1)
        const should = await real(since, now)
        const is = Number(all!.used)
        if (id.endsWith('money')) usdOff = Math.max(usdOff, Math.abs(is - should.usd))
        else if (id.endsWith('tokens')) tokensOff = Math.max(tokensOff, Math.abs(is - should.tokens))
        else runsOff = Math.max(runsOff, Math.abs(is - should.runs))
      }
    }
    console.log(`a played week, ${looks} looks at 21 budgets: off by ${usdOff.toFixed(9)} US dollars, ${tokensOff} tokens and ${runsOff} runs`)
    expect(area.clock.now() > new Date('2027-03-31T10:17:23Z')).toBe(true)
    expect(usdOff).toBeLessThan(0.000001)
    expect([tokensOff, runsOff]).toEqual([0, 0])
  }, 120_000)
})

describe('zero', () => {
  test('closes, with the reason that people read, and no time opens it', async () => {
    await area.activate(spending())
    area.budgets = { interns: { for: 'package', package: 'orders', per: 'month', runs: 0, atEnd: 'refuse', says: 'Ask your lead for a room of your own' } }
    const refused = await area.start(order(1), MIA)
    expect(said(refused)).toBe('budget_over: The budget of the package "orders" for this month is closed. Ask your lead for a room of your own.')
    expect(refused).toMatchObject({ stop: { isClosed: true, says: 'Ask your lead for a room of your own' } })
    expect(await seen('interns')).toMatchObject({ limit: '0', used: '0', isFull: true, roomAt: null })
    // it was closed on purpose: nobody is told that it is used up
    expect(await area.program.budgets.round(area.id)).toEqual([])
    expect(await area.inArea((tx) => listTroubles(tx))).toEqual([])
    // somebody opens it for once
    expect(await area.program.budgets.giveMore(area.id, { id: 'more-1', budget: 'interns', amount: '1', reason: 'A test of the new intern', by: OLGA })).toEqual({ kind: 'given', isNew: true })
    expect([said(await area.start(order(2), MIA)), said(await area.start(order(3), MIA))]).toEqual(['started', expect.stringContaining('is used up')])
  })
})

describe('one key alone', () => {
  test('has more than each of the others, and the page has it once', async () => {
    await area.activate(spending())
    area.budgets = { each: { for: 'access_key', per: 'any_60_minutes', runs: 1, atEnd: 'refuse' }, shop: { for: 'access_key', key: 'shop-key', per: 'any_60_minutes', runs: 3, atEnd: 'refuse' } }
    const other = { by: { kind: 'api', id: 'other-key' } } as const
    const tries = async (by: typeof KEY | typeof other, from: number) => { const all: string[] = []; for (let n = from; n < from + 4; n++) all.push((await area.start(order(n), by)).kind); return all }
    expect([await tries(KEY, 1), await tries(other, 5)]).toEqual([['started', 'started', 'started', 'refused'], ['started', 'refused', 'refused', 'refused']])
    const [each, shop] = (await area.program.budgets.list(area.id))!.budgets
    expect(each).toMatchObject({ all: null, each: { count: 1, those: [{ subject: 'other-key', used: '1', isFull: true }] } })
    expect(shop).toMatchObject({ each: null, all: { subject: 'shop-key', used: '3', limit: '3', isFull: true } })
    // more for once is for the one budget, without a name
    const more = { id: 'more-shop', budget: 'shop', amount: '1', reason: 'A fair', by: OLGA, ends: new Date(area.clock.now().getTime() + HOUR) }
    expect(await area.program.budgets.giveMore(area.id, { ...more, subject: 'shop-key' })).toEqual({ kind: 'refused', why: 'no_such_budget' })
    expect(await area.program.budgets.giveMore(area.id, more)).toEqual({ kind: 'given', isNew: true })
    expect([said(await area.start(order(9), KEY)), (await area.start(order(10), KEY)).kind]).toEqual(['started', 'refused'])
    await area.program.budgets.round(area.id)
    expect((await area.inArea((tx) => listTroubles(tx))).map(({ message }) => message.split('. ')[0])).toEqual(expect.arrayContaining(['At least one access key: the budget of each access key (1 run in any 60 minutes): all of it is used', 'The budget "shop" of one access key (4 runs in any 60 minutes): all of it is used']))
  })
})

describe('one at a time', () => {
  test('beyond the limit the next one begins when the one before is over', async () => {
    await area.activate(spending())
    area.budgets = { slow: { for: 'area', per: 'any_24_hours', runs: 2, atEnd: 'slow' } }
    const runs: string[] = []
    for (let n = 0; n < 5; n++) {
      runs.push(await area.started(order(n)))
      await area.clock.advance(1)
    }
    await settle()
    expect(given()).toEqual(runs.slice(0, 2))
    for (let done = 0; done < 5; done++) {
      await area.end(runs[done]!)
      await settle()
      // the third begins when both before it are over: then none is at work
      expect(given()).toEqual(runs.slice(0, done === 0 ? 2 : Math.min(done + 2, 5)))
    }
  })
})

describe('more for once', () => {
  test('until a time, in a window that rolls and in one of the calendar', async () => {
    await area.activate(spending())
    area.budgets = { any: { for: 'area', per: 'any_60_minutes', runs: 1, atEnd: 'refuse' }, month: { for: 'area', per: 'month', runs: 50, atEnd: 'refuse' } }
    const more = (budget: string, minutes: number | undefined, id = `${budget} ${minutes}`) =>
      area.program.budgets.giveMore(area.id, { id, budget, amount: '2', reason: 'Fair in Vienna', by: OLGA, ...(minutes !== undefined && { ends: new Date(area.clock.now().getTime() + minutes * MINUTE) }) })
    expect([await more('any', undefined), await more('any', 0), await more('any', 31 * 24 * 60 + 1), await more('month', 28 * 24 * 60)]).toEqual([{ kind: 'refused', why: 'no_end' }, { kind: 'refused', why: 'wrong_end' }, { kind: 'refused', why: 'wrong_end' }, { kind: 'refused', why: 'wrong_end' }])
    expect([await more('any', 30), await more('month', 10)]).toEqual([{ kind: 'given', isNew: true }, { kind: 'given', isNew: true }])
    expect(await more('any', 30)).toEqual({ kind: 'given', isNew: false })
    expect([(await seen('any')).limit, (await seen('month')).limit]).toEqual(['3', '52'])
    expect((await seen('any')).given).toMatchObject([{ amount: '2', reason: 'Fair in Vienna', by: 'olga', endsAt: new Date('2027-01-04T08:30:00Z') }])
    for (let n = 0; n < 3; n++) expect(said(await area.start(order(n)))).toBe('started')
    expect(said(await area.start(order(4)))).toContain('is used up')
    await area.clock.advance(10 * MINUTE)
    expect([(await seen('any')).limit, (await seen('month')).limit, (await seen('month')).given]).toEqual(['3', '50', []])
    await area.clock.advance(20 * MINUTE)
    expect((await seen('any')).limit).toBe('1')
    const [event] = await area.inArea((tx) => listAreaEvents(tx, { types: ['budget.given'], limit: 5 }))
    expect(event!.details).toMatchObject({ amount: '2', reason: 'Fair in Vienna', until: expect.any(String) })
  })
})

describe('odd ones', () => {
  test('a limit that is lowered under what was used holds at once, and says when there is room by the new one', async () => {
    await area.activate(spending({ money: '0.10' }))
    area.budgets = { any: { for: 'area', per: 'any_60_minutes', money: '5', atEnd: 'wait' } }
    await used(1, '1')
    await area.clock.advance(5 * MINUTE)
    await used(2, '1')
    area.budgets = { any: { for: 'area', per: 'any_60_minutes', money: '0.50', atEnd: 'wait' } }
    const waits = await area.start(order(3))
    expect(waits).toMatchObject({ kind: 'started', waitsFor: { until: '2027-01-04T09:05:01.000Z' } })
  })

  test('two of the same length, and one of each kind: each holds by itself, and the page says which one holds', async () => {
    await area.activate(spending({ money: '0.10' }))
    area.budgets = { usd: { for: 'area', per: 'any_60_minutes', money: '9', atEnd: 'wait' }, runs: { for: 'area', per: 'any_60_minutes', runs: 2, atEnd: 'wait' }, mia: { for: 'person', per: 'any_60_minutes', runs: 1, atEnd: 'refuse' } }
    await used(1, '0.10', MIA)
    expect(said(await area.start(order(2), MIA))).toMatch(/Your budget for any 60 minutes is used up\. .* Its limit is 1 run\.$/)
    await used(3, '0.10')
    await area.started(order(4))
    const { budgets } = (await area.program.budgets.list(area.id))!
    expect(budgets.map(({ id, all, each }) => [id, (all ?? each!.those[0]!).isFull, (all ?? each!.those[0]!).waiting])).toEqual([['usd', false, 0], ['runs', true, 1], ['mia', true, 0]])
  })

  test('a call without a price counts with the one of the dearest model', async () => {
    await area.activate(spending({ money: '0.10' }))
    area.budgets = { any: { for: 'area', per: 'any_60_minutes', money: '5', atEnd: 'wait' } }
    const run = await area.started(order(1))
    // ten US dollars for a million that go in, and fifty for a million that come back
    await spend(run, null, { input: 100_000, output: 10_000 })
    expect(await seen('any')).toMatchObject({ used: '1.5', guessed: '1.5' })
  })

  test('one run that costs more than the whole limit begins alone, and the next one waits until it has left', async () => {
    await area.activate(spending({ money: '1.00' }))
    area.budgets = { any: { for: 'area', per: 'any_60_minutes', money: '0.10', atEnd: 'wait' } }
    await used(1, '0.80')
    const next = await area.started(order(2))
    await area.clock.advance(HOUR)
    await settle()
    expect(given()).toHaveLength(1)
    await area.clock.advance(SECOND)
    await settle()
    expect(given().at(-1)).toBe(next)
  })

  test('a run over midnight counts in the hour in which its calls are', async () => {
    await open('2027-01-04T22:50:00Z')
    await area.activate(spending({ money: '0.10' }))
    area.budgets = { hour: { for: 'area', per: 'hour', money: '5', atEnd: 'wait' }, day: { for: 'area', per: 'day', money: '5', atEnd: 'wait' }, any: { for: 'area', per: 'any_24_hours', money: '5', atEnd: 'wait' } }
    const run = await area.started(order(1))
    await spend(run, '0.30')
    await area.clock.advance(20 * MINUTE)
    await spend(run, '0.20')
    expect([(await seen('hour')).used, (await seen('day')).used, (await seen('any')).used]).toEqual(['0.2', '0.2', '0.5'])
  })

  test('somebody hears once that a window that rolls is nearly full, and not every second again', async () => {
    await area.activate(spending({ money: '0.10' }))
    area.budgets = { any: { for: 'area', per: 'any_24_hours', money: '1', atEnd: 'warn' } }
    await used(1, '0.85')
    const marks: string[][] = []
    for (let round = 0; round < 5; round++) {
      marks.push((await area.program.budgets.round(area.id)).map(({ mark }) => mark))
      await area.clock.advance(10 * MINUTE)
    }
    expect(marks).toEqual([['50', '80'], [], [], [], []])
    expect((await area.inArea((tx) => listTroubles(tx))).map(({ code, message }) => [code, message])).toEqual([['budget.near', 'The budget of this area for any 24 hours (1.00 US dollars): at least 80 % is used.']])
  })
})
