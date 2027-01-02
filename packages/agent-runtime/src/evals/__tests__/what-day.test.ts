/** A test that is red because another day has come says so (docs/agents/tests.md, "Time"). */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage, PackageTest } from '@nexgile/agent-spec/schema'
import { packageWith, workflowFile } from '../../interpreter/__tests__/made-up.ts'
import { runTest } from '../index.ts'
import { aboutTheDay } from '../what-day.ts'
import { MemoryBench } from './memory-bench.ts'

const offer = (id: string, asks: string) => workflowFile(id, `- id: still
  title: Does the offer still hold?
  kind: choose
  branches:
    - { id: holds, title: It holds, when: "${asks}", steps: [{ id: taken, title: Taken, kind: end, result: taken }] }
  otherwise: { steps: [{ id: over, title: Over, kind: end, result: over }] }`)
const PKG = packageWith(offer('flow', "parse_date(${input.invoiceId}, 'yyyy-MM-dd') >= today()"), offer('other', "${input.invoiceId} != ''"), workflowFile('outer', '- { id: inner, title: The other one, kind: workflow, workflow: flow, with: { invoiceId: "${input.invoiceId}" } }'))
const one = (more: Partial<PackageTest> = {}): PackageTest => ({ id: 'offer', title: 'An offer of 2026-11-30', workflow: 'flow', input: { invoiceId: '2026-12-03' }, expect: { result: 'taken' }, ...more })
const NOW = new Date('2027-01-02T09:00:00Z')
const SAYS = 'This test does not say what day it is, and workflows/flow.yaml asks for it. Here it was Saturday, 2 January 2027, and the test tells of 2026-12-03. ' +
  'If it was green before and nobody has changed anything, the day is why: write into tests/offer.yaml on which day it happens, such as "at: 2026-12-03T12:00:00Z".'

describe('what is said about the day', () => {
  test('the file that asks for it, the day of the test and the one of the case, and what to write', () => expect(aboutTheDay(PKG, one(), NOW)).toBe(SAYS))
  test('also when only a workflow asks for it that this one starts', () => expect(aboutTheDay(PKG, one({ workflow: 'outer' }), NOW)).toBe(SAYS))
  test('the day of the week, when the case tells of no day: a Saturday can be the reason too', () => {
    const said = aboutTheDay(PKG, one({ input: { invoiceId: 'INV-1' } }), NOW)
    expect(said).toContain('Here it was Saturday, 2 January 2027. If it was green')
    expect(said).toEndWith('such as "at: 2027-01-02T12:00:00Z".')
  })
  test('a day on which everything holds: the action began to hold after the day of the case', () => {
    const books = { ...PKG, workflows: { ...PKG.workflows, flow: { ...PKG.workflows.flow!, steps: [...PKG.workflows.flow!.steps, ...PKG.workflows.refund!.steps] } } } as AgentPackage
    const [from] = [...Object.values(PKG.actions), ...Object.values(PKG.rules)].map(({ valid }) => valid.from).sort().slice(-1)
    expect(aboutTheDay(books, one({ input: { invoiceId: '2001-02-03' } }), NOW)).toEndWith(`such as "at: ${from}T12:00:00Z".`)
  })
  test.each<[string, Partial<PackageTest>]>([
    ['the test says what day it is', { at: '2026-12-01T12:00:00Z' }],
    ['nothing asks for the day', { workflow: 'other' }],
    ['the case tells of today', { input: { invoiceId: '2027-01-02' } }],
  ])('nothing, when %s', (_, more) => expect(aboutTheDay(PKG, one(more), NOW)).toBeNull())
})

describe('a test that runs', () => {
  const run = (test: PackageTest) => runTest(new MemoryBench({}), { ...PKG, tests: { [test.id]: test } }, test, { longestMs: 5_000 })
  test('red, because the day of its case is over: it says so behind what went wrong', async () => {
    const { result, failures } = await run(one())
    expect(result).toBe('failed')
    expect(failures).toHaveLength(1)
    expect(failures[0]!.message).toMatch(/^.*"over".*"taken".* This test does not say what day it is, and workflows\/flow\.yaml asks for it\..*"at: 2026-12-03T12:00:00Z"\.$/)
  })
  test('green on the day that the sentence names, and red without a word about the day after it', async () => {
    expect(await run(one({ at: '2026-12-03T12:00:00Z' }))).toMatchObject({ result: 'passed', failures: [], notes: [] })
    const late = await run(one({ at: '2026-12-04T12:00:00Z' }))
    expect(late.result).toBe('failed')
    expect(late.failures[0]!.message).not.toContain('what day it is')
  })
  test('green without a day: nothing is said, a date can be only a name', async () => {
    expect(await run(one({ input: { invoiceId: '2099-12-03' } }))).toMatchObject({ result: 'passed', failures: [], notes: [] })
  })
})
