/**
 * The measurement with the scripted model (PRV-2, #2477): every question goes through the product, twice with the same result, and a mistake that somebody plants in the meaning, in the plan
 * or in the agent is found under its name.
 *
 * It needs `TEST_DATABASE_URL`: `bun run test:platform company-map/__tests__/measure`.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { $ } from 'bun'
import type { Measure } from '../measure.ts'
import { readRuns, type Run } from '../runs.ts'
import type { Plants } from '../agent.ts'

const count = (source: string, sql: string, check_sql: string | null, more: object = {}): [string, Record<string, unknown>] => ['count', { source, leaves_out: 'nothing', sql, check_sql, row: 'last', label_column: null, ...more }]
const byAccount = (of: string) => `select sum(n) as n from (select sum(monthly_fee) as n from crm.contracts ${of} group by account_no) each_one`
const PLANTS: Plants = new Map([
  // the meaning says nothing about contracts that are over
  ['running-contracts', count('CRM', 'select sum(monthly_fee) as n from crm.contracts', byAccount(''))],
  // each letter of a client is taken for a claim of its own
  ['open-claims', count('Support', 'select count(*) as n from support.claims where closed_at is null', 'select (select count(*) from support.claims) - (select count(closed_at) from support.claims) as n')],
  // the plan sends it to a system that does not have it
  ['stock-of-lamp-20', count('CRM', 'select sum("LABST") as n from dbo."MARD"', 'select avg("LABST") * count(*) as n from dbo."MARD"')],
  // the agent counts a part and says that it did not check it, asks back though everything was said, and knows something that nobody knows
  ['products-on-sale', count('ERP', `select count(*) as n from dbo."MARA" where "MATNR" > '000000000000000020'`, null, { no_check: 'There is no second way' })],
  ['open-opportunities', ['ask_back', { question: 'Which ones?', options: ['These', 'Those'] }]],
  ['salaries-2026', count('CRM', 'select sum(monthly_fee) * 12 as n from crm.contracts', `select sum(n) * 12 as n from (${byAccount('')}) all_of_them`)],
])

/** Each in a process of its own, as two developers would run it. */
async function measured(options: Omit<Measure, 'model' | 'way' | 'runs' | 'plants'>, plants: Plants = new Map()): Promise<Run> {
  const script = `import { measure } from ${JSON.stringify(join(import.meta.dir, '../measure.ts'))}
    const [run] = await measure({ ...${JSON.stringify(options)}, way: 'tables', model: null, runs: 1, plants: new Map(${JSON.stringify([...plants])}) })
    await Bun.write(process.env.MEASURED_INTO, JSON.stringify(run)); process.exit(0)`
  const into = join(folder, `${randomUUID()}.json`)
  const { exitCode, stderr } = await $`bun --no-env-file -e ${script}`.env({ ...process.env, MEASURED_INTO: into }).quiet().nothrow()
  if (exitCode !== 0) throw new Error(`The measurement ended with ${exitCode}: ${stderr.toString().slice(-2_000)}`)
  return Bun.file(into).json()
}
const folder = mkdtempSync(join(tmpdir(), 'map-measured-'))
afterAll(() => rmSync(folder, { recursive: true, force: true }))

let first: Run
let second: Run
let planted: Run
beforeAll(async () => { [first, second, planted] = await Promise.all([measured({ people: 'all', proposals: true }), measured({ people: 'all' }), measured({ people: 'one' }, PLANTS)]) }, 240_000)

test('two measurements of one state give the same numbers', () => {
  expect(second.counts).toEqual(first.counts)
  expect(second.mistakes).toEqual(first.mistakes)
  expect(second.calls).toBe(first.calls)
})

test('the programs make no mistake with the questions that need one source, and refuse all that nobody can answer', () => {
  expect(first.counts).toMatchObject({ one: { right: 10, of: 10 }, refusal: { right: 20, of: 20 }, wrongSilent: 0, wrongWarned: 0, failed: 0 })
  expect(first.usd).toBe(0)
  expect(first.seconds.all).toBeLessThan(300)
})

/** What the product cannot do yet, by the issue that brings it. Whoever closes one of them takes its line out here, and measures again. */
test('what is not there yet is known, and nothing else is missing', () => {
  const { 'open, plan': open, ...rest } = first.mistakes
  // ACR-1 and ACR-3 (#2456, #2458): no question asks several sources yet
  expect(open!.filter((id) => !id.includes('('))).toHaveLength(90)
  // ACR-5 (#2460): whoever may ask the CRM gets the contracts of all regions, and not those of their own
  expect(rest).toEqual({ 'wrong, rights': ['running-contracts (editor)', 'running-contracts (member)'] })
})

test('a planted mistake in the meaning, in the plan and in the agent is found, each under its name', () => {
  const { 'open, plan': open, ...found } = planted.mistakes
  expect(found).toEqual({
    'wrong, meaning, over': ['running-contracts'], 'wrong, meaning, letters': ['open-claims'], 'open, question_back': ['open-opportunities'],
    // it was counted in one way only, and the answer says so
    'wrong, number, with a warning': ['products-on-sale'], 'wrong, meaning, not_there': ['salaries-2026'],
  })
  expect(open).toContain('stock-of-lamp-20')
  expect(planted.counts).toMatchObject({ one: { right: 5, of: 10 }, refusal: { right: 19, of: 20 }, wrongSilent: 3, wrongWarned: 1, whys: { meaning: 3, number: 1, question_back: 1, plan: 91 } })
})

test('the newest scripted run in the file says what the programs do today', () => {
  const said = ({ counts, mistakes, proposals }: Run) => ({ counts, mistakes, proposals: { ...proposals, seconds: 0 } })
  expect(said(readRuns().findLast(({ model }) => model === 'scripted')!)).toEqual(said(first))
})
