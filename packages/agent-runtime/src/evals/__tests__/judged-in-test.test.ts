/** A judge that found the work of one agent wrong looks at the same work in a test of the whole workflow, or no test says that it does. */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage, PackageJudge, Step } from '@nexgile/agent-spec/schema'
import { judgedInTest, looksAtCalls, placesOfJudges } from '../index.ts'

const TEXT = { type: 'string', maxLength: 100 }
const object = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties) })
const agent = (id: string, output: object) => ({ id, title: id, role: 'Reads.', instructions: 'Read it.', model: 'main', input: object({ bill: TEXT }), output })
const read = { id: 'read', title: 'Read', kind: 'agent', agent: 'reader', with: { bill: '${input.bill}' } }
/** The workflow gives less than its agent wrote. */
const workflow = (steps: object[], output: object | null = { number: '${steps.read.output.number}' }) => ({ id: 'bills', title: 'Bills', time_zone: 'Europe/Berlin', input: object({ bill: TEXT, all: { type: 'array', items: TEXT, maxItems: 5 } }), steps, ...(output && { output }) })
const pkg = (steps: object[] = [read], output?: object | null) => ({
  manifest: { name: 'bills' }, reads: {}, actions: {}, rules: {}, objects: {}, numbers: {}, skills: {}, judges: {}, tests: {}, tables: {}, templates: {}, documents: {}, facts: {}, python: {}, javascript: {},
  agents: { reader: agent('reader', object({ number: TEXT, ordered: { type: 'string', format: 'date' }, lines: { type: 'array', items: TEXT, maxItems: 9 } })), checker: agent('checker', object({ said: TEXT })) },
  workflows: { bills: workflow(steps, output) },
}) as unknown as AgentPackage
const judge = (more: Partial<PackageJudge> = {}): PackageJudge => ({ id: 'dates', title: 'Dates', question: 'Are they right?', scale: 'yes_no', ...more }) as PackageJudge
const at = (...keys: string[]) => keys.map((key) => ({ key, step: key.split('/').findLast((part) => !/^(\d+|attempt-\d+)$/.test(part))! }))
const inTest = (file: PackageJudge, one = pkg(), { steps = at('read', 'done'), agent = 'reader', now = one }: { steps?: Array<{ key: string; step: string }>; agent?: string; now?: AgentPackage } = {}) => judgedInTest(now, file, { ran: one, workflow: 'bills', steps, agent })

describe('a judge of what an agent wrote', () => {
  test('looks at the step of this agent, and not at the end of the workflow', () => {
    expect(inTest(judge())).toEqual({ judge: 'dates', of: '${steps.read.output}' })
    // also when the workflow gives nothing at all
    expect(inTest(judge(), pkg([read], null))).toEqual({ judge: 'dates', of: '${steps.read.output}' })
  })
  test('looks at the same field of it, wherever that stands in what it looks at', () => {
    expect(inTest(judge({ of: '${output.ordered}' }))?.of).toBe('${steps.read.output.ordered}')
    expect(inTest(judge({ of: '${input.bill}' }))?.of).toBe('${input.bill}')
    expect(inTest(judge({ of: 'len(${output.lines}) + len(${output.number})' }))?.of).toBe('len(${steps.read.output.lines}) + len(${steps.read.output.number})')
  })
  test('looks at the last piece of its work, also one that began anew', () => {
    const again = pkg([read, { ...read, id: 'again' }, { id: 'check', title: 'Check', kind: 'agent', agent: 'checker', with: { bill: '${input.bill}' } }])
    expect(inTest(judge(), again, { steps: at('read', 'again', 'check') })?.of).toBe('${steps.again.output}')
    expect(inTest(judge(), again, { steps: at('read', 'again/attempt-2', 'check') })?.of).toBe('${steps.again.output}')
    expect(inTest(judge(), again, { steps: at('read', 'again', 'check'), agent: 'checker' })?.of).toBe('${steps.check.output}')
  })
  test('of a step that also says how it came to its answer, looks at the answer', () => {
    const improve = { id: 'read', title: 'Read', kind: 'improve', agent: 'reader', with: { bill: '${input.bill}' }, score: { judges: ['dates'] }, good_from: 1, max_tries: 3 } as unknown as Step
    expect(inTest(judge(), pkg([improve], null))?.of).toBe('${steps.read.output.best}')
    expect(inTest(judge({ of: '${output.ordered}' }), pkg([improve], null))?.of).toBe('${steps.read.output.best.ordered}')
  })
})

test('a judge that looks at the calls, or at what only the whole workflow gives, says no step', () => {
  const calls = judge({ question: undefined, scale: undefined, check: { kind: 'repeats' } } as Partial<PackageJudge>)
  expect([looksAtCalls(calls), looksAtCalls(judge())]).toEqual([true, false])
  expect(inTest(calls)).toEqual({ judge: 'dates' })
  expect(inTest(judge({ of: '${output.total}' }), pkg([read], { total: '1.00' }))).toEqual({ judge: 'dates' })
})

describe('no test can say it', () => {
  test('of one piece of a list', () => {
    const each = pkg([{ id: 'all', title: 'All', kind: 'each', in: '${input.all}', max: 5, steps: [{ ...read, with: { bill: '${item}' } }] }], null)
    expect(inTest(judge(), each, { steps: at('all/1/read', 'all/2/read', 'all') })).toBeNull()
  })
  test('of an agent that did not work in this run, and of a step that the version of today has no more', () => {
    expect(inTest(judge(), pkg(), { agent: 'checker' })).toBeNull()
    expect(inTest(judge(), pkg(), { now: pkg([{ ...read, id: 'look' }], null) })).toBeNull()
  })
})

describe('the judges of every test, in a test of a real run', () => {
  const every = (id: string, more: Partial<PackageJudge> = {}): PackageJudge => judge({ id, for: 'every_test', ...more })
  const within = (...judges: PackageJudge[]): AgentPackage => ({ ...pkg(), judges: Object.fromEntries(judges.map((one) => [one.id, one])) })
  const places = (one: AgentPackage, judged: ReadonlyArray<readonly [judge: string, agent: string]>, steps = at('read', 'done')) => placesOfJudges(one, { ran: one, workflow: 'bills', steps }, judged.map(([name, agent]) => ({ judge: name, agent })))

  test('look where they looked in real work', () => {
    const one = within(every('dates'), every('sums', { of: '${output.lines}' }))
    expect(places(one, [['sums', 'reader'], ['dates', 'reader']])).toEqual([{ judge: 'dates', of: '${steps.read.output}' }, { judge: 'sums', of: '${steps.read.output.lines}' }])
  })
  test('look at the work of each agent that they have judged', () => {
    const two = { ...within(every('dates')), workflows: pkg([read, { id: 'check', title: 'Check', kind: 'agent', agent: 'checker', with: { bill: '${input.bill}' } }]).workflows } as AgentPackage
    expect(places(two, [['dates', 'checker'], ['dates', 'reader'], ['dates', 'reader']], at('read', 'check')).map(({ of }) => of)).toEqual(['${steps.check.output}', '${steps.read.output}'])
  })
  test('stay at the end of the workflow when nobody knows better', () => {
    const one = within(every('dates'), judge({ id: 'named' }), every('total', { of: '${output.total}' }))
    // never asked about this work, asked by name only, about what the workflow alone gives, no judge of this version, and of an agent that did not work here
    expect(places(one, [])).toEqual([])
    expect(places(one, [['named', 'reader'], ['total', 'reader'], ['gone', 'reader'], ['constructor', 'reader'], ['dates', 'checker']])).toEqual([])
  })
  test('and where the workflow gives nothing of its own: that is what its agents wrote', () => {
    const one = { ...within(every('dates')), workflows: pkg([read], null).workflows } as AgentPackage
    expect(places(one, [['dates', 'reader']])).toEqual([])
  })
})
