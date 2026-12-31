/** Runs that are older than the tables with their facts are counted beside the other work, once, by however many programs. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { countedSince, summedSince } from '@nexgile/agent-runtime/store'
import { until } from '@nexgile/agent-runtime/testing'
import { countingPart } from '../counting.ts'
import type { Program } from '../program.ts'
import { addPerson, call } from './callers.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

let t: TestInstallation
beforeAll(async () => {
  t = await createInstallation()
})
afterAll(() => t.drop())

/** Without the time that they worked: that is the clock of the database, and these runs were made in one moment and say another. */
const facts = async () => (await t.owner`select f.*, array(select u from run_uses u where u.area_id = f.area_id and u.run_id = f.run_id order by u) as used from run_facts f order by area_id, run_id`).map(({ worked_ms: _, ...row }: Record<string, unknown>) => row)
const told = () => t.lines.filter(({ event }) => event === 'old_runs_counted')
const left = (program: Program, area = 'finance') => program.runtime.store.inArea(area, (tx) => countedSince(tx))

test('a program counts the older runs only where the part is on, goes on where it was stopped, and two at once count each run once', async () => {
  const quiet = await t.start({ parts: () => [] })
  const runs: string[] = []
  for (let index = 0; index < 130; index++) runs.push(await recordedRun(quiet, { caseKey: `INV-${index}`, at: new Date(Date.now() - (index + 1) * 3_600_000), end: index % 10 === 0 ? 'failed' : 'done' }))
  await recordedRun(quiet, { area: 'sales' })
  const before = await facts()
  expect(before).toHaveLength(131)
  // as the update finds an installation that has worked before
  await t.owner`delete from run_uses`
  await t.owner`delete from model_calls`
  await t.owner`delete from run_facts`
  await t.owner`insert into run_facts_left (area_id, before_at, before_id) select distinct area_id, 'infinity'::timestamptz, '' from runs`

  const start = (names: Parameters<typeof withFeatures>, off?: ['runs', 'usage']) => t.start({ parts: (base) => [countingPart(base)] }, t.settings(withFeatures(...names), off))
  const without = await start(['files'], ['runs', 'usage'])
  await Bun.sleep(200)
  await without.stop()
  expect(await facts()).toHaveLength(0)

  // stopped after its first page: the others have to be counted by somebody else
  const first = await start(['runs'])
  await until('the first page is counted', async () => ((await left(first)) ?? { at: new Date() }).at !== null)
  await first.stop()
  const reached = await facts()
  expect(reached.length).toBeGreaterThanOrEqual(50)
  expect(reached.length).toBeLessThan(131)
  expect(told().filter(({ area }) => area === 'finance')).toEqual([])
  const ada = await addPerson(quiet, 'Ada', { finance: ['auditor'] })
  const both = await Promise.all([start(['runs']), start(['runs'])])
  await until('all are counted', async () => (await left(both[0])) === null && (await left(both[0], 'sales')) === null)
  expect(await facts()).toEqual(before)
  expect((await call(both[0], ada, 'GET', '/api/v1/areas/finance/runs/numbers?last=30d')).body).toMatchObject({ runs: 130, of: 130, errors: 13, isComplete: true, completeFrom: null })
  expect(t.lines.filter(({ event }) => event === 'counting_failed')).toEqual([])
  // the next start finds nothing to do and says nothing
  await Promise.all(both.map((program) => program.stop()))
  const before2 = told().length
  const last = await start(['runs'])
  await Bun.sleep(200)
  expect(told()).toHaveLength(before2)
  await last.stop()
}, 60_000)

test('numbers that came later are counted for the runs that have their facts, by two programs at once and also after a stop', async () => {
  const quiet = await t.start({ parts: () => [] })
  for (let index = 0; index < 80; index++) await recordedRun(quiet, { caseKey: `LATE-${index}`, at: new Date(Date.now() - (index + 1) * 60_000) })
  const before = await facts()
  await t.owner`update run_facts set person_ms = null, tool_calls = null`
  await t.owner`insert into run_sums_left (area_id, before_at, before_id) select distinct area_id, 'infinity'::timestamptz, '' from run_facts`
  const start = () => t.start({ parts: (base) => [countingPart(base)] }, t.settings(withFeatures('runs')))
  const toSum = (program: Program, area = 'finance') => program.runtime.store.inArea(area, (tx) => summedSince(tx))
  const first = await start()
  await until('the first page is counted', async () => ((await toSum(first)) ?? { at: new Date() }).at !== null)
  await first.stop()
  const missing = async (): Promise<number> => (await t.owner`select count(*)::int as n from run_facts where person_ms is null or tool_calls is null`)[0].n
  expect(await missing()).toBeGreaterThan(0)
  const both = await Promise.all([start(), start()])
  await until('all are counted', async () => (await toSum(both[0])) === null && (await toSum(both[0], 'sales')) === null)
  expect(await facts()).toEqual(before)
  expect(before.every(({ tool_calls: calls }: { tool_calls: string }) => Number(calls) === 1)).toBe(true)
  await Promise.all(both.map((program) => program.stop()))
}, 60_000)

test('a database that is away is asked again later, and the program says so without a word of a run', async () => {
  const quiet = await t.start({ parts: () => [] })
  await recordedRun(quiet, { caseKey: 'Ada Example' })
  await t.owner`insert into run_facts_left (area_id, before_at, before_id) values ('finance', 'infinity', '')`
  await t.owner`alter table run_facts_left rename to away`
  const program = await t.start({ parts: (base) => [countingPart(base)] }, t.settings(withFeatures('runs')))
  await until('it has said it', () => t.lines.some(({ event }) => event === 'counting_failed'))
  expect(JSON.stringify(t.lines.filter(({ event }) => event === 'counting_failed'))).not.toContain('Ada')
  await t.owner`alter table away rename to run_facts_left`
  // a stop does not wait until it asks again
  const began = performance.now()
  await program.stop()
  expect(performance.now() - began).toBeLessThan(3_000)
})
