/** What a judge that is a program could look at in a try (EVA-5): Studio makes it of what the Runtime told while the draft ran. */
import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import type { AgentPackage } from '../../schema/index.ts'
import { JUDGED_RUNS, JudgedRunSchema, judgedTry, looksAtTry, type RunOfTry, TRY_TOLD, type TryStep } from '../index.ts'

const letters = fixture('judges') as unknown as AgentPackage
const claims = fixture('claims') as unknown as AgentPackage
const step = (more: Partial<TryStep> & Pick<TryStep, 'key' | 'id'>): TryStep => ({
  kind: 'agent', state: 'done', startedAt: null, endedAt: null, input: { value: {} }, output: { value: {} }, problem: null, costUsd: '0', rules: [], models: [], tools: [], asks: [], leftOut: 0, waits: null, ...more,
})
const tool = (more: object): TryStep['tools'][number] => ({ key: '1', kind: 'read', id: 'get-invoice', input: { value: { invoiceId: 'R-1' } }, state: 'done', output: { value: { total: '480.00' } }, problem: null, ...more })
const LETTER = { letter: 'Your money comes back.', refund: '480.00' }
const alone = (more: Partial<RunOfTry> = {}): RunOfTry => ({
  start: { agent: 'letters' }, input: { invoiceId: 'R-1', question: 'When?' }, output: { value: { answer: LETTER } },
  steps: [step({ key: 'agent', id: 'agent', input: { value: { invoiceId: 'R-1', question: 'When?' } }, output: { value: LETTER }, tools: [tool({}), tool({ key: '2', id: 'get-customer', state: 'failed', output: null, problem: { code: 'gone', message: 'The system is away.' } })] })],
  ...more,
})
const runOf = (pkg: AgentPackage, one: RunOfTry) => {
  const judged = judgedTry(pkg, one)
  if (!('run' in judged)) throw new Error(judged.without)
  return judged.run
}

describe('what a judge could look at in a try', () => {
  test('of an agent alone is its answer, its input, what it was told and what its tools gave', () => {
    const run = runOf(letters, alone())
    expect(run.answer).toEqual(LETTER)
    expect(run.input).toEqual({ invoiceId: 'R-1', question: 'When?' })
    expect(run.instructions).toContain('Never promise a day')
    expect(run.work.calls).toEqual([
      { tool: 'get-invoice', title: letters.reads['get-invoice']!.title, kind: 'read', agent: 'letters', step: 'agent', input: { invoiceId: 'R-1' }, output: { total: '480.00' }, state: 'done' },
      { tool: 'get-customer', title: letters.reads['get-customer']!.title, kind: 'read', agent: 'letters', step: 'agent', input: { invoiceId: 'R-1' }, output: { problem: 'The system is away.' }, state: 'failed' },
    ])
    expect(run.sources.map(({ source }) => source)).toEqual(['what "letters" was given', 'what "letters" got from "get-invoice" for {"invoiceId":"R-1"}', 'what "letters" got from "get-customer" for {"invoiceId":"R-1"}'])
    expect(run.work.tools!.map(({ name }) => name)).toEqual(['get-invoice', 'get-customer'])
    expect(run.work.talk!.at(-1)!.did).toEqual([letters.reads['get-invoice']!.title])
    // it is read as what the tests send
    expect(JudgedRunSchema.parse(run)).toEqual(run)
    expect(JSON.stringify(run).length).toBeLessThan(JUDGED_RUNS.bytes)
  })

  test('is found by the place that the judge names', () => {
    const run = runOf(letters, alone())
    const looks = (of: string | null) => looksAtTry({ name: 'x', of, sees: [] }, run, alone(), letters)
    expect(looks(null)).toEqual({ data: { output: LETTER, known: null } })
    expect(looks('${output.refund}')).toEqual({ data: { output: '480.00', known: null } })
    expect(looks('${output.total}')).toEqual({ missing: '${output.total}' })
  })

  test('of a workflow is what the workflow gives, with each of its steps', () => {
    const wrote = { letter: 'Dear customer', answer_by: '2026-08-14' }
    const tried: RunOfTry = {
      start: { workflow: 'claim' }, input: { number: 'C-1', received: '2026-08-10', claim: 'It drips.' }, output: { value: { answer_by: '2026-08-14' } },
      steps: [step({ key: 'write', id: 'write', output: { value: wrote } }), step({ key: 'written', id: 'written', kind: 'end', output: { value: null } }), step({ key: 'late', id: 'late', state: 'skipped' })],
    }
    const run = runOf(claims, tried)
    expect(run.answer).toEqual({ answer_by: '2026-08-14' })
    expect(run.steps).toEqual({ write: wrote, written: null })
    expect(looksAtTry({ name: 'x', of: '${steps.write.output.letter}', sees: [] }, run, tried, claims)).toEqual({ data: { output: 'Dear customer', known: null } })
    // a workflow that gives nothing itself: what its agents wrote
    const { output: _, ...silent } = claims.workflows.claim!
    expect(runOf({ ...claims, workflows: { claim: silent as never } }, { ...tried, output: null }).answer).toEqual({ write: wrote })
  })

  test('of a message in a chat is the text of the answer without its signs, and the message', () => {
    const said = { text: 'It was 480.00 euros [source 1].', by: 'agent' as const, sources: [], firstWordMs: 1, waitedMs: 0 }
    const run = runOf(letters, alone({ message: 'How much was it?', input: {}, output: null, steps: [step({ key: 'answer', id: 'answer', input: null, output: null, talk: said }), step({ key: TRY_TOLD, id: 'answer', kind: 'told' })] }))
    expect(run.answer).toBe('It was 480.00 euros.')
    expect(run.input).toEqual({ talk: [{ by: 'person', text: 'How much was it?' }] })
    expect(run.work.talk).toEqual([{ by: 'person', text: 'How much was it?' }, { by: 'agent', text: 'It was 480.00 euros.' }])
    expect(run.steps).toEqual({ answer: null })
  })

  test('has the name of a file and not its number', () => {
    const run = runOf(letters, alone({ steps: [step({ key: 'agent', id: 'agent', output: { value: { letter: 'f-1' } }, files: { 'f-1': 'letter.docx' } })] }))
    expect(run.answer).toEqual({ letter: { file: 'letter.docx', text: 'Studio does not have its text.' } })
  })

  test('is nothing when a value came only as its beginning, or when no agent wrote an answer', () => {
    expect(judgedTry(letters, alone({ steps: [step({ key: 'agent', id: 'agent', output: { cut: '{"letter":"D', bytes: 900_000 } })] }))).toEqual({ without: 'too_long' })
    expect(judgedTry(letters, alone({ steps: [step({ key: 'agent', id: 'agent', tools: [tool({ output: { cut: '{', bytes: 900_000 } })] })] }))).toEqual({ without: 'too_long' })
    expect(judgedTry(letters, alone({ steps: [step({ key: 'agent', id: 'agent', state: 'failed', output: null })] }))).toEqual({ without: 'no_answer' })
    expect(judgedTry(letters, alone({ steps: [step({ key: 'agent', id: 'agent', output: null })] }))).toEqual({ without: 'no_answer' })
    expect(judgedTry(letters, alone({ start: { step: { workflow: 'claim', step: 'sum' } }, steps: [step({ key: 'sum', id: 'sum', kind: 'script' })] }))).toEqual({ without: 'no_answer' })
    expect(judgedTry(letters, alone({ start: { workflow: 'gone' }, steps: [] }))).toEqual({ without: 'no_answer' })
  })

  test('counts what a helper did as its own work', () => {
    const run = runOf(letters, alone({ steps: [step({ key: 'agent', id: 'agent', output: { value: LETTER } }), step({ key: 'agent/letters/1', id: 'letters', input: { value: 'Ask' }, output: { value: 'Yes' }, tools: [tool({})] })] }))
    expect(run.steps).toEqual({ agent: LETTER })
    expect(run.work.calls!.map(({ step: at }) => at)).toEqual(['agent/letters/1'])
  })
})
