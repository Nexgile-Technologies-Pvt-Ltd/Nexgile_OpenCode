/** Budgets with the real tables, the real starts and the real keeper (ORG-2). The test moves the clock, and writes into the record what a model has cost. */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { JsonObject, RunEvent, RunScope } from '../../contracts/index.ts'
import { StoredRunRecord } from '../../record/index.ts'
import { addRun, listAreaEvents, listTroubles, moveRun, sumCosts } from '../../store/index.ts'
import type { StartResult } from '../../triggers/index.ts'
import { KEYS, StartsWorld, type TestArea, type TestProgram } from '../../triggers/__tests__/world.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import type { Budget, Budgets, BudgetSeen, UnitBudget } from '../index.ts'
import { asks, spender, spending } from '../testing/index.ts'

const HOUR = 3_600_000
const MIA = { by: { kind: 'person', id: 'mia' } } as const
const TOM = { by: { kind: 'person', id: 'tom' } } as const
const ofUnit = (money: string, more: Partial<UnitBudget> = {}): UnitBudget => ({ for: 'unit', unit: 'Europe', packages: ['orders'], per: 'month', money, atEnd: 'wait', elsewhere: () => 0, ...more })
const aDay = (money: string, more: Partial<Budget> = {}): Budget => ({ for: 'area', per: 'day', money, atEnd: 'wait', ...more })

let world: StartsWorld
let area: TestArea
let record: StoredRunRecord
beforeAll(async () => {
  world = await StartsWorld.open()
  await world.sql`insert into people (id, issuer, subject, name, created_at) values ('mia', 'test', 'mia', 'Mia', now()), ('tom', 'test', 'tom', 'Tom', now()), ('olga', 'test', 'olga', 'Olga', now()) on conflict do nothing`
})
afterAll(() => world?.drop())
beforeEach(() => open())
// a keeper looks after every area, so nothing of one test may wait for the next one
afterEach(async () => {
  await world.sql`update starts set given_at = now() where given_at is null`
})

/** Monday, the 4th of January 2027, 9:00 in Berlin. */
async function open(start?: string): Promise<void> {
  area = await world.area(start === undefined ? undefined : new ManualClock(start))
  record = new StoredRunRecord({ store: world.t.store, clock: area.clock, keys: KEYS })
}

let events = 0
/** What a call of a model wrote into the record. */
async function spend(runId: string, costUsd: string | null, { agent = 'clerk', tokens = 1_000, output = 0 }: { agent?: string; tokens?: number; output?: number } = {}): Promise<void> {
  const [{ caseId, digest }] = (await world.sql`select r.case_id as "caseId", l.digest from runs r join releases l on l.id = r.release_id where r.id = ${runId}`) as [{ caseId: string; digest: string }]
  const scope: RunScope = { areaId: area.id, runId, caseId, releaseDigest: digest }
  const event: RunEvent = { type: 'model.called', v: 1, step: 'ask-1', role: 'main', model: { connection: 'house', model: 'a', version: null }, usage: { input: tokens, output, cacheRead: 0, cacheWrite: 0, estimated: false }, costUsd, failure: null }
  await record.append({ scope, actor: { kind: 'agent', id: agent }, eventKey: `call ${events++}`, event })
}
const moves = (runId: string, from: 'queued' | 'running' | 'waiting', to: 'running' | 'waiting' | 'queued'): Promise<boolean> => area.inArea((tx) => moveRun(tx, runId, { from: [from], to, at: area.clock.now() }))
const given = ({ given }: TestProgram = area.program): string[] => given.map(({ scope }) => scope.runId)

const seen = async (id: string, program = area.program): Promise<BudgetSeen> => (await program.budgets.list(area.id))!.budgets.find((one) => one.id === id)!.all!
const usedOf = async (id: string): Promise<{ used: number; held: number; waiting: number }> => {
  const { used, held, waiting } = await seen(id)
  return { used: Number(used), held: Number(held), waiting }
}
const said = (result: StartResult): string => (result.kind === 'refused' ? `${result.reason}: ${result.message}` : 'started')
const order = (n: number): JsonObject => ({ order: `A-${n}` })
async function startMany(count: number, more: Parameters<TestArea['started']>[1] = {}, from = 0): Promise<string[]> {
  const runs: string[] = []
  for (let i = 0; i < count; i++) {
    runs.push(await area.started(order(from + i), more))
    await area.clock.advance(1)
  }
  return runs
}
const settle = async (program = area.program): Promise<void> => {
  await program.keeper.round()
  await program.keeper.idle()
}

describe('a budget of money for a day', () => {
  test('lets runs begin as far as it holds the most that each may use, and the others when one needs less', async () => {
    await area.activate(spending())
    area.budgets = { all: aDay('3.00') }
    const runs = await startMany(5)
    await settle()
    expect(given()).toEqual(runs.slice(0, 3))
    expect(await usedOf('all')).toEqual({ used: 0, held: 3, waiting: 2 })

    await spend(runs[0]!, '0.25')
    expect(await usedOf('all')).toEqual({ used: 0.25, held: 2.75, waiting: 2 })
    await settle()
    expect(given()).toHaveLength(3)
    // what the first one did not need is not enough for a whole run: there are 0.75 free
    await area.end(runs[0]!)
    expect(await usedOf('all')).toEqual({ used: 0.25, held: 2, waiting: 2 })
    await settle()
    expect(given()).toHaveLength(3)
    await area.end(runs[1]!)
    await settle()
    expect(given()).toEqual(runs.slice(0, 4))
    expect(await usedOf('all')).toEqual({ used: 0.25, held: 2, waiting: 1 })
  })

  test('says nothing and holds nothing back while the area has none, or the part is off', async () => {
    await area.activate(spending())
    for (const budgets of [null, {}] as Array<Budgets | null>) {
      area.budgets = budgets
      const before = given().length
      const runs = await startMany(20, {}, before)
      await area.program.keeper.idle()
      expect(given().slice(before)).toEqual(runs)
    }
    area.budgets = null
    expect(await area.program.budgets.list(area.id)).toBeNull()
    expect(await area.program.budgets.round(area.id)).toEqual([])
  })

  test('begins again at the new day, in the order in which the runs came', async () => {
    await area.activate({ ...spending(), ...spending({ id: 'letters' }) })
    area.budgets = { all: aDay('2.00') }
    const first = await startMany(2)
    for (const run of first) await spend(run, '1.00')
    const later: string[] = []
    for (let i = 0; i < 6; i++) {
      later.push(await area.started(order(100 + i), { workflow: i % 2 === 0 ? 'returns' : 'letters', ...(i % 3 === 0 ? MIA : {}) }))
      await area.clock.advance(1)
    }
    await settle()
    expect(given()).toEqual(first)
    expect(await usedOf('all')).toEqual({ used: 2, held: 0, waiting: 6 })
    // 9:00 to 23:59 in Berlin: nothing. At midnight, two
    await area.clock.advance(15 * HOUR - 60_000)
    await settle()
    expect(given()).toEqual(first)
    await area.clock.advance(60_000)
    await settle()
    expect(given()).toEqual([...first, ...later.slice(0, 2)])
    for (const run of later.slice(0, 2)) await area.end(run)
    await settle()
    expect(given()).toEqual([...first, ...later.slice(0, 4)])
    expect(await usedOf('all')).toEqual({ used: 0, held: 2, waiting: 2 })
  })

  test('nobody who comes later passes one that waits', async () => {
    await area.activate({ ...spending({ money: '2.00' }) })
    await area.activate({ ...spending({ id: 'small', money: '0.10' }) }, { name: 'small' })
    area.budgets = { all: aDay('3.00') }
    const [large, waits] = await startMany(2)
    // 1.00 is free, and this one needs 0.10
    const small = await area.started(order(9), { workflow: 'small' })
    await settle()
    expect(given()).toEqual([large!])
    await area.end(large!)
    await settle()
    expect(given()).toEqual([large!, waits!, small])
  })

  test('a run that may use more than the whole budget begins alone, and one that uses nothing of it always', async () => {
    await area.activate(spending({ money: '5.00' }))
    await area.activate(spending({ id: 'free', steps: '' }), { name: 'free' })
    area.budgets = { all: aDay('2.00') }
    const [big, second] = await startMany(2)
    const free = await area.started(order(9), { workflow: 'free' })
    await settle()
    expect(given()).toEqual([big!, free])
    await spend(big!, '1.50')
    await area.end(big!)
    await settle()
    expect(given()).toEqual([big!, free, second!])
    await spend(second!, '0.50')
    await area.end(second!)
    const third = await area.started(order(10))
    await settle()
    expect(given()).not.toContain(third)
    expect(await usedOf('all')).toEqual({ used: 2, held: 0, waiting: 1 })
  })

  test('sets nothing aside for a run that waits for a person, that is over, or whose time is over', async () => {
    await area.activate(spending())
    area.budgets = { all: aDay('1.00') }
    const [first, second, third] = await startMany(3)
    await settle()
    expect(given()).toEqual([first!])
    await moves(first!, 'queued', 'running')
    await moves(first!, 'running', 'waiting')
    expect((await usedOf('all')).held).toBe(0)
    await settle()
    expect(given()).toEqual([first!, second!])
    // it goes on although nothing is free: a run that began is never held back
    await moves(first!, 'waiting', 'running')
    expect((await usedOf('all')).held).toBe(2)
    await area.end(first!)
    expect((await usedOf('all')).held).toBe(1)
    // the program that worked on the second one is gone for good: after its deadline of 30 days nothing is held for it
    await area.clock.advance(30 * 24 * HOUR)
    expect((await usedOf('all')).held).toBe(0)
    await settle()
    expect(given()).toEqual([first!, second!, third!])
  })

  test('gives back what is set aside for a run that a stop holds, and sets it aside again when somebody lifts the stop', async () => {
    await area.activate(spending({ money: '1.00' }))
    area.budgets = { all: aDay('1.00') }
    const [first, second] = await startMany(2)
    await settle()
    expect([given(), await usedOf('all')]).toEqual([[first!], { used: 0, held: 1, waiting: 1 }])
    await spend(first!, '0.40')
    expect(await area.inArea((tx) => moveRun(tx, first!, { from: ['queued'], to: 'paused', at: area.clock.now() }))).toBe(true)
    // what is left is less than the second one may use, and nothing else is at work: it begins alone
    await settle()
    expect([given(), await usedOf('all')]).toEqual([[first!, second!], { used: 0.4, held: 1, waiting: 0 }])
    await area.end(second!)
    expect(await area.inArea((tx) => moveRun(tx, first!, { from: ['paused'], to: 'running', at: area.clock.now() }))).toBe(true)
    expect(await usedOf('all')).toEqual({ used: 0.4, held: 0.6, waiting: 0 })
  })

  test('a run that failed and goes on again has its budget set aside once more', async () => {
    await area.activate(spending())
    area.budgets = { all: aDay('5.00') }
    const [run] = await startMany(1)
    await spend(run!, '0.60')
    await area.end(run!, 'failed')
    expect(await usedOf('all')).toEqual({ used: 0.6, held: 0, waiting: 0 })
    await area.inArea((tx) => moveRun(tx, run!, { from: ['failed'], to: 'running', at: area.clock.now() }))
    expect(await usedOf('all')).toEqual({ used: 0.6, held: 1, waiting: 0 })
  })

  test('counts what the runs of steps use for the run that started them, and holds as long as one of them works', async () => {
    await area.activate(spending({ money: '2.00' }))
    area.budgets = { all: aDay('10.00'), mia: aDay('10.00', { for: 'person' }) }
    const outer = await area.started(order(1), MIA)
    const { caseId, releaseId } = await area.run(outer)
    const inner = Bun.randomUUIDv7()
    await area.inArea((tx) => addRun(tx, { id: inner, caseId, releaseId, package: 'orders', workflow: 'returns', state: 'queued', startedBy: { kind: 'workflow', id: 'returns' }, parentRunId: outer, input: { inline: {} }, at: area.clock.now() }))
    await moves(outer, 'queued', 'running')
    await moves(outer, 'running', 'waiting')
    expect((await usedOf('all')).held).toBe(2)
    await spend(inner, '0.75')
    expect(await usedOf('all')).toEqual({ used: 0.75, held: 1.25, waiting: 0 })
    expect((await area.program.budgets.list(area.id))!.budgets[1]!.each).toMatchObject({ count: 1, limit: expect.any(String), those: [{ subject: 'mia', used: '0.75' }] })
    await area.end(inner)
    expect(await usedOf('all')).toEqual({ used: 0.75, held: 0, waiting: 0 })
  })
})

describe('at the end of a budget', () => {
  test('refuses with a sentence, keeps nothing of the run, and writes the stop into the record of the area once', async () => {
    await area.activate(spending())
    area.budgets = { 'help-desk': aDay('1.00', { for: 'package', package: 'orders', atEnd: 'refuse' }) }
    const [run] = await startMany(1)
    const held = await area.start(order(1), MIA)
    expect(said(held)).toBe('budget_over: The budget of the package "orders" for today has nothing free at the moment: the rest is set aside for runs that are at work. Try again when one of them is over, or ask an administrator to give more.')
    await spend(run!, '1.00')
    await area.end(run!)
    const over = await area.start(order(2), MIA)
    expect(said(over)).toBe('budget_over: The budget of the package "orders" for today is used up. New runs can begin on 2027-01-05 at 00:00 (Europe/Berlin), or when an administrator gives more.')
    expect(over).toMatchObject({ stop: { for: 'package', package: 'orders', per: 'day', until: '2027-01-04T23:00:00.000Z', isHeld: false } })
    expect(JSON.stringify(over)).not.toContain('1.00')
    expect(await area.runs()).toBe(1)
    const stops = (await area.inArea((tx) => listAreaEvents(tx, {}))).filter(({ type }) => type === 'budget.stopped')
    expect(stops).toHaveLength(1)
    expect(stops[0]).toMatchObject({ actor: { kind: 'system' }, details: { budget: 'help-desk', package: 'orders', limit: '1', used: '0', held: '1', at: expect.any(String) } })
    // the same case can be started later: nothing holds its key
    await area.clock.advance(15 * HOUR)
    expect((await area.start(order(1), MIA)).kind).toBe('started')
  })

  test('only warns, when it says so', async () => {
    await area.activate(spending())
    area.budgets = { all: aDay('1.00', { atEnd: 'warn' }) }
    const runs = await startMany(4)
    for (const run of runs) await spend(run, '1.00')
    await settle()
    expect(given()).toEqual(runs)
    expect((await area.program.budgets.round(area.id)).map(({ mark }) => mark)).toEqual(['50', '80', '100'])
    expect(await seen('all')).toMatchObject({ used: '4', isFull: true, waiting: 0, stoppedAt: null, warnedAt: area.clock.now() })
  })

  test('says each mark once, also with four programs, and once more for the next day', async () => {
    await area.activate(spending())
    area.budgets = { all: aDay('10.00') }
    const [run] = await startMany(1)
    const programs = [area.program, area.newProgram(), area.newProgram(), area.newProgram()]
    const round = async (): Promise<string[]> => (await Promise.all(programs.map(({ budgets }) => budgets.round(area.id)))).flat().map(({ mark }) => mark).sort()
    expect(await round()).toEqual([])
    await spend(run!, '4.99')
    expect(await round()).toEqual([])
    await spend(run!, '0.01')
    expect(await round()).toEqual(['50'])
    await spend(run!, '3.00')
    expect(await round()).toEqual(['80'])
    expect((await area.troubles()).map(({ code, message }) => [code, message])).toEqual([['budget.near', 'The budget of this area for today (10.00 US dollars): at least 80 % is used.']])
    await spend(run!, '2.00')
    expect(await round()).toEqual(['100'])
    expect((await area.troubles()).map(({ code, message }) => [code, message])).toEqual([['budget.used_up', 'The budget of this area for today (10.00 US dollars): all of it is used. New runs wait. New runs can begin on 2027-01-05 at 00:00 (Europe/Berlin), or when an administrator gives more.']])
    expect(await round()).toEqual([])
    await area.clock.advance(24 * HOUR)
    expect(await round()).toEqual([])
    expect(await area.troubles()).toEqual([])
    await spend(run!, '6.00')
    expect(await round()).toEqual(['50'])
  })
})

describe('give more', () => {
  test('lets the runs begin that wait, only today, with the reason in the record, and once for each request', async () => {
    await area.activate(spending())
    area.budgets = { 'help-desk': aDay('2.00', { for: 'package', package: 'orders' }) }
    const runs = await startMany(6)
    for (const run of runs.slice(0, 2)) {
      await spend(run, '1.00')
      await area.end(run)
    }
    await settle()
    expect(given()).toEqual(runs.slice(0, 2))
    const more = { id: 'request-1', budget: 'help-desk', amount: '3.00', reason: 'Easter sale', by: { id: 'olga' } }
    const both = await Promise.all([area.program.budgets.giveMore(area.id, more), area.newProgram().budgets.giveMore(area.id, more)])
    expect(both.map((one) => one.kind === 'given' && one.isNew).sort()).toEqual([false, true])
    await settle()
    expect(given()).toEqual(runs.slice(0, 5))
    expect(await seen('help-desk')).toMatchObject({ limit: '5', used: '2', held: '3', waiting: 1, given: [{ amount: '3', reason: 'Easter sale', by: 'olga', byName: 'Olga' }] })
    expect((await area.inArea((tx) => listAreaEvents(tx, {}))).filter(({ type }) => type === 'budget.given').map(({ actor, details }) => ({ actor, details }))).toEqual([
      { actor: { kind: 'person', id: 'olga' }, details: { budget: 'help-desk', window: 'day:2027-01-04', what: 'money', amount: '3.00', limit: '2.00', reason: 'Easter sale' } },
    ])
    await area.clock.advance(24 * HOUR)
    expect(await seen('help-desk')).toMatchObject({ limit: '2', used: '0', given: [] })
    expect(await area.program.budgets.giveMore(area.id, { ...more, id: 'request-2', budget: 'nobody' })).toEqual({ kind: 'refused', why: 'no_such_budget' })
  })
})

describe('what a budget is for', () => {
  test('the package, and one that all other packages share', async () => {
    await area.activate(spending(), { name: 'orders' })
    await area.activate(spending({ id: 'letters' }), { name: 'letters' })
    await area.activate(spending({ id: 'copies' }), { name: 'copy-of-orders' })
    area.budgets = { orders: aDay('1.00', { for: 'package', package: 'orders' }), rest: aDay('1.00', { for: 'other_packages' }) }
    const start = (n: number, workflow: string) => area.started(order(n), { workflow })
    const first = [await start(1, 'returns'), await start(2, 'letters')]
    // whoever copies a package under a new name has no budget of its own
    const waits = [await start(3, 'returns'), await start(4, 'copies'), await start(5, 'letters')]
    await settle()
    expect(given()).toEqual(first)
    expect([await usedOf('orders'), await usedOf('rest')]).toEqual([{ used: 0, held: 1, waiting: 1 }, { used: 0, held: 1, waiting: 2 }])
    await spend(first[1]!, '0.40')
    await area.end(first[1]!)
    expect([await usedOf('orders'), await usedOf('rest')]).toEqual([{ used: 0, held: 1, waiting: 1 }, { used: 0.4, held: 0, waiting: 2 }])
    await area.clock.advance(15 * HOUR)
    await settle()
    expect(given()).toEqual([...first, waits[1]!])
  })

  test('one agent of a package, in tokens', async () => {
    await area.activate({ ...spending({ tokens: '2000' }), ...spender({ id: 'judge', tokens: '5000' }), ...spending({ id: 'judged', tokens: '2000', steps: asks('clerk', 'judge') }) })
    area.budgets = { judge: { for: 'agent', package: 'orders', agent: 'judge', per: 'day', tokens: 8_000, atEnd: 'wait' } }
    const judged = [await area.started(order(1), { workflow: 'judged' }), await area.started(order(2), { workflow: 'judged' })]
    const plain = await area.started(order(3))
    await settle()
    expect(given()).toEqual([judged[0]!, plain])
    expect(await usedOf('judge')).toEqual({ used: 0, held: 5000, waiting: 1 })
    await spend(judged[0]!, '0.10', { agent: 'clerk', tokens: 1_900 })
    await spend(judged[0]!, '0.10', { agent: 'judge', tokens: 900, output: 100 })
    expect(await usedOf('judge')).toEqual({ used: 1000, held: 4000, waiting: 1 })
    await area.end(judged[0]!)
    await settle()
    expect(given()).toEqual([judged[0]!, plain, judged[1]!])
    // only what this agent may use has to fit, and not that of the whole run
    area.budgets = { judge: { ...area.budgets.judge!, tokens: 11_000 } }
    const third = await area.started(order(4), { workflow: 'judged' })
    await settle()
    expect(given()).toEqual([judged[0]!, plain, judged[1]!, third])
    expect(await usedOf('judge')).toEqual({ used: 1000, held: 10_000, waiting: 0 })
  })

  test('each person and each access key, by whom the run was asked for', async () => {
    await area.activate(spending())
    await area.addKey('key-1', 'olga')
    await area.addKey('key-2', 'olga')
    area.budgets = { people: aDay('1.00', { for: 'person' }), keys: { for: 'access_key', per: 'day', runs: 2, atEnd: 'refuse' } }
    const mia = [await area.started(order(1), MIA), await area.started(order(2), MIA)]
    const tom = await area.started(order(3), TOM)
    const keys = [await area.started(order(4)), await area.started(order(5))]
    expect(said(await area.start(order(6)))).toContain('The budget of this access key for today is used up. New runs can begin on 2027-01-05 at 00:00')
    keys.push(await area.started(order(7), { by: { kind: 'api', id: 'key-2' } }))
    await settle()
    expect(given()).toEqual([mia[0]!, tom, ...keys])
    const list = (await area.program.budgets.list(area.id))!.budgets
    expect(list.map(({ all }) => all)).toEqual([null, null])
    expect(list[0]!.each).toMatchObject({ count: 0, those: [{ subject: 'mia', waiting: 1, held: '1' }] })
    expect(list[1]!.each).toMatchObject({ count: 2, those: [{ subject: 'key-1', used: '2', isFull: true, stoppedAt: area.clock.now() }, { subject: 'key-2', used: '1', isFull: false }] })
    // it says "your" to the person whose budget it is
    area.budgets = { people: aDay('1.00', { for: 'person', atEnd: 'refuse' }) }
    expect(said(await area.start(order(8), MIA))).toContain('Your budget for today has nothing free at the moment')
  })

  test('two budgets for the same run: it begins when both have room, and says for which one it waits', async () => {
    await area.activate(spending())
    area.budgets = { all: aDay('10.00'), week: { for: 'package', package: 'orders', per: 'week', runs: 2, atEnd: 'wait' }, mia: aDay('1.00', { for: 'person' }) }
    const runs = [...(await startMany(1, MIA)), ...(await startMany(1, MIA, 1)), ...(await startMany(2, TOM, 2))]
    await settle()
    // Mia's second one waits for her budget. Tom's first is the second run of the week
    expect(given()).toEqual([runs[0]!, runs[2]!])
    expect([await usedOf('all'), await usedOf('week')]).toEqual([{ used: 0, held: 2, waiting: 0 }, { used: 2, held: 0, waiting: 1 }])
    // her budget has room again, and that of the week has none
    await area.end(runs[0]!)
    await settle()
    expect(given()).toHaveLength(2)
    expect((await usedOf('week')).waiting).toBe(2)
    // Monday, a week later
    await area.clock.advance(7 * 24 * HOUR)
    await area.end(runs[2]!)
    await settle()
    expect(given()).toEqual([runs[0]!, runs[2]!, runs[1]!, runs[3]!])
  })

  test('the limits of a start hold beside a budget', async () => {
    await area.activate(spending({ limit: '{ at_once: 1 }' }))
    area.budgets = { all: aDay('2.00') }
    const byKey = await startMany(2)
    await settle()
    const mia = await startMany(2, MIA, 10)
    await settle()
    expect(given().toSorted()).toEqual([byKey[0]!, mia[0]!].toSorted())
    await area.end(mia[0]!)
    await settle()
    expect(given()).toHaveLength(3)
    // the second one of the program came first, but its start lets in one at a time
    expect(given().at(-1)).toBe(mia[1]!)
    await area.end(byKey[0]!)
    await settle()
    expect(given().at(-1)).toBe(byKey[1]!)
  })
})

describe('what counts', () => {
  test('is what the cost page shows, from before the area had budgets too, and a call without a price at the highest price', async () => {
    await area.activate(spending())
    area.budgets = null
    const early = await startMany(2, MIA)
    await spend(early[0]!, '0.30')
    await spend(early[1]!, null, { tokens: 20_000, output: 2_000 })
    await area.clock.advance(24 * HOUR)
    await spend(early[0]!, '0.20')
    // in the middle of the month
    area.budgets = { month: { for: 'area', per: 'month', money: '100', atEnd: 'warn' }, day: aDay('100'), mia: { for: 'person', per: 'month', tokens: 1_000_000, atEnd: 'warn' }, runs: { for: 'area', per: 'month', runs: 100, atEnd: 'warn' } }
    // 20,000 at 10 dollars and 2,000 at 50 dollars for a million
    expect(await seen('month')).toMatchObject({ used: '0.8', guessed: '0.3' })
    expect(await seen('day')).toMatchObject({ used: '0.2', guessed: '0' })
    expect(await seen('runs')).toMatchObject({ used: '2' })
    await spend(early[1]!, null, { tokens: 1_000 })
    await spend(early[1]!, '0.015')
    expect(await seen('month')).toMatchObject({ used: '0.825', guessed: '0.31' })
    expect((await area.program.budgets.list(area.id))!.budgets[2]!.each!.those).toMatchObject([{ subject: 'mia', used: '26000' }])
    const { total } = await area.inArea((tx) => sumCosts(tx, { from: '2027-01-01', to: '2027-01-31', timeZone: 'Europe/Berlin' }))
    expect({ ...total, all: total.tokensIn + total.tokensOut }).toMatchObject({ costUsd: '0.515', callsWithoutPrice: 2, all: 26_000 })
  })
})

describe('the budget of a unit in Studio', () => {
  test('counts the packages of the unit here and what it used elsewhere, holds runs back, and lets them in when Studio gives more', async () => {
    await area.activate(spending(), { name: 'orders' })
    await area.activate(spending({ id: 'letters' }), { name: 'letters' })
    let elsewhere = 1.5
    const months: string[] = []
    const budget = (money: string) => ({ 'studio:europe': ofUnit(money, { elsewhere: (month) => (months.push(month), elsewhere) }) })
    area.budgets = budget('4.00')
    const runs = [await area.started(order(1), { workflow: 'returns' }), await area.started(order(2), { workflow: 'returns' }), await area.started(order(3), { workflow: 'returns' })]
    // a package of nobody's unit uses nothing of it
    const other = await area.started(order(4), { workflow: 'letters' })
    await settle()
    expect(given()).toEqual([...runs.slice(0, 2), other])
    expect(await usedOf('studio:europe')).toEqual({ used: 1.5, held: 2, waiting: 1 })
    expect(new Set(months)).toEqual(new Set(['2027-01']))
    // another Runtime of the unit used more meanwhile
    elsewhere = 3.75
    await spend(runs[0]!, '0.25')
    await area.end(runs[0]!)
    await spend(other, '0.75')
    expect(await usedOf('studio:europe')).toEqual({ used: 4, held: 1, waiting: 1 })
    await area.end(runs[1]!)
    await settle()
    expect(given()).not.toContain(runs[2]!)
    const [told] = (await area.inArea((tx) => listAreaEvents(tx, {}))).filter(({ type }) => type === 'budget.stopped')
    expect(told!.details).toMatchObject({ budget: 'studio:europe', for: 'unit', unit: 'Europe', per: 'month', limit: '4' })
    // nobody here gives more
    expect(await area.program.budgets.giveMore(area.id, { id: 'request-9', budget: 'studio:europe', amount: '3.00', reason: 'Easter sale', by: { id: 'olga' } })).toEqual({ kind: 'refused', why: 'of_unit' })
    area.budgets = budget('5.00')
    await settle()
    expect(given()).toContain(runs[2]!)
  })

  test('stands beside the budgets of the area, and says in its sentence who gives more', async () => {
    await area.activate(spending(), { name: 'orders' })
    area.budgets = { all: aDay('50.00'), 'studio:company': ofUnit('2.00', { unit: null, packages: null, atEnd: 'refuse', elsewhere: () => 0.5 }) }
    const first = await area.started(order(0))
    expect(said(await area.start(order(1)))).toBe('budget_over: The budget of the organisation in Studio for this month has nothing free at the moment: the rest is set aside for runs that are at work. Try again when one of them is over, or ask whoever manages it in Studio to give more.')
    area.budgets = { all: aDay('50.00'), 'studio:company': ofUnit('2.00', { unit: null, packages: null, atEnd: 'refuse', elsewhere: () => 2 }) }
    expect(said(await area.start(order(2)))).toBe('budget_over: The budget of the organisation in Studio for this month is used up. New runs can begin on 2027-02-01 at 00:00 (Europe/Berlin), or when somebody gives it more in Studio.')
    await area.end(first)
    area.budgets = { all: aDay('1.00'), 'studio:company': ofUnit('20.00', { unit: null, packages: null, elsewhere: () => 2 }) }
    const runs = await startMany(2, {}, 3)
    await settle()
    expect(given()).toEqual([first, runs[0]!])
    expect([await usedOf('all'), await usedOf('studio:company')]).toEqual([{ used: 0, held: 1, waiting: 1 }, { used: 2, held: 1, waiting: 0 }])
    // the marks and the troubles name it as well
    area.budgets = { 'studio:company': ofUnit('2.40', { unit: null, packages: null, elsewhere: () => 2 }) }
    expect((await area.program.budgets.round(area.id)).map(({ budget, mark, used }) => ({ budget, mark, used }))).toEqual([{ budget: 'studio:company', mark: '50', used: '2' }, { budget: 'studio:company', mark: '80', used: '2' }])
    const near = async () => (await area.troubles()).filter(({ code }) => code === 'budget.near')
    expect(await near()).toMatchObject([{ code: 'budget.near', about: { budget: 'studio:company' }, message: expect.stringContaining('The budget of the organisation in Studio') }])
    area.budgets = {}
    await area.program.budgets.round(area.id)
    expect(await near()).toEqual([])
  })
})

test('a run that was asked for before the area had budgets waits for them like every other', async () => {
  await area.activate(spending({ limit: '{ at_once: 3 }' }))
  const runs = await startMany(5)
  area.budgets = { all: aDay('2.00') }
  await settle()
  expect(given()).toEqual(runs.slice(0, 2))
  area.budgets = null
  // the part is off again: the limits of the starts hold as before
  await settle()
  expect(given()).toEqual(runs.slice(0, 3))
})

test('troubles of an area that has no budget near its end are gone', async () => {
  expect(await area.inArea((tx) => listTroubles(tx))).toEqual([])
})
