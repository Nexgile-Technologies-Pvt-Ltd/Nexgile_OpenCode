/** Tests of a package that asks the facts of a knowledge base (KBS-9): each test brings its documents and what they say, and no model reads them. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { runTests, type TestReport } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import { dataIn, type Script, type ScriptAnswer } from './scripted-model.ts'

const FIXTURE = join(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1/waiting-orders')
const FILES = new Map([...new Bun.Glob('**/*').scanSync(FIXTURE)].map((file) => [file.replaceAll('\\', '/'), readFileSync(join(FIXTURE, file), 'utf8')]))

const paths: string[] = []
/** As the agent it asks the facts once and gives the orders. As the one who writes the path it goes from a part to the orders. */
const asksTheFacts: Script = (asked): ScriptAnswer => {
  const { system, tools, asked: [text = ''], answers } = asked
  if (system.includes('You write the path')) {
    paths.push(text)
    return { says: /\d+\. part "/.test(text) ? '{"start": 1, "path": [{"link": "is_built_into"}, {"link": "waits_for", "back": true}], "answer": "order"}' : '{"cannot": true}' }
  }
  if (answers.length === 0 && tools.includes('ask-plant')) return { tool: 'ask-plant', input: { question: String(asked.input.question) } }
  const rows = answers[0]!.includes('<data-') ? (dataIn(answers[0]!) as unknown as Array<{ answer: string | null; title: string; words: string }>) : []
  const orders = rows.flatMap(({ answer }) => (answer === null ? [] : [answer]))
  return { says: { answer: orders.length === 0 ? 'I do not know.' : `${orders.join(', ')}: ${rows.map(({ title }) => title).join(', ')}`, orders } }
}

let world: BenchWorld
let bench: ProgramBench | null = null
beforeAll(async () => void (world = await startBenchWorld()), 60_000)
beforeEach(() => {
  world.model.script = asksTheFacts
  paths.length = 0
})
afterEach(async () => {
  await bench?.close()
  bench = null
}, 60_000)
afterAll(() => world?.stop(), 60_000)

function packageWith(tests: Record<string, string> | null, files: Record<string, string> = {}): AgentPackage {
  const all = new Map([...FILES].filter(([file]) => tests === null || !file.startsWith('tests/')))
  for (const [id, text] of Object.entries(tests ?? {})) all.set(`tests/${id}.yaml`, `id: ${id}\ntitle: ${id}\nworkflow: part-question\nat: 2027-02-01T09:00:00Z\n${text}`)
  for (const [file, text] of Object.entries(files)) all.set(file, text)
  const read = readPackage(new Map([...all].map(([file, text]) => [file, new TextEncoder().encode(text)])))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}
const run = async (pkg: AgentPackage): Promise<TestReport> => {
  const report = await runTests((bench = world.bench()), pkg)
  await bench.close()
  bench = null
  return report
}
const saysOf = ({ results }: TestReport) => results.map(({ test, result, problem, failures }) => [test, result, ...(problem ? [`${problem.code}: ${problem.message}`] : []), ...failures.map(({ message }) => message)])

const MIA = 'person: { account: mia, roles: [role:employee] }\n'
const INPUT = 'input: { question: "Which orders wait because of part P-20?" }\n'
const LIST = '{ title: Parts list, text: "Part P-20 is built into unit U-1.", facts: [{ from: P-20, from_kind: Part, relation: is built into, to: U-1, to_kind: Unit, words: Part P-20 is built into unit U-1. }] }'
const book = (order: string, more = '') => `{ title: Order book, text: "Order ${order} waits for unit U-1.", facts: [{ from: "${order}", from_kind: Order, relation: waits for, to: U-1, to_kind: Unit, words: "Order ${order} waits for unit U-1." }]${more} }`
const start = (...documents: string[]) => `start: { plant: [${documents.join(', ')}] }\n`
const gives = (answer: string) => `expect: { result: answered, output: ['\${output.answer} == "${answer}"'] }\n`

describe('a package that asks the facts of a knowledge base', () => {
  test('its own test passes: the order stands in one document, and the part in another', async () => {
    expect(saysOf(await run(packageWith(null)))).toEqual([['order-behind-a-part', 'passed']])
    // the model that writes the path hears the name of the part and the kinds, and nothing of the documents
    expect(paths).toHaveLength(1)
    expect(paths[0]).toContain('part "P-20"')
    for (const word of ['4711', 'U-1', 'Order book']) expect(paths[0]).not.toContain(word)
  }, 60_000)

  test('each test has its own facts, and a person gets none out of a document that is not for them', async () => {
    const secret = start(LIST, book('9001', ', seen_by: [ada]'))
    const pkg = packageWith({
      first: `${MIA}${start(LIST, book('1001'))}${INPUT}${gives('1001: Parts list, Order book')}`, second: `${MIA}${start(LIST, book('1002'))}${INPUT}${gives('1002: Parts list, Order book')}`,
      hidden: `${MIA}${secret}${INPUT}${gives('I do not know.')}`, shown: `person: { account: ada, roles: [role:employee] }\n${secret}${INPUT}${gives('9001: Parts list, Order book')}`,
      nothing: `${MIA}${start('{ title: A letter, text: Part P-20 is late. }')}${INPUT}${gives('I do not know.')}`,
    })
    expect(saysOf(await run(pkg))).toEqual([['first', 'passed'], ['hidden', 'passed'], ['nothing', 'passed'], ['second', 'passed'], ['shown', 'passed']])
  }, 90_000)

  test('words that no text says, and one link for two kinds of things, are said before anything runs', async () => {
    const wrong = LIST.replace('words: Part P-20 is', 'words: Part P-20 was')
    const two = book('1001').replace('from_kind: Order, relation: waits for', 'from_kind: Order, relation: is built into')
    const said = saysOf(await run(packageWith({ kinds: `${MIA}${start(LIST, two)}${INPUT}${gives('')}`, words: `${MIA}${start(wrong)}${INPUT}${gives('')}` })))
    expect(said).toEqual([['kinds', expect.not.stringMatching('passed'), expect.stringContaining('"is built into" joins "Part" with "Unit", and once "Order" with "Unit"')], ['words', expect.not.stringMatching('passed'), expect.stringContaining('do not stand in its document')]])
    expect(paths).toHaveLength(0)
  }, 60_000)
})
