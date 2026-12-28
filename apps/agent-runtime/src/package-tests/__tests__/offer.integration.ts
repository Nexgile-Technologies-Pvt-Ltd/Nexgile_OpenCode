/** The tests of the package `offer`, in which people outside the company answer: nobody gets an email in a test, and "by: outside" answers in their place. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { type SalesSystem, startSales } from '../../__tests__/sales-system.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const OFFER = readPackage(exampleFiles('offer')).package.model as AgentPackage
let world: BenchWorld
let sales: SalesSystem
let bench: ProgramBench

beforeAll(async () => {
  world = await startBenchWorld()
  sales = startSales()
  bench = world.bench({}, world.settings((text) => text.replace(/ {6}ledgerly:\n(?: {8}.*\n)+/, `      sales: { kind: http, settings: { url: "${sales.url}", sign_in: none }, test: { worlds: "${sales.worlds}", system: sales } }\n`)))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([sales?.stop(), world?.stop()])
}, 60_000)

const saysOf = ({ test, result, problem, failures }: TestResult) => [test, result, problem && `${problem.code}: ${problem.message}`, failures.map(({ message }) => message)]
const run = async (id: string, change: Partial<PackageTest>, pkg = OFFER) => {
  const { results } = await runTests(bench, { ...pkg, tests: { [id]: { ...OFFER.tests[id]!, ...change } as PackageTest } })
  return saysOf(results[0]!)
}

test('all of them pass, and nothing was asked of the system that everybody uses', async () => {
  const { results } = await runTests(bench, OFFER)
  expect(results.map(saysOf)).toEqual(Object.keys(OFFER.tests).map((id) => [id, 'passed', null, []]))
  expect(sales.booked).toEqual([])
}, 60_000)

test('an answer from outside where nobody outside is asked is a failure of the test', async () => {
  const start = { sales: { offers: [{ ...(OFFER.tests['customer-says-yes']!.start!.sales as { offers: object[] }).offers[0]!, contact: 'nobody' }] } } as never
  const loose = structuredClone(OFFER)
  ;(loose.reads['get-offer']!.output as { properties: Record<string, unknown> }).properties.contact = { type: 'string' }
  expect(await run('customer-says-yes', { start }, loose)).toEqual(['customer-says-yes', 'failed', null, expect.arrayContaining([expect.stringContaining('because the case has no email address that can be used')])])
  const answers = OFFER.tests['auditor-says-no']!.answers!.map((answer) => ({ ...answer, by: 'outside' as const }))
  expect(await run('auditor-says-no', { answers })).toEqual(['auditor-says-no', 'failed', null, expect.arrayContaining(['The answer of "outside" was not taken: Nobody outside is asked here: the step has no "outside".'])])
}, 60_000)
