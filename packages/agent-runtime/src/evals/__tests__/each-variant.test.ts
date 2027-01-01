/** One test of a decision table over several of its variants (STP-2): one result, and what came of each variant. */
import { expect, test } from 'bun:test'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { countries, variantOf } from '../../interpreter/__tests__/countries.ts'
import { caseRunsOf, runTest, runTests } from '../index.ts'
import { MemoryBench } from './memory-bench.ts'

const pkg = countries()
const everywhere = pkg.tests['four-hundred-everywhere']!
const run = (test: PackageTest, of: AgentPackage = pkg, bench = new MemoryBench()) => runTest(bench, of, test, { longestMs: 5_000 })
const short = (each: Awaited<ReturnType<typeof run>>['each']) => each?.map(({ variant, title, result }) => [variant, title, result])

test('the tests of the example pass, and each variant is a case of its own', async () => {
  const bench = new MemoryBench()
  const { results, passed } = await runTests(bench, pkg)
  expect(results.filter(({ result }) => result !== 'passed')).toEqual([])
  expect(passed).toBe(5)
  const { each, runId, failures, problem } = results.find(({ test }) => test === 'four-hundred-everywhere')!
  expect(short(each)).toEqual([['basis', null, 'passed'], ['austria', 'Austria', 'passed'], ['switzerland', 'Switzerland and Liechtenstein', 'passed'], ['france', 'France', 'passed']])
  expect({ runId, failures, problem }).toEqual({ runId: each![0]!.runId, failures: [], problem: null })
  // four, three and two variants, and two tests of the workflow
  expect([bench.rooms.length, bench.openNow]).toEqual([4 + 3 + 2 + 2, 0])
  // a test about one case says nothing about variants
  expect(results.find(({ test }) => test === 'from-austria')!.each).toBeUndefined()
})

test('it says in which variant it fails, and which ones are right', async () => {
  const changed = countries((rules) => void (variantOf(rules, 'refund-by-country', 'switzerland').cells = { small: { then: { decision: 'refuse' } } }))
  const result = await run(everywhere, changed)
  expect(short(result.each)?.filter(([, , one]) => one !== 'passed')).toEqual([['switzerland', 'Switzerland and Liechtenstein', 'failed']])
  expect(result).toMatchObject({ result: 'failed', problem: null, runId: result.each![2]!.runId })
  expect(result.failures.map(({ message }) => message)).toEqual([expect.stringMatching(/^In the variant "Switzerland and Liechtenstein": .*"pay"/)])
  // the table shows it without the name before it
  expect(result.each![2]!.failures[0]!.message).not.toContain('In the variant')
})

test('a change of the basis shows in the basis and in each variant that takes the cell from it', async () => {
  const changed = countries((rules) => void (rules['refund-by-country']!.table!.rows[0]!.when.amount = { at_most: '350.00' }))
  const result = await run(everywhere, changed)
  expect(result.each!.filter(({ result }) => result === 'failed').map(({ variant }) => variant)).toEqual(['basis', 'switzerland', 'france'])
  expect(result.failures[0]!.message).toStartWith('In the basis: ')
})

test('a variant that nobody approved fails its own case alone, and one that is not there could not run', async () => {
  const draft = countries((rules) => void (variantOf(rules, 'refund-by-country', 'france').state = 'draft'))
  const result = await run(everywhere, draft)
  expect(short(result.each)!.map(([, , one]) => one)).toEqual(['passed', 'passed', 'passed', 'failed'])
  expect(result.failures.map(({ message }) => message).join(' ')).toContain('In the variant "France"')
  const gone = await run({ ...everywhere, variants: { in: ['basis', 'gone'] } })
  expect(gone).toMatchObject({ result: 'could_not_run', failures: [], problem: { code: 'bad_test', message: 'In "gone": The table of the rule "refund-by-country" has no variant "gone".' } })
  expect(short(gone.each)).toEqual([['basis', null, 'passed'], ['gone', null, 'could_not_run']])
})

test('a failure says more than a variant that could not run, and several runs count each time as one', async () => {
  const wrong = { ...everywhere, variants: { in: ['gone', 'austria'] } }
  expect(await run(wrong)).toMatchObject({ result: 'failed', problem: { code: 'bad_test' }, failures: [{ message: expect.stringContaining('Austria') }] })
  const report = await runTests(new MemoryBench(), { ...pkg, tests: { [everywhere.id]: everywhere } }, { runs: 3 })
  expect([report.passed, report.results.length]).toEqual([3, 3])
  expect(caseRunsOf(report)).toMatchObject([{ caseId: everywhere.id, runs: [{ result: 'passed' }, { result: 'passed' }, { result: 'passed' }] }])
})

test('whoever stops it does not wait for the variants that are left', async () => {
  const stop = new AbortController()
  const bench = new MemoryBench({ change: () => stop.abort(new Error('stopped')) })
  await expect(runTest(bench, pkg, everywhere, { signal: stop.signal })).rejects.toThrow('stopped')
  expect([bench.rooms.length, bench.openNow]).toEqual([1, 0])
})
