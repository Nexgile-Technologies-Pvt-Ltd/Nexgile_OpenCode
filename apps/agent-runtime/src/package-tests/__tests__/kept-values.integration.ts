/** What workflows keep between their runs, in the tests of a package and with the program itself (#2084). */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { lettersFiles } from '../../__tests__/letters.ts'
import { withFeatures } from '../../__tests__/test-program.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const read = readPackage(lettersFiles())
if (!read.ok) throw new Error(JSON.stringify(read.problems))
const LETTERS = read.package.model
let world: BenchWorld
let bench: ProgramBench
beforeAll(async () => {
  world = await startBenchWorld()
  bench = world.bench({ rooms: 30 }, world.settings(withFeatures('memory')))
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

test('a test that expects something else fails, and says what is kept', async () => {
  const one = LETTERS.tests['two-numbers-become-one']!
  const wrong = await run(named(
    { ...one, id: 'another-value', expect: { ...one.expect, kept: [{ name: 'letters-of-customer', key: 'C-7', is: null }, { name: 'letters-of-customer', key: 'C-1', is: 8 }] } } as PackageTest,
    { ...one, id: 'still-there', expect: { ...one.expect, kept: [{ name: 'letters-of-customer', key: 'C-7', is: 6 }, { name: 'letters-of-customer', key: 'C-1', is: 7 }] } } as PackageTest,
  ))
  expect(wrong).toMatchSnapshot()
}, 60_000)
