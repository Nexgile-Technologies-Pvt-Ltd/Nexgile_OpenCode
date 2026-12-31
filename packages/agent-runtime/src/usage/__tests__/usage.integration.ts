/** The sums of what an area uses with the real tables and the real starts (OBS-3): against the single calls of the record, over days, months and time zones. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { RunEvent, RunScope } from '../../contracts/index.ts'
import { addAreaEvent, StoredRunRecord } from '../../record/index.ts'
import { type Costs, deactivatePerson, sumCosts, sumCostsOfRecord, sumUsage, USAGE_BY, type UsageBy, type UsageLine, type UsageReport, usageMonths } from '../../store/index.ts'
import { ManualClock } from '../../testing/manual-clock.ts'
import { KEYS, StartsWorld, type TestArea } from '../../triggers/__tests__/world.ts'
import { spending } from '../../budgets/testing/index.ts'
import { UsageDesk, type UsageRules, usageSchema, USUAL_USAGE } from '../index.ts'

const HOUR = 3_600_000
const DAY = 24 * HOUR

let world: StartsWorld
let area: TestArea
let record: StoredRunRecord
let rules: UsageRules | null
let desk: UsageDesk
beforeAll(async () => {
  world = await StartsWorld.open()
  await world.sql`insert into people (id, issuer, subject, name, email, created_at) values ('mia', 'test', 'mia', 'Mia', 'mia@acme.test', now()), ('tom', 'test', 'tom', 'Tom', null, now()), ('olga', 'test', 'olga', 'Olga', null, now()) on conflict do nothing`
})
afterAll(() => world?.drop())
beforeEach(() => open())

/** Monday, the 14th of December 2026, 9:00 in Berlin. */
async function open(start = '2026-12-14T08:00:00.000Z'): Promise<void> {
  area = await world.area(new ManualClock(start))
  record = new StoredRunRecord({ store: world.t.store, clock: area.clock, keys: KEYS })
  rules = USUAL_USAGE
  desk = newDesk()
  await world.sql`update people set deactivated_at = null`
  await world.sql`insert into area_roles (area_id, person_id, role, source, given_at) select ${area.id}, id, 'employee', 'hand', now() from people`
}
const newDesk = (): UsageDesk => new UsageDesk({ store: world.t.store, clock: area.clock, rulesOf: () => rules })

let events = 0
interface Call {
  agent?: string
  model?: string
  usd?: string | null
  tokens?: [input: number, cacheRead: number, cacheWrite: number, output: number] | null
}
async function append(runId: string, agent: string | null, event: RunEvent): Promise<void> {
  const [{ caseId, digest }] = (await world.sql`select r.case_id as "caseId", l.digest from runs r join releases l on l.id = r.release_id where r.id = ${runId}`) as [{ caseId: string; digest: string }]
  const scope: RunScope = { areaId: area.id, runId, caseId, releaseDigest: digest }
  await record.append({ scope, actor: agent === null ? { kind: 'workflow', id: 'returns' } : { kind: 'agent', id: agent }, eventKey: `event ${events++}`, event })
}
/** What a call of a model writes into the record. */
const spend = (runId: string, { agent = 'clerk', model = 'a', usd = '0.10', tokens = [1_000, 0, 0, 100] }: Call = {}): Promise<void> =>
  append(runId, agent, {
    type: 'model.called', v: 1, step: 'ask-1', role: 'main', model: { connection: 'house', model, version: null },
    usage: tokens && { input: tokens[0], cacheRead: tokens[1], cacheWrite: tokens[2], output: tokens[3], estimated: false }, costUsd: usd, failure: tokens === null ? 'timeout' : null,
  })
const useTool = (runId: string, agent: string | null = 'clerk'): Promise<void> =>
  append(runId, agent, { type: 'action.asked', v: 1, requestKey: `ask-1/${events}`, step: 'ask-1', tool: { kind: 'read', id: 'look' }, agentId: agent, forPerson: null, input: {}, undoes: null })

const report = (by: UsageBy, month = '2026-12'): Promise<UsageReport> => area.inArea((tx) => sumUsage(tx, { month, by }))
/** Out of each single call in the record. The page of the Console says the same, also where it reads it in the days. */
async function costs(from: string, to: string): Promise<Costs> {
  const question = { from, to, timeZone: 'Europe/Berlin' }
  const [page, record] = await area.inArea(async (tx) => [await sumCosts(tx, question), await sumCostsOfRecord(tx, question)] as const)
  expect(page).toEqual(record)
  return record
}
const shown = (lines: UsageLine[], name: (line: UsageLine) => string): Record<string, [usd: string, runs: number]> => Object.fromEntries(lines.map((line) => [name(line), [line.costUsd, line.runs]]))
const payerOf = ({ payer }: UsageLine): string => `${payer!.kind} ${payer!.name ?? payer!.id}`.trim()
/** To the last digit, and not as a number of JavaScript. */
async function added(parts: string[]): Promise<string> {
  const [{ sum }] = (await world.sql`select trim_scale(coalesce(sum(x::numeric), 0))::text as sum from unnest(${`{${parts.join(',')}}`}::text[]) x`) as [{ sum: string }]
  return sum
}

/** Every way to look at a month has the same sums as the cost page, and the same as the single calls. */
async function expectSame(month: string, from: string, to: string): Promise<Costs> {
  const page = await costs(from, to)
  for (const by of USAGE_BY) {
    const { total, lines } = await report(by, month)
    expect({ by, ...total, tokensCached: 0, tools: 0 }).toEqual({ by, ...page.total, tokensCached: 0, tools: 0 })
    expect(await added(lines.map(({ costUsd }) => costUsd))).toBe(page.total.costUsd)
    for (const what of ['calls', 'callsWithoutPrice', 'tokensIn', 'tokensCached', 'tokensOut', 'tools'] as const) expect({ by, what, sum: lines.reduce((sum, line) => sum + line[what], 0) }).toEqual({ by, what, sum: total[what] })
  }
  const used = ({ costUsd, calls, callsWithoutPrice, runs, tokensIn, tokensOut }: Omit<Costs['total'], never>) => ({ costUsd, calls, callsWithoutPrice, runs, tokensIn, tokensOut })
  const byName = <T extends Costs['total']>(lines: T[], name: (line: T) => string) => Object.fromEntries(lines.filter(({ calls }) => calls > 0).map((line) => [name(line), used(line)]))
  expect(byName((await report('agent', month)).lines, (l) => `${l.package}/${l.agent}`)).toEqual(byName(page.agents, (l) => `${l.package}/${l.agent}`))
  expect(byName((await report('workflow', month)).lines, (l) => `${l.package}/${l.workflow}`)).toEqual(byName(page.workflows, (l) => `${l.package}/${l.workflow}`))
  expect(byName((await report('model', month)).lines, (l) => `${l.connection}/${l.model}`)).toEqual(byName(page.models, (l) => `${l.connection}/${l.model}`))
  expect(byName((await report('day', month)).lines, (l) => l.day!)).toEqual(byName(page.days, (l) => l.day))
  return page
}

/** The same row of numbers in every run of the test. */
function dice(seed: number): (most: number) => number {
  let at = seed
  return (most) => {
    at = (at * 48_271) % 2_147_483_647
    return at % most
  }
}
/** So many calls of some runs of three starters, some without a price, some that failed, with tools in between. */
async function work(count: number, seed: number, stepMs: number): Promise<void> {
  const next = dice(seed)
  const runs: string[] = []
  for (let n = 0; n < count; n++) {
    if (runs.length === 0 || next(5) === 0) {
      const by = [{ by: { kind: 'person', id: 'mia' } }, { by: { kind: 'person', id: 'tom' } }, { by: { kind: 'api', id: 'mailbox' } }, { by: { kind: 'api', id: 'daily' } }][next(4)] as object
      runs.push(await area.started({ order: `${seed}-${n}` }, { workflow: ['returns', 'letters'][next(2)]!, ...by }))
    }
    const run = runs[Math.max(0, runs.length - 1 - next(4))]!
    const agent = ['clerk', 'writer'][next(2)]!
    if (next(3) === 0) await useTool(run, next(4) === 0 ? null : agent)
    const kind = next(8)
    await spend(run, {
      agent, model: ['a', 'b', 'c'][next(3)]!, usd: kind === 0 || kind === 1 ? null : `0.${String(1 + next(999_999)).padStart(6, '0')}${next(10)}`,
      tokens: kind === 0 ? null : [next(9_000), next(5_000), next(500), next(900)],
    })
    await area.clock.advance(next(stepMs))
  }
}
const twoWorkflows = (): Record<string, string> => ({ ...spending(), ...spending({ id: 'letters' }) })

describe('the sums of a month', () => {
  test('are those of the cost page and of the single calls, whatever they are grouped by', async () => {
    await area.addKey('mailbox', 'olga')
    await area.activate(twoWorkflows())
    await desk.ready(area.id)
    await work(120, 7, 3 * HOUR)
    const page = await expectSame('2026-12', '2026-12-01', '2026-12-31')
    expect(page.total.calls).toBe(120)
    expect(page.total.callsWithoutPrice).toBeGreaterThan(0)
    expect(Object.keys(shown((await report('person')).lines, payerOf)).sort()).toEqual(['key mailbox', 'nobody', 'person Mia', 'person Tom'])
    const { total } = await report('person')
    const asked = (await world.sql`select count(*)::int as n from run_events where area_id = ${area.id} and type = 'action.asked'`) as [{ n: number }]
    expect(total.tools).toBe(asked[0].n)
    expect(total.tokensCached).toBeGreaterThan(0)
  }, 60_000)

  test('some days of it count each run once, however many midnights it saw', async () => {
    await area.addKey('mailbox', 'olga')
    await area.activate(twoWorkflows())
    await desk.ready(area.id)
    // from the 14th of December into February, in runs of some minutes to some days
    await work(260, 23, 9 * HOUR)
    // two of three are over: some took less than an hour, and some of those did so at a midnight
    await world.sql`
      update runs r set state = 'done', output = '{}', output_digest = 'd', output_size = 2, started_at = created_at, ended_at = l.at + interval '1 minute' from (select run_id, max(at) as at from run_events where area_id = ${area.id} group by run_id) l
      where r.area_id = ${area.id} and r.id = l.run_id and hashtext(r.id) % 3 <> 0`
    const midnight = await area.started({ order: 'at-midnight' }, { workflow: 'returns' })
    await area.clock.advance(Date.parse('2027-03-09T22:50:00Z') - area.clock.now().getTime())
    await spend(midnight)
    await area.clock.advance(20 * 60_000)
    await spend(midnight, { agent: 'writer' })
    await world.sql`update runs set state = 'done', output = '{}', output_digest = 'd', output_size = 2, started_at = '2027-03-09T22:49:00Z', created_at = '2027-03-09T22:49:00Z', ended_at = '2027-03-09T23:11:00Z' where id = ${midnight}`
    expect([(await costs('2027-03-09', '2027-03-10')).total.runs, (await costs('2027-03-10', '2027-03-10')).total.runs, (await costs('2027-03-09', '2027-03-09')).agents.length]).toEqual([1, 1, 1])

    const day = (number: number) => new Date(Date.UTC(2026, 11, 12 + number)).toISOString().slice(0, 10)
    const next = dice(5)
    let several = 0
    for (let i = 0; i < 60; i++) {
      const from = next(75)
      const page = await costs(day(from), day(from + (i < 25 ? 0 : next(80 - from))))
      if (page.days.reduce((sum, { runs }) => sum + runs, 0) > page.total.runs) several++
    }
    expect(several).toBeGreaterThan(20)
    // in another time zone a day is another one, so the record is read
    const elsewhere = { from: day(20), to: day(30), timeZone: 'Asia/Tokyo' }
    expect(await area.inArea((tx) => sumCosts(tx, elsewhere))).toEqual(await area.inArea((tx) => sumCostsOfRecord(tx, elsewhere)))
  }, 60_000)

  test('count a run over midnight and over the end of a month in each of them, and once in each', async () => {
    await open('2026-12-31T22:50:00.000Z')
    await area.activate(spending())
    await desk.ready(area.id)
    const run = await area.started({ order: 'A-1' }, { by: { kind: 'person', id: 'mia' } })
    // 23:50 in Berlin, and then 0:10 of the new year
    await spend(run, { usd: '0.10' })
    await spend(run, { usd: '0.20', model: 'b' })
    await area.clock.advance(20 * 60_000)
    await spend(run, { usd: '0.40' })
    await area.clock.advance(DAY)
    await spend(run, { usd: '0.80' })
    await expectSame('2026-12', '2026-12-01', '2026-12-31')
    await expectSame('2027-01', '2027-01-01', '2027-01-31')
    expect(shown((await report('day', '2026-12')).lines, ({ day }) => day!)).toEqual({ '2026-12-31': ['0.3', 1] })
    expect(shown((await report('day', '2027-01')).lines, ({ day }) => day!)).toEqual({ '2027-01-01': ['0.4', 1], '2027-01-02': ['0.8', 1] })
    const january = await report('person', '2027-01')
    expect(january.total).toMatchObject({ costUsd: '1.2', runs: 1 })
    expect(january.before).toEqual({ costUsd: '0.3', runs: 1 })
    expect(january.lines).toMatchObject([{ costUsd: '1.2', runs: 1, before: { costUsd: '0.3', runs: 1 } }])
    expect((await area.inArea((tx) => usageMonths(tx)))!.months).toEqual(['2027-01', '2026-12'])
    // nobody had used anything in the month before the first one
    expect((await report('model', '2026-12')).lines.map(({ model, runs, before }) => [model, runs, before])).toEqual([['b', 1, { costUsd: '0', runs: 0 }], ['a', 1, { costUsd: '0', runs: 0 }]])
  })

  test('have the days of the area, also when the clocks change', async () => {
    // the 28th of March 2027 has 23 hours in Berlin, and begins at 23:00 UTC
    await open('2027-03-27T22:59:59.000Z')
    area.isForTests = true
    await area.activate(spending())
    await desk.ready(area.id)
    const run = await area.started({ order: 'A-1' })
    await spend(run, { usd: '1' })
    await area.clock.advance(1_000)
    await spend(run, { usd: '2' })
    await area.clock.advance(23 * HOUR - 1_000)
    await spend(run, { usd: '4' })
    await area.clock.advance(1_000)
    await spend(run, { usd: '8' })
    expect(shown((await report('day', '2027-03')).lines, ({ day }) => day!)).toEqual({ '2027-03-27': ['1', 1], '2027-03-28': ['6', 1], '2027-03-29': ['8', 1] })
  })

  test('name the model that asked for a tool, and nothing for a step of the workflow', async () => {
    await area.activate(spending())
    await desk.ready(area.id)
    const run = await area.started({ order: 'A-1' })
    await useTool(run, null)
    await spend(run, { model: 'b' })
    await useTool(run)
    await useTool(run)
    const tools = Object.fromEntries((await report('all')).lines.map(({ agent, model, tools, runs, calls }) => [`${agent} ${model}`, [tools, runs, calls]]))
    expect(tools).toEqual({ 'clerk b': [2, 1, 1], ' ': [1, 0, 0] })
  })

  test('do not change when the runs and their records go', async () => {
    await area.activate(spending())
    await desk.ready(area.id)
    const run = await area.started({ order: 'A-1' }, { by: { kind: 'person', id: 'mia' } })
    await spend(run)
    await area.end(run)
    const before = await report('all')
    await world.sql`delete from run_events where area_id = ${area.id}`
    expect(await report('all')).toEqual(before)
    // the page of the costs says it too: what a day has cost does not go away with the runs
    const question = { from: '2026-12-01', to: '2026-12-31', timeZone: 'Europe/Berlin' }
    expect(await area.inArea(async (tx) => [(await sumCostsOfRecord(tx, question)).total.calls, (await sumCosts(tx, question)).total])).toEqual([0, { costUsd: '0.1', calls: 1, callsWithoutPrice: 0, runs: 1, tokensIn: 1_000, tokensOut: 100 }])
  })

  test('are empty where nothing was used, and null where nothing is counted', async () => {
    expect(await area.inArea((tx) => usageMonths(tx))).toBeNull()
    await desk.ready(area.id)
    expect(await area.inArea((tx) => usageMonths(tx))).toEqual({ timeZone: 'Europe/Berlin', months: [], leftBefore: null, byPerson: true })
    for (const by of USAGE_BY) expect(await report(by)).toEqual({ total: { costUsd: '0', runs: 0, calls: 0, callsWithoutPrice: 0, tokensIn: 0, tokensCached: 0, tokensOut: 0, tools: 0 }, before: { costUsd: '0', runs: 0 }, lines: [] })
  })

  test('are not there, and nothing is written, in an area without the part', async () => {
    rules = null
    await area.activate(spending())
    await desk.ready(area.id)
    await spend(await area.started({ order: 'A-1' }))
    for (const table of ['usage_areas', 'usage_lines', 'usage_days', 'usage_runs']) expect((await world.sql.unsafe(`select 1 from ${table} where area_id = '${area.id}'`)).length).toBe(0)
  })
})

describe('what the record has from before', () => {
  test('is counted in pieces from the newest to the oldest, while new runs work, and gives the same sums', async () => {
    await open('2026-11-20T08:00:00.000Z')
    await area.addKey('mailbox', 'olga')
    await area.activate(twoWorkflows())
    await work(100, 11, 9 * HOUR)
    await desk.ready(area.id)
    expect((await area.inArea((tx) => usageMonths(tx)))!.leftBefore).not.toBeNull()
    let pieces = 0
    while (await desk.countOld(area.id, 9)) {
      if (pieces++ % 4 === 0) await work(2, 100 + pieces, HOUR)
    }
    expect(pieces).toBeGreaterThan(10)
    const { leftBefore, months } = (await area.inArea((tx) => usageMonths(tx)))!
    expect(leftBefore).toBeNull()
    expect(months.length).toBeGreaterThan(1)
    for (const month of months) await expectSame(month, `${month}-01`, new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).toISOString().slice(0, 10))
    // nothing is left, and nothing is counted again
    const once = await report('all', months[0])
    expect(await desk.countOld(area.id)).toBe(false)
    await desk.ready(area.id)
    expect(await report('all', months[0])).toEqual(once)
  }, 60_000)

  test('is counted once, also what another program with a slower clock writes afterwards', async () => {
    await area.activate(spending())
    const run = await area.started({ order: 'A-1' })
    await spend(run)
    await area.clock.advance(10 * 60_000)
    await desk.ready(area.id)
    record = new StoredRunRecord({ store: world.t.store, clock: new ManualClock(new Date(area.clock.now().getTime() - 5 * 60_000)), keys: KEYS })
    await spend(run, { usd: '0.25' })
    while (await desk.countOld(area.id));
    expect((await report('agent')).total).toMatchObject({ costUsd: '0.35', calls: 2, runs: 1 })
    await expectSame('2026-12', '2026-12-01', '2026-12-31')
  })

  test('is counted once by five programs that do it at the same time', async () => {
    await area.activate(twoWorkflows())
    await work(60, 13, HOUR)
    const desks = Array.from({ length: 5 }, newDesk)
    await Promise.all(desks.map((one) => one.ready(area.id)))
    await Promise.all([...desks.map(async (one) => { while (await one.countOld(area.id, 7)); }), work(15, 14, HOUR)])
    await expectSame('2026-12', '2026-12-01', '2026-12-31')
  }, 60_000)

  test('is left out when it is older than what the area keeps', async () => {
    await open('2026-09-10T08:00:00.000Z')
    await area.activate(spending())
    const run = await area.started({ order: 'A-1' })
    await spend(run)
    await area.clock.advance(61 * DAY)
    await spend(run)
    rules = { ...USUAL_USAGE, months: 1 }
    await desk.ready(area.id)
    while (await desk.countOld(area.id));
    // the 10th of November: that month and the one before it
    expect((await area.inArea((tx) => usageMonths(tx)))!.months).toEqual(['2026-11'])
  })
})

describe('who has left', () => {
  const people = async (month?: string) => shown((await report('person', month)).lines, payerOf)

  test('has a number in place of the name, at once and for what still works in their name, and nobody can tell later who it was', async () => {
    await area.activate(spending())
    await desk.ready(area.id)
    const [mias, toms] = [await area.started({ order: 'A-1' }, { by: { kind: 'person', id: 'mia' } }), await area.started({ order: 'A-2' }, { by: { kind: 'person', id: 'tom' } })]
    await spend(mias, { usd: '1' })
    await spend(toms, { usd: '2' })
    const before = await report('person')
    await world.sql.begin(async (sql) => { await sql`update people set deactivated_at = now() where id = 'mia'` })
    expect(await desk.clean(area.id)).toEqual({ gone: 1, deletedDays: 0 })
    expect(await people()).toEqual({ 'person Tom': ['2', 1], 'gone 1': ['1', 1] })
    // her run goes on: it is one line and still one run
    await spend(mias, { usd: '4' })
    expect(await people()).toEqual({ 'gone 1': ['5', 1], 'person Tom': ['2', 1] })
    expect(await desk.clean(area.id)).toEqual({ gone: 0, deletedDays: 0 })
    expect((await report('person')).total.runs).toBe(before.total.runs)
    expect(((await world.sql`select 1 from usage_lines where area_id = ${area.id} and payer = 'mia'`) as unknown[]).length).toBe(0)
    expect(((await world.sql`select number from usage_gone where area_id = ${area.id}`) as unknown[]).length).toBe(1)
    await area.clock.advance(30 * DAY)
    await desk.clean(area.id)
    expect(((await world.sql`select number from usage_gone where area_id = ${area.id}`) as unknown[]).length).toBe(0)
    expect(await people()).toEqual({ 'gone 1': ['5', 1], 'person Tom': ['2', 1] })
  })

  test('is known by what somebody said about them, and not because they have no role for some time', async () => {
    await area.activate(spending())
    await desk.ready(area.id)
    for (const id of ['mia', 'tom']) await spend(await area.started({ order: id }, { by: { kind: 'person', id } }))
    await world.sql`delete from area_roles where area_id = ${area.id} and person_id in ('mia', 'tom')`
    await area.inArea((tx) => addAreaEvent(tx, area.clock, { type: 'role.taken', v: 1, actor: { kind: 'person', id: 'olga' }, details: { person: 'tom', role: 'employee', hasLeft: true } }))
    await desk.clean(area.id)
    expect(Object.keys(await people()).sort()).toEqual(['gone 1', 'person Mia'])
  })

  test('is named again when they come back, for what comes then', async () => {
    await area.activate(spending())
    await desk.ready(area.id)
    const run = await area.started({ order: 'A-1' }, { by: { kind: 'person', id: 'mia' } })
    await spend(run, { usd: '1' })
    await world.t.store.asAdministrator((tx) => deactivatePerson(tx, 'mia', new Date()))
    await desk.clean(area.id)
    await world.t.store.asAdministrator((tx) => deactivatePerson(tx, 'mia', null))
    await desk.clean(area.id)
    await spend(await area.started({ order: 'A-2' }, { by: { kind: 'person', id: 'mia' } }), { usd: '2' })
    expect(await people()).toEqual({ 'person Mia': ['2', 1], 'gone 1': ['1', 1] })
  })

  test('nobody is named when the area says so, and what was there about each of them is one line, also when it says otherwise later', async () => {
    await area.addKey('mailbox', 'olga')
    await area.activate(spending())
    await desk.ready(area.id)
    for (const [id, usd] of [['mia', '1'], ['tom', '2']] as const) await spend(await area.started({ order: id }, { by: { kind: 'person', id } }), { usd })
    await spend(await area.started({ order: 'A-3' }, { by: { kind: 'api', id: 'mailbox' } }), { usd: '4' })
    await world.sql`update people set deactivated_at = now() where id = 'tom'`
    await desk.clean(area.id)
    rules = { ...USUAL_USAGE, byPerson: false }
    await desk.ready(area.id)
    await spend(await area.started({ order: 'A-4' }, { by: { kind: 'person', id: 'mia' } }), { usd: '8' })
    expect(await people()).toEqual({ people: ['11', 3], 'key mailbox': ['4', 1] })
    expect(((await world.sql`select 1 from usage_lines where area_id = ${area.id} and payer in ('mia', 'tom')`) as unknown[]).length).toBe(0)
    rules = USUAL_USAGE
    await desk.ready(area.id)
    await spend(await area.started({ order: 'A-5' }, { by: { kind: 'person', id: 'mia' } }), { usd: '16' })
    expect(await people()).toEqual({ 'person Mia': ['16', 1], people: ['11', 3], 'key mailbox': ['4', 1] })
    await expectSame('2026-12', '2026-12-01', '2026-12-31')
  })
})

describe('the cost centre of a run', () => {
  const CENTRES = usageSchema.parse({
    costCentres: [{ id: '4711', title: 'Service', groups: ['service-team', 'help'] }, { id: '4712', title: 'Finance', groups: ['finance-team'] }, { id: 'K 9' }],
    costCentre: '4711', costCentreFrom: 'order',
  })
  const centres = async () => shown((await report('cost_centre')).lines, ({ centres }) => centres.join(' + ') || 'none')
  const signIn = (person: string, groups: string[]) => world.sql`
    insert into sign_ins (id, person_id, token_hash, groups, started_at, checked_at, last_seen_at, ends_at) values (gen_random_uuid()::text, ${person}, gen_random_uuid()::text, ${`{${groups.join(',')}}`}::text[], now(), now(), now(), now() + interval '1 day')`

  test('is what the case says, else that of the first group of the person that has one, else that of the area', async () => {
    rules = CENTRES
    await area.activate(spending())
    await desk.ready(area.id)
    await world.sql`delete from sign_ins`
    await signIn('mia', ['others', 'finance-team'])
    await signIn('tom', ['nobody-knows'])
    const mia = { by: { kind: 'person', id: 'mia' } } as const
    // what the case says
    await spend(await area.started({ order: 'K 9' }, mia), { usd: '1' })
    // nobody knows it, so it does not count, and it stands nowhere: it could be the name of a customer
    await spend(await area.started({ order: 'Ann Example' }, mia), { usd: '2' })
    await spend(await area.started({ order: 'A-1' }, { by: { kind: 'person', id: 'tom' } }), { usd: '4' })
    await spend(await area.started({ order: 'A-2' }, { by: { kind: 'api', id: 'daily' } }), { usd: '8' })
    expect(await centres()).toEqual({ '4711': ['12', 2], '4712': ['2', 1], 'K 9': ['1', 1] })
    expect((await report('person')).lines.find(({ payer }) => payer!.id === 'mia')!.centres).toEqual(['4712', 'K 9'])
    const kept = JSON.stringify(await world.sql`select * from usage_lines where area_id = ${area.id}`)
    expect(kept).not.toContain('Ann')
  })

  test('is decided when the run begins: neither a new rule nor another group changes a month that was counted', async () => {
    await area.activate(spending())
    await desk.ready(area.id)
    const before = await area.started({ order: 'A-1' })
    await spend(before, { usd: '1' })
    rules = CENTRES
    await desk.ready(area.id)
    await spend(before, { usd: '2' })
    await spend(await area.started({ order: 'A-2' }), { usd: '4' })
    rules = usageSchema.parse({ ...CENTRES, costCentre: '4712' })
    await desk.ready(area.id)
    await spend(await area.started({ order: 'A-3' }), { usd: '8' })
    expect(await centres()).toEqual({ '4712': ['8', 1], '4711': ['4', 1], none: ['3', 1] })
  })

  test('is found in an input that is too large for its row', async () => {
    rules = CENTRES
    await area.activate({ ...spending(), 'workflows/returns.yaml': spending()['workflows/returns.yaml']!.replace('order: { type: string } }', 'order: { type: string }, letter: { type: string } }') })
    await desk.ready(area.id)
    const run = await area.started({ order: 'K 9', letter: 'x'.repeat(100_000) })
    await spend(run)
    expect(((await world.sql`select input_digest is not null as "isLarge" from runs where id = ${run}`) as [{ isLarge: boolean }])[0].isLarge).toBe(true)
    expect(Object.keys(await centres())).toEqual(['K 9'])
  })
})

test('months that are too old go with everything that names them, and the others stay', async () => {
  await open('2026-09-10T08:00:00.000Z')
  await area.activate(spending())
  rules = { ...USUAL_USAGE, months: 2 }
  await desk.ready(area.id)
  for (let month = 0; month < 4; month++) {
    await spend(await area.started({ order: `A-${month}` }, { by: { kind: 'person', id: month === 0 ? 'mia' : 'tom' } }), { usd: String(month + 1), model: `m${month}` })
    await area.clock.advance(30 * DAY)
  }
  // the 8th of January: November, December and January stay
  expect((await desk.clean(area.id)).deletedDays).toBe(2)
  expect((await area.inArea((tx) => usageMonths(tx)))!.months).toEqual(['2026-12', '2026-11'])
  expect(((await world.sql`select model from usage_lines where area_id = ${area.id} order by model`) as Array<{ model: string }>).map(({ model }) => model)).toEqual(['m2', 'm3'])
  expect(((await world.sql`select 1 from usage_runs where area_id = ${area.id}`) as unknown[]).length).toBe(0)
  expect(await desk.clean(area.id)).toEqual({ gone: 0, deletedDays: 0 })
})

test('another area sees nothing of it', async () => {
  await area.activate(spending())
  await desk.ready(area.id)
  await spend(await area.started({ order: 'A-1' }))
  const other = await world.area()
  expect(await other.inArea((tx) => usageMonths(tx))).toBeNull()
  expect((await other.inArea((tx) => sumUsage(tx, { month: '2026-12', by: 'all' }))).lines).toEqual([])
})
