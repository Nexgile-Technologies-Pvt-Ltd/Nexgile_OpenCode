/** What workflows keep between their runs, in the tests of a package and with the program itself (#2084). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import { featuresOf } from '@nexgile/agent-runtime/releases'
import { readPackage } from '@nexgile/agent-spec/files'
import { type AgentPackage, CASE_OF_TEST, type PackageTest } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { lettersFiles } from '../../__tests__/letters.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const read = readPackage(lettersFiles())
if (!read.ok) throw new Error(JSON.stringify(read.problems))
const LETTERS = read.package.model
let world: BenchWorld
let bench: ProgramBench
beforeAll(async () => {
  world = await startBenchWorld()
  // the area itself has none of the parts that the package needs: a test has them all the same
  bench = world.bench({ rooms: 30 }, world.settings())
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)

async function run(tests: AgentPackage['tests']): Promise<Record<string, [string, string | null, string[]]>> {
  const { results } = await runTests(bench, { ...LETTERS, tests }, {})
  return Object.fromEntries(results.map(({ test: name, result, problem, failures }) => [name, [result, problem?.message ?? null, failures.map(({ message }) => message)]]))
}
const named = (...tests: PackageTest[]) => Object.fromEntries(tests.map((one) => [one.id, one]))

test('the tests of the example pass: each begins with what it says, and sees nothing of the one before', async () => {
  const passed = Object.fromEntries(Object.keys(LETTERS.tests).map((name) => [name, ['passed', null, []]]))
  expect(await run(LETTERS.tests)).toEqual(passed as never)
  // once more, in the rooms that the first ones have used
  expect(await run(LETTERS.tests)).toEqual(passed as never)
}, 60_000)

test('a package that asks its area for more than that is tested too: tries of a schedule', async () => {
  const pkg = structuredClone(LETTERS)
  pkg.workflows['one-letter']!.triggers.push({ id: 'nightly', kind: 'schedule', cron: '0 3 * * *', when_missed: 'never', input: { number: 1, customer: 'C-1' }, try_again: { times: 2, errors: ['any'], longer: false } } as never)
  expect(featuresOf(pkg)).toEqual(['memory', 'schedules'])
  const { results } = await runTests(bench, pkg, {})
  expect(results.map(({ test: name, result, problem }) => [name, result, problem?.message ?? null])).toEqual(Object.keys(LETTERS.tests).map((name) => [name, 'passed', null]))
}, 60_000)

test('a test that expects something else fails, and says what is kept', async () => {
  const one = LETTERS.tests['two-numbers-become-one']!
  const wrong = await run(named(
    { ...one, id: 'another-value', expect: { ...one.expect, kept: [{ name: 'letters-of-customer', key: 'C-7', is: null }, { name: 'letters-of-customer', key: 'C-1', is: 8 }] } } as PackageTest,
    { ...one, id: 'still-there', expect: { ...one.expect, kept: [{ name: 'letters-of-customer', key: 'C-7', is: 6 }, { name: 'letters-of-customer', key: 'C-1', is: 7 }] } } as PackageTest,
  ))
  expect(wrong).toMatchSnapshot()
}, 60_000)

test('what is kept for each case is named by the case that the test has made', async () => {
  const pkg = structuredClone(LETTERS)
  pkg.workflows['one-letter']!.kept!['letters-of-customer']!.key = '${run.caseId}'
  const letter = (id: string, kept: object[]): PackageTest => ({ id, title: id, workflow: 'one-letter', input: { number: 12, customer: 'C-1' }, expect: { result: 'first-letter', kept: [{ name: 'customers', is: ['C-1'] }, ...kept] } }) as PackageTest
  const key = CASE_OF_TEST
  const { results } = await runTests(bench, { ...pkg, tests: named(
    letter('right', [{ name: 'letters-of-customer', key, is: 1 }]),
    letter('another-value', [{ name: 'letters-of-customer', key, is: 2 }]),
    letter('not-named', []),
  ) }, {})
  expect(results.map(({ test: name, failures }) => [name, failures.map(({ message }) => message)])).toEqual([
    ['right', []],
    ['another-value', ['"letters-of-customer" for "${run.caseId}" keeps 1 at the end, and the test expects 2']],
    ['not-named', ['"letters-of-customer" was changed, and the test does not name it']],
  ])
}, 60_000)
