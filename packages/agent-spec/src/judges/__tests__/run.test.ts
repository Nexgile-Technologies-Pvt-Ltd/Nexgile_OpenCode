/** One run as judges could look at it (EVA-5): the Runtime sends it, and Studio lets a program look at it in the same way. */
import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import type { AgentPackage, PackageTest } from '../../schema/index.ts'
import { StudioLinkTested } from '../../studio-link/index.ts'
import { factsOf, type JudgedRun, looksAtRun, seenByProgram } from '../index.ts'

const pkg = fixture('bills') as unknown as AgentPackage
const about: PackageTest = pkg.tests['two-lines']!
const ANSWER = { number: 'INV-0001', lines: [{ text: 'Chair', amount: '480.00' }], total: '480.00' }
const run = (more: Partial<JudgedRun> = {}): JudgedRun => ({
  answer: ANSWER, output: ANSWER, steps: {}, named: [], input: { bill: 'The bill' }, instructions: 'Read it', sources: [{ source: 'the bill', text: 'The bill' }],
  work: { calls: [{ tool: 'get-invoice', input: {}, output: { total: '480.00' }, state: 'done' }], talk: [], facts: [{ name: 'Day', text: 'Monday' }] }, ...more,
})
const looks = (name: string, of: string | null = null, sees: Parameters<typeof seenByProgram>[0] = []) => ({ name, of, sees })

describe('what a judge gets of a run', () => {
  test('is the answer, what the test knows, and what the judge asks for', () => {
    expect(looksAtRun(looks('sums'), run(), about, pkg)).toEqual([{ data: { output: ANSWER, known: null } }])
    const [facts] = looksAtRun(looks('sums', null, ['facts']), run(), about, pkg)
    expect(facts).toEqual({ data: { output: ANSWER, known: null, facts: [{ name: 'Day', text: 'Monday' }, ...factsOf({ bill: 'The bill' }, run().work.calls!)] as never } })
    // what it sees as the input stands there once
    const [input] = looksAtRun(looks('sums', null, ['input', 'facts']), run(), about, pkg)
    expect(input).toEqual({ data: { output: ANSWER, known: null, input: { bill: 'The bill' }, facts: [{ name: 'Day', text: 'Monday' }, ...factsOf(null, run().work.calls!)] as never } })
  })

  test('is the place that its file names, and says when it is not there', () => {
    expect(looksAtRun(looks('sums', '${output.lines}'), run(), about, pkg)).toEqual([{ data: { output: ANSWER.lines, known: null } }])
    expect(looksAtRun(looks('sums', '${output.delivered}'), run(), about, pkg)).toEqual([{ missing: '${output.delivered}' }])
    expect(looksAtRun(looks('sums', '${output.nowhere}'), run(), about, pkg)).toEqual([{ missing: '${output.nowhere}' }])
    expect(looksAtRun(looks('sums', '${'), run(), about, pkg)).toEqual([{ missing: '${' }])
    const { answer: _, ...nothing } = run()
    expect(looksAtRun(looks('sums'), nothing, about, pkg)).toEqual([{ missing: 'output' }])
  })

  test('is one thing for each time that the test names the judge, with the answer that is known', () => {
    const named = [{ judge: 'sums', known: 'A' }, { judge: 'dates', known: 'B' }, { judge: 'sums', of: '${output.total}' }]
    expect(looksAtRun(looks('sums', '${output.lines}'), run({ named }), about, pkg)).toEqual([{ data: { output: ANSWER.lines, known: 'A' } }, { data: { output: '480.00', known: null } }])
    expect(looksAtRun(looks('shape'), run({ named }), about, pkg)).toEqual([{ data: { output: ANSWER, known: null } }])
  })

  test('looks at a step in the middle of a workflow', () => {
    const letters = fixture('judges') as unknown as AgentPackage
    const flow = Object.values(letters.tests).find(({ workflow }) => workflow !== undefined)
    if (!flow) return
    expect(looksAtRun(looks('x', '${steps.nowhere.output}'), run(), flow, letters)).toEqual([{ missing: '${steps.nowhere.output}' }])
  })
})

test('it goes to Studio beside the report, at most twenty of them, and an answer of a Runtime of before has none', () => {
  const judged = (count: number) => ({ report: '{}', judged: { runs: Array.from({ length: count }, () => ({ test: 'two-lines', title: 'Two lines', run: run() })), leftOut: 0 } })
  expect(StudioLinkTested.parse(judged(20)).judged!.runs[0]!.run).toEqual(run())
  expect(StudioLinkTested.safeParse(judged(21)).success).toBe(false)
  expect(StudioLinkTested.safeParse({ report: '{}', judged: { runs: [{ test: 'a', title: 'A', run: { ...run(), work: { calls: [{ tool: 'a' }] } } }], leftOut: 0 } }).success).toBe(false)
  expect(StudioLinkTested.parse({ report: '{}' })).toEqual({ report: '{}' })
})
