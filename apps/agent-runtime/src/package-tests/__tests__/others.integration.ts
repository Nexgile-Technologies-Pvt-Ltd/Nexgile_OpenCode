/** Tests of a package that uses flows and agents of another one: `new-offer` of the sales team asks `credit-check` of the finance team (FLW-5). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { runTests, type TestResult } from '@nexgile/agent-runtime/evals'
import { readPackage } from '@nexgile/agent-spec/files'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { officesAsConnections, startTwoOffices, type TwoOffices } from '../../__tests__/two-offices.ts'
import type { ProgramBench } from '../bench.ts'
import { type BenchWorld, startBenchWorld } from './bench-world.ts'
import type { Asked, ScriptAnswer } from './scripted-model.ts'

const FIXTURES = join(import.meta.dir, '../../../../../packages/agent-spec/fixtures/v1')
const packageOf = (name: string): AgentPackage => {
  const folder = join(FIXTURES, name)
  const read = readPackage(new Map([...new Bun.Glob('**/*').scanSync(folder)].map((file) => [file.replaceAll('\\', '/'), new Uint8Array(readFileSync(join(folder, file)))])))
  if (!read.ok) throw new Error(read.problems.map(({ file, message }) => `${file}: ${message}`).join('\n'))
  return read.package.model
}
const [NEW_OFFER, CREDIT_CHECK] = [packageOf('new-offer'), packageOf('credit-check')]
let world: BenchWorld
let offices: TwoOffices
let alone: ProgramBench
/** What the writer does before it writes. */
let asksFor: 'why' | 'nothing' = 'why'
const heard: string[] = []

/** The model of both packages: it is told apart by what each agent is told. */
function speaks({ system, input, answers }: Asked): ScriptAnswer {
  if (system.includes('Write an offer')) {
    const { customerId, onAccount } = input as { customerId: string; onAccount: boolean }
    if (onAccount || asksFor === 'nothing') return { says: { text: onAccount ? 'You pay within 30 days.' : 'Please pay before we deliver.' } }
    if (answers.length === 0) return { tool: 'credit-expert', input: { customerId, question: 'Why does this customer pay first?' } }
    heard.push(answers[0]!)
    return { says: { text: `Please pay before we deliver. ${answers[0]!.slice(0, 500)}` } }
  }
  if (system.includes('Ask your helper')) return { says: { reliable: 'bad', why: 'One of two payments came late.' } }
  return { says: { late: 1 } }
}

beforeAll(async () => {
  world = await startBenchWorld()
  offices = startTwoOffices()
  world.model.script = speaks
  alone = world.bench({}, settings())
}, 60_000)
afterAll(async () => {
  await alone?.close()
  await Promise.all([offices?.stop(), world?.stop()])
}, 60_000)

const settings = () => world.settings((text) => text.replace(/ {6}ledgerly:\n(?: {8}.*\n)+/, officesAsConnections(offices)))
const saysOf = ({ test, result, problem, failures, notes }: TestResult) => ({ test, result, problem: problem && `${problem.code}: ${problem.message}`, failures: failures.map(({ message }) => message), notes })
const run = async (bench: ProgramBench, tests: Record<string, Partial<PackageTest>>, pkg = NEW_OFFER) => {
  const { results } = await runTests(bench, { ...pkg, tests: Object.fromEntries(Object.entries(tests).map(([id, one]) => [id, { ...pkg.tests['pays-first'], id, ...one } as PackageTest])) })
  return Object.fromEntries(results.map((one) => [one.test, saysOf(one)]))
}
const good = (id: string) => ({ test: id, result: 'passed' as const, problem: null, failures: [], notes: [] })

const failing = (id: string, ...failures: string[]) => ({ test: id, result: 'failed' as const, problem: null, failures: failures.map((one) => expect.stringContaining(one) as unknown as string), notes: [] as string[] })
const start = { offerly: { offers: [] }, ledgerly: { customers: [{ customerId: 'C-1', name: 'Ada Lind', note: '' }], payments: [{ number: 'P-1', customerId: 'C-1', late: true }] } } as unknown as PackageTest['start']
const CHECK = { package: 'credit-check', workflow: 'check-customer' }
const EXPERT = { package: 'credit-check', agent: 'credit-expert' }
const WHY = { ...EXPERT, gave: { why: 'Two came late.' } }
const saved = [{ action: 'save-offer', times: 1 }]
const nothingSaved = [{ action: 'save-offer', times: 0 }]
const askedLedgerly = () => [...offices.calls.keys()].filter((call) => call.includes('ledgerly'))

describe('the test answers in place of the other package', () => {
  test('the tests of both packages pass, and those of the sales team ask nothing of the finance system', async () => {
    const { results } = await runTests(alone, NEW_OFFER)
    expect(results.map(saysOf)).toEqual([good('finance-away'), good('pays-first')])
    expect(heard.at(-1)).toContain('Two of the last ten payments came late.')
    expect(askedLedgerly()).toEqual([])
    expect((await runTests(alone, CREDIT_CHECK)).results.map(saysOf)).toEqual([good('large')])
    expect(askedLedgerly().length).toBeGreaterThan(0)
    offices.calls.clear()
  }, 60_000)

  test('what a test does not answer fails, and the result says what to write', async () => {
    const said = await run(alone, {
      nothing: { others: undefined },
      another: { others: [{ ...CHECK, with: { customerId: 'C-2' }, gave: { onAccount: true } }] },
      'only-the-flow': { others: [{ ...CHECK, gave: { onAccount: false } }], expect: { state: 'done', actions: saved } },
    })
    const wants = (more: string) => expect.stringContaining(`"credit-check/check-customer" was asked with {"customerId":"C-1","amount":"7200.00"}, and the test has no answer to it. Add one to "others" with "package: credit-check" and "workflow: check-customer", or ${more}.`)
    expect(said.nothing).toEqual({ ...failing('nothing', 'save-offer was not done'), failures: [expect.stringContaining('save-offer was not done'), wants('give the test that package')] })
    expect(said.another).toEqual({ ...failing('another'), failures: [expect.stringContaining('save-offer was not done'), wants('leave out what does not matter in "with" of one that is there')] })
    // the agent hears that nobody answers, and writes the offer without it
    expect(said['only-the-flow']).toEqual({ ...good('only-the-flow'), notes: [expect.stringContaining('"credit-check/credit-expert" was asked with {"customerId":"C-1","question":"Why does this customer pay first?"}')] })
    expect(heard.at(-1)).toContain('no_answer')
  }, 60_000)

  test('the first answer that fits counts, and fields that it leaves out have a value', async () => {
    const other = { ...CHECK, with: { customerId: 'C-2' }, gave: { onAccount: false } }
    const output = (onAccount: boolean) => ({ state: 'done' as const, actions: saved, output: [`\${output.onAccount} == ${onAccount}`] })
    const said = await run(alone, {
      first: { others: [other, { ...CHECK, with: { customerId: 'C-1', amount: '7200.00' }, gave: { onAccount: true } }, { ...CHECK, gave: { onAccount: false } }], expect: output(true) },
      last: { others: [other, { ...CHECK, gave: { onAccount: false } }, WHY], expect: output(false) },
      'left-out': { others: [CHECK, WHY], expect: { state: 'done', actions: saved } },
    })
    expect(said).toEqual({ first: good('first'), last: good('last'), 'left-out': good('left-out') })
  }, 60_000)

  test('it can fail at once in its own words, or after a while like every run there', async () => {
    const refused = { code: 'budget_used_up', message: 'Finance has no money left.' }
    const said = await run(alone, {
      'at-once': { others: [{ ...CHECK, refused }], expect: { state: 'done' } },
      later: { others: [{ ...CHECK, refused, takes: '3h' }], expect: { state: 'done' } },
      'too-late': { others: [{ ...CHECK, gave: { onAccount: true }, takes: '11d' }], expect: { state: 'overdue', actions: nothingSaved } },
      'the-expert': { others: [{ ...CHECK, gave: { onAccount: false } }, { ...EXPERT, refused }], expect: { state: 'done', actions: saved } },
    })
    expect(said).toEqual({
      'at-once': failing('at-once', 'The run is "failed", and the test expects "done": Finance has no money left.'),
      later: failing('later', 'ended as failed (budget_used_up). Its own record says why.'),
      'too-late': good('too-late'), 'the-expert': good('the-expert'),
    })
    expect(heard.at(-1)).toContain('Finance has no money left.')
  }, 60_000)

  test('an agent alone asks others too, and two releases of one package can be named in one test', async () => {
    const pkg = structuredClone(NEW_OFFER)
    ;(pkg.agents.writer!.team!.helpers[0] as { release: string }).release = '^4.1'
    const said = await run(alone, {
      agent: { workflow: undefined, agent: 'writer', start: undefined, input: { customerId: 'C-1', wishes: 'A lamp.', onAccount: false }, others: [WHY], expect: { state: 'done', output: ["contains(${output.text}, 'came late')"] } },
      both: { others: [{ ...CHECK, gave: { onAccount: false } }, WHY], expect: { state: 'done', actions: saved } },
    }, pkg)
    expect(said).toEqual({ agent: good('agent'), both: good('both') })
    expect(askedLedgerly()).toEqual([])
  }, 60_000)
})

describe('the test is given the other package', () => {
  let beside: ProgramBench
  beforeAll(async () => {
    await alone.close()
    beside = world.bench({ others: new Map([['credit-check', CREDIT_CHECK]]) }, settings())
  }, 60_000)
  afterAll(() => beside?.close(), 60_000)
  const lead = (may: string) => ({ step: 'check-customer', by: 'role:finance-lead', value: { may } })

  test('its people are asked at the step that calls it, and its own changes are no mistake of this test', async () => {
    const said = await run(beside, {
      yes: { start, others: undefined, answers: [lead('yes')], expect: { state: 'done', actions: saved, output: ['${output.onAccount} == true'] } },
      no: { start, others: undefined, answers: [lead('no')], expect: { state: 'done', actions: saved, output: ['${output.onAccount} == false'] } },
      nobody: { start, others: undefined, expect: { state: 'waiting', actions: nothingSaved } },
    })
    expect(said).toEqual({ yes: good('yes'), no: good('no'), nobody: good('nobody') })
    expect(heard.at(-1)).toContain('One of two payments came late.')
    expect(askedLedgerly().length).toBeGreaterThan(0)
  }, 60_000)

  test('what a test answers itself is not asked of the real one', async () => {
    offices.calls.clear()
    const said = await run(beside, {
      flow: { start, others: [{ ...CHECK, gave: { onAccount: true } }], expect: { state: 'done', actions: saved } },
      expert: { start, others: [WHY], answers: [lead('no')], expect: { state: 'done', actions: saved } },
    })
    expect(said).toEqual({ flow: good('flow'), expert: good('expert') })
    expect(heard.at(-1)).toContain('Two came late.')
  }, 60_000)

  test('one that does not open its flow to this package cannot be used', async () => {
    await beside.close()
    const closed = structuredClone(CREDIT_CHECK)
    delete closed.workflows['check-customer']!.open_to
    beside = world.bench({ others: new Map([['credit-check', closed]]) }, settings())
    const said = await run(beside, { closed: { start, others: undefined } })
    expect(said.closed).toMatchObject({ result: 'could_not_run' })
    expect(said.closed!.problem).toContain('credit-check')
  }, 60_000)
})
