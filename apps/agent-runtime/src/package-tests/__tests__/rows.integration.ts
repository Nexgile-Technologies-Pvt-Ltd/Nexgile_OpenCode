/**
 * Questions about tables in a test, and the rows that have to come back (DAT-6), in the real program: the example `figures`, whose warehouse nobody has here, and
 * `targets`, whose tables came with it. The model follows a script; the check of its query, the rows of each role and the engine are those of a real question.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { runTests } from '@nexgile/agent-runtime/evals'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import type { ScriptAnswer } from './scripted-model.ts'

setDefaultTimeout(60_000)

let world: BenchWorld
let bench: ProgramBench
beforeAll(async () => {
  world = await startBenchWorld()
  bench = world.bench({ rooms: 12 })
}, 120_000)
afterAll(async () => {
  await bench?.close()
  await world?.stop()
}, 60_000)

/** The queries that the agent asks one after the other, and then its answer. */
const asks = (tool: string, ...queries: string[]) => {
  world.model.script = ({ answers }) => (answers.length < queries.length ? { tool, input: { query: queries[answers.length]! } } : { says: 'Here it is [source 1].' })
}
const packageWith = (name: string, files: Record<string, string>): AgentPackage => {
  const all = new Map(exampleFiles(name))
  for (const [file, text] of Object.entries(files)) all.set(file, new TextEncoder().encode(text))
  const read = readPackage(all)
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}

const ORDERS = `id: best-customers
title: Who has bought the most
agent: figures
at: 2027-06-01T09:00:00Z
person: { account: mia@acme.test, roles: [role:finance-lead] }
start:
  warehouse:
    order:
      - { order_no: O-1, order_day: 2027-03-01T10:00:00Z, customer: C-1, region: DE, net_amount: "100.10", state: shipped, sales_person: mia@acme.test }
      - { order_no: O-2, order_day: 2027-03-02T10:00:00Z, customer: C-2, region: AT, net_amount: "250.00", state: open, sales_person: tom@acme.test }
      - { order_no: O-3, order_day: 2027-04-02T10:00:00Z, customer: C-1, region: DE, net_amount: "200.20", state: shipped, sales_person: tom@acme.test }
      - { order_no: O-4, order_day: 2027-04-02T10:00:00Z, customer: C-2, region: DE, net_amount: "999.00", state: cancelled, sales_person: mia@acme.test }
    customer: [{ customer_no: C-1, name: Example Ltd }, { customer_no: C-2, name: Beispiel AG }]
input: {}
talk:
  - says: Who has bought the most this year?
    answer: { rows: [[Example Ltd, "300.30"], [Beispiel AG, 250]], in_order: true }
expect: { state: done }
`
const BEST = "SELECT c.name, turnover FROM order o JOIN customer c ON o.customer = c.customer_no WHERE during('this year') GROUP BY c.name ORDER BY turnover DESC"

describe('rows of a database that nobody has here', () => {
  const run = async (text = ORDERS, more: Record<string, string> = {}) => {
    const { results } = await runTests(bench, packageWith('figures', { 'tests/best-customers.yaml': text, ...more }), { only: ['best-customers'], judge: bench.judge })
    return results[0]!
  }

  test('are asked in its place, with the meaning of the numbers, the links and the day of the test', async () => {
    asks('ask-figures', BEST)
    expect(await run()).toMatchObject({ result: 'passed', failures: [], problem: null, notes: [] })
  })

  test('that come back otherwise fail the test, with what is missing', async () => {
    asks('ask-figures', BEST.replace('turnover FROM', 'sum(net_amount) FROM').replace("during('this year')", "during(o.order_day, 'this year')").replace('ORDER BY turnover', 'ORDER BY 2'))
    const { result, failures } = await run()
    expect([result, failures.map(({ message }) => message)]).toEqual(['failed', [
      'The answer to the message 1 ("Who has bought the most this year?") has not the rows that have to come back. The question gave 2 rows, and 2 rows should come back. Missing: (Beispiel AG, 250). Not expected: (Beispiel AG, 1249).',
    ]])
    asks('ask-figures', BEST.replace('DESC', 'ASC'))
    expect((await run()).failures[0]!.message).toContain('gave the rows in another order: (Beispiel AG, 250), (Example Ltd, 300.3).')
    asks('ask-figures')
    expect((await run()).failures[0]!.message).toContain('rests on no table')
  })

  test('are seen by each person as the map says it: the rows of a role, and those of their own', async () => {
    asks('ask-figures', BEST)
    const seen = (role: string, rows: string) => run(ORDERS.replace('role:finance-lead', role).replace(/rows: .*, in_order: true/, `rows: ${rows}`))
    expect(await seen('role:sales-de', '[[Example Ltd, "300.30"]]')).toMatchObject({ result: 'passed', failures: [] })
    expect(await seen('role:sales-at', '[[Beispiel AG, 250]]')).toMatchObject({ result: 'passed', failures: [] })
    expect(await seen('role:sales-person', '[[Example Ltd, "100.10"]]')).toMatchObject({ result: 'passed', failures: [] })
  })

  test('hold for this test alone: the next one with other rows gets its own, side by side, and a table without rows is empty', async () => {
    asks('ask-figures', 'SELECT count(*) FROM order')
    const count = (id: string, rows: string, says: number) => ORDERS.replace('id: best-customers', `id: ${id}`).replace(/ {4}order:\n(?: {6}.*\n)+/, rows).replace(/rows: .*, in_order: true/, `rows: [[${says}]]`)
    const two = '    order: [{ order_no: O-1 }, { order_no: O-2 }]\n'
    const { results } = await runTests(bench, packageWith('figures', { 'tests/none.yaml': count('none', '', 0), 'tests/two.yaml': count('two', two, 2), 'tests/two-again.yaml': count('two-again', two, 2) }))
    expect(results.map(({ test, result, failures }) => [test, result, failures])).toEqual([['none', 'passed', []], ['two-again', 'passed', []], ['two', 'passed', []]])
  })

  test('a query that is wrong is refused as always, and the agent asks again', async () => {
    asks('ask-figures', 'SELECT contact FROM customer', BEST)
    expect(await run()).toMatchObject({ result: 'passed', failures: [] })
  })

  test('nothing else of that database is there: another read of it has to be recorded, and the test says so', async () => {
    const read = `id: stock-of-parts
title: Stock of parts
connection: warehouse
call: { table: trade.stock, columns: { part: part_no }, limit: 10 }
input: { type: object, properties: {} }
output: { type: array, items: { type: object, properties: { part: { type: string } }, required: [part] } }
state: approved
source: { kind: database, ref: warehouse, place: trade.stock }
owner: role:sales-head
valid: { from: 2027-01-01, until: null }
`
    const agent = new TextDecoder().decode(exampleFiles('figures').get('agents/figures.yaml')).replace('tools: [read:ask-figures]', 'tools: [read:ask-figures, read:stock-of-parts]')
    world.model.script = ({ answers }): ScriptAnswer => {
      if (answers.length === 0) return { tool: 'stock-of-parts', input: {} }
      return answers.length === 1 ? { tool: 'ask-figures', input: { query: BEST } } : { says: 'Here it is [source 1].' }
    }
    const policy = new TextDecoder().decode(exampleFiles('figures').get('policies/figures.cedar')).replaceAll('ask-figures', 'stock-of-parts')
    const more = { 'ontology/reads/stock-of-parts.yaml': read, 'agents/figures.yaml': agent, 'policies/stock.cedar': policy }
    const alone = await run(ORDERS, more)
    expect([alone.result, alone.problem, alone.notes]).toEqual(['passed', null, ['The read "stock-of-parts" was asked with {}, and no answer to it is recorded. Add it to "recorded", or leave out what does not matter in "with" of an answer that is there.']])
    expect(await run(ORDERS.replace('input: {}\n', 'input: {}\nrecorded: [{ read: stock-of-parts, gave: [{ part: P-1 }] }]\n'), more)).toMatchObject({ result: 'passed', notes: [] })
  })
})

test('the tables of the package itself are asked as they are, and only those that the test names hold its rows', async () => {
  asks('ask-targets', 'SELECT t.country, sum(t.amount), o.city FROM target t JOIN office o ON t.country = o.country GROUP BY t.country, o.city ORDER BY 2 DESC')
  const text = new TextDecoder().decode(exampleFiles('targets').get('tests/target-of-each-country.yaml'))
  const own = text.replace(/start:\n(?: {2,}.*\n)+/, '').replace('id: target-of-each-country', 'id: as-they-are').replace('[[DE, "300.50"], [AT, 50]]', '[[DE, "1285000.50", Hamburg], [AT, 495000, "Linz, Vienna"], [CH, 655000, Zürich]]').replace('      in_order: true\n', '')
  const { results } = await runTests(bench, packageWith('targets', { 'tests/as-they-are.yaml': own }))
  expect(results.map(({ test, failures, problem }) => [test, problem, failures.map(({ message }) => message)])).toEqual([['as-they-are', null, []], ['target-of-each-country', null, []]])
})
