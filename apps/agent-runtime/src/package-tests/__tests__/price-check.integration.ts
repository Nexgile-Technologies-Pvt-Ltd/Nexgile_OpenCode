/** The tests of the package `price-check`, in which several people outside the company have to say yes (STP-3): eight suppliers, and one of each group at a customer. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { type PurchasingSystem, startPurchasing } from '../../__tests__/purchasing-system.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

const PRICE_CHECK = readPackage(exampleFiles('price-check')).package.model as AgentPackage
let world: BenchWorld
let purchasing: PurchasingSystem
let bench: ProgramBench

beforeAll(async () => {
  world = await startBenchWorld()
  purchasing = startPurchasing()
  bench = world.bench({}, world.settings((text) => text.replace(/ {6}ledgerly:\n(?: {8}.*\n)+/, `      purchasing: { kind: http, settings: { url: "${purchasing.url}", sign_in: none }, test: { worlds: "${purchasing.worlds}", system: purchasing } }\n`)))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await Promise.all([purchasing?.stop(), world?.stop()])
}, 60_000)

const saysOf = ({ test, result, problem, failures }: TestResult) => [test, result, problem && `${problem.code}: ${problem.message}`, failures.map(({ message }) => message)]
const run = async (id: string, change: Partial<PackageTest>) => {
  const { results } = await runTests(bench, { ...PRICE_CHECK, tests: { [id]: { ...PRICE_CHECK.tests[id]!, ...change } as PackageTest } })
  return saysOf(results[0]!)
}
const said = (...all: Array<'yes' | 'no'>) => all.map((answer) => ({ step: 'ask-suppliers', by: 'outside' as const, value: { answer } }))

test('all of them pass, and nothing was asked of the system that everybody uses', async () => {
  const { results } = await runTests(bench, PRICE_CHECK)
  expect(results.map(saysOf)).toEqual(Object.keys(PRICE_CHECK.tests).map((id) => [id, 'passed', null, []]))
  expect(purchasing.booked).toEqual([])
}, 60_000)

test('two yes do not make three, and the fourth answer after the third yes is not taken', async () => {
  const two = await run('three-say-yes', { answers: said('yes', 'yes') })
  expect(two.slice(0, 2)).toEqual(['three-say-yes', 'failed'])
  const late = await run('three-say-yes', { answers: said('yes', 'yes', 'yes', 'yes') })
  expect(late.slice(0, 2)).toEqual(['three-say-yes', 'failed'])
}, 60_000)

test('five no leave three who can still say yes, and they do', async () => {
  expect(await run('three-say-yes', { answers: said('no', 'no', 'no', 'no', 'no', 'yes', 'yes', 'yes') })).toEqual(['three-say-yes', 'passed', null, []])
}, 60_000)

test('a buyer who answers in their place settles it alone', async () => {
  expect(await run('three-say-yes', { answers: [{ step: 'ask-suppliers', by: 'role:buyer', value: { answer: 'yes' } }] })).toEqual(['three-say-yes', 'passed', null, []])
  expect(await run('six-say-no', { answers: [{ step: 'ask-suppliers', by: 'role:buyer', value: { answer: 'no' } }] })).toEqual(['six-say-no', 'passed', null, []])
}, 60_000)

test('one who does not answer the question at all counts as a no', async () => {
  const none = { step: 'ask-suppliers', by: 'outside' as const, answer: 'no' as const, reason: 'We do not make this part.' }
  expect(await run('three-say-yes', { answers: [none, none, ...said('yes', 'yes', 'yes')] })).toEqual(['three-say-yes', 'passed', null, []])
}, 60_000)

test('two say yes and nobody else answers: a buyer decides, or it is over after five days', async () => {
  const rest = { step: 'ask-suppliers', by: 'outside' as const, answer: 'none' as const }
  expect(await run('three-say-yes', { answers: [...said('yes', 'yes'), rest, { step: 'ask-suppliers', by: 'role:buyer', value: { answer: 'yes' } }] })).toEqual(['three-say-yes', 'passed', null, []])
  const over = await run('three-say-yes', { answers: [...said('yes', 'yes'), rest], expect: { state: 'failed', actions: [{ action: 'set-price', times: 0 }] } })
  expect(over).toEqual(['three-say-yes', 'passed', null, []])
}, 60_000)
