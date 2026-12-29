/**
 * The tests of a package whose agent works on a computer (SBX-4), with the whole program: the portal comes from the test itself, so nobody needs a
 * box, and no request leaves. The desk, its rules, the people and the record are the real ones.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { runTests, type TestReport } from '@nexgile/agent-runtime/evals'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { buyer, orderIn, pagesOf, pricesIn, uses } from '../../__tests__/portal-desk.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'

let world: BenchWorld
let bench: ProgramBench
beforeAll(async () => {
  world = await startBenchWorld()
  world.model.script = (asked) => {
    const pages = pagesOf(asked)
    // a page that is not allowed, or an order that nobody wants
    if (/is not on the list of the sites|A person said no/.test(pages.at(-1)!)) return { says: { prices: pricesIn(pages), note: 'It went no further.' } }
    const next = orderIn(asked) !== null && /- button "Order"/.test(pages.at(-1)!) ? uses('press', { on: 'Order' }) : buyer(asked)
    return typeof next === 'string' ? { says: JSON.parse(next) } : next
  }
  bench = world.bench({}, world.settings((text) => text.replace(/^( +)connections:$/m, '$1features: [chat, computers, files, web]\n$&')))
}, 60_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)

const PAGE = (path: string, title: string, text: string, more = '') => `{ address: "https://portal.example.test${path}", title: "${title}", text: "${text}"${more} }`
const ORDER = PAGE('/order?article=NW-1001', 'Order', 'Screw M8x40\\n\\n[Order](https://portal.example.test/orders)')
const ORDERED = PAGE('/orders', 'Thank you', 'Your order has the number A-7.', ', sends: buy')
const packageWith = (tests: Record<string, string> = {}): AgentPackage => {
  const more = Object.entries(tests).map(([id, text]): [string, Uint8Array] => [`tests/${id}.yaml`, new TextEncoder().encode(`id: ${id}\ntitle: ${id}\nworkflow: prices\nat: 2027-02-01T09:00:00Z\n${text}`)])
  const read = readPackage(new Map([...exampleFiles('supplier-portal'), ...more]))
  if (!read.ok) throw new Error(JSON.stringify(read.problems))
  return read.package.model
}
const saysOf = ({ results }: TestReport) => Object.fromEntries(results.map(({ test: id, result, problem, failures }) => [id, [result, problem ? `${problem.code}: ${problem.message}` : null, failures.map(({ message }) => message)]]))
const PASSED = ['passed', null, []]

test('the price list over two pages, an order that a person allows, one that a person does not allow, and a portal that does not answer', async () => {
  const order = `input: { number: P-2, order: { article: NW-1001, pieces: 5 } }\nstart: { portal: [${PAGE('/prices', 'Prices', 'NW-1001 Screw M8x40, box of 100: EUR 12.40')}, ${ORDER}, ${ORDERED}] }\n`
  const pkg = packageWith({
    ordered: `${order}answers: [{ step: fetch, by: role:purchasing, answer: "yes", after: 2h }]\nexpect: { result: ready, output: ["\${output.order} == \\"A-7\\"", "len(\${output.prices}) == 1"] }\n`,
    'not-ordered': `${order}answers: [{ step: fetch, by: role:purchasing, answer: "no" }]\nexpect: { result: ready, output: ["is_missing(\${output.order})"] }\n`,
    'other-site': `input: { number: P-3 }\nstart: { portal: [${PAGE('/prices', 'Prices', 'NW-1001 Screw M8x40, box of 100: EUR 12.40\\n\\n[Next page](https://prices.example.net/2)')}] }\nexpect: { result: ready, output: ["len(\${output.prices}) == 1"] }\n`,
  })
  expect(saysOf(await runTests(bench, pkg))).toEqual({ 'two-pages': PASSED, ordered: PASSED, 'not-ordered': PASSED, 'other-site': PASSED })
}, 60_000)
