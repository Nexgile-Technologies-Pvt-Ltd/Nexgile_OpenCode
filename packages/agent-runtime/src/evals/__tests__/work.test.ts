/** How the work of a run went, out of its record (EVA-1): the calls with what became of them, the time without waiting, and what it cost. */
import { describe, expect, test } from 'bun:test'
import type { SeenCall } from '@nexgile/agent-spec/judges'
import type { RunEvent } from '../../contracts/index.ts'
import { evidenceOf, eventsOf, type SeenRun } from '../index.ts'
import { personalIn } from '../personal.ts'
import type { PartsOfPackage } from '../work.ts'
import { costOf, factsOf, seenTalk, tookOf, toolsOf } from '../work.ts'

const PKG = {
  agents: {
    desk: { id: 'desk', title: 'Help desk', role: 'Answers.', tools: ['read:get-invoice', 'read:find-rules', 'action:book', 'rule:may-refund'], team: { helpers: [{ agent: 'clerk' }, { agent: 'expert', package: 'credit' }] }, memory: {} },
    clerk: { id: 'clerk', title: 'Clerk', role: 'Counts.', tools: ['read:get-invoice'] },
  },
  reads: {
    'get-invoice': { title: 'Read an invoice', description: 'One invoice by its number.', call: { tool: 'get' } },
    'find-rules': { title: 'Look up the rules', call: { search: 'x' } },
  },
  actions: { book: { title: 'Book a refund' } },
  rules: { 'may-refund': { title: 'May we refund' } },
} as unknown as PartsOfPackage

type Loose = { type: RunEvent['type'] } & Record<string, unknown>
/** Each event at its second, one after the other when none is given. */
const record = async (...events: Array<Loose | readonly [second: number, event: Loose]>) => {
  const all = events.map((one, index) => (Array.isArray(one) ? { at: one[0] as number, event: one[1] as Loose } : { at: index, event: one as Loose }))
  return eventsOf((async function* () {
    for (const [index, { at, event }] of all.entries()) yield { number: index + 1, at: new Date(Date.UTC(2027, 0, 4, 9, 0, at)).toISOString(), event: event as unknown as RunEvent }
  })())
}
const STEPS: SeenRun['steps'] = [{ key: 'answer', agent: 'desk', isDone: true, input: { letter: 'Hello' }, output: 'Hi' }]
const asked = (key: string, id: string, input: object = { n: key }, more: object = {}): Loose => ({ type: 'action.asked', requestKey: key, step: 'answer', tool: { kind: id === 'book' ? 'action' : 'read', id }, input, ...more })
const done = (key: string, output: unknown = 'ok'): Loose => ({ type: 'action.done', requestKey: key, output })
const problem = (message: string, by: string | null = null) => ({ code: 'x', by, message })
const seen = async (...events: Parameters<typeof record>) => evidenceOf([{ id: 'run-1', steps: STEPS, ...(await record(...events)) }], PKG)

describe('the calls', () => {
  test('each with its name for people, its kind, its line, and what became of it', async () => {
    const { calls } = await seen(
      asked('a', 'get-invoice'), done('a', { total: '120.00' }), asked('b', 'find-rules'), done('b', []), asked('c', 'book'), { type: 'action.refused', requestKey: 'c', problem: problem('A person said no.', 'policy') },
      asked('d', 'book'), { type: 'action.refused', requestKey: 'd', problem: problem('It is booked already.', 'system') }, asked('e', 'get-invoice'), { type: 'action.failed', requestKey: 'e', problem: problem('No answer.') },
      asked('f', 'book'), { type: 'action.unknown', requestKey: 'f', problem: problem('The line broke.') }, asked('g', 'get-invoice'),
    )
    expect(calls!.map(({ tool, title, kind, state, output, event, run, agent, step }) => [tool, title, kind, state, output, event, run, agent, step])).toEqual([
      ['get-invoice', 'Read an invoice', 'read', 'done', { total: '120.00' }, 1, 'run-1', 'desk', 'answer'],
      ['find-rules', 'Look up the rules', 'search', 'done', [], 3, 'run-1', 'desk', 'answer'],
      ['book', 'Book a refund', 'action', 'refused', { problem: 'A person said no.' }, 5, 'run-1', 'desk', 'answer'],
      ['book', 'Book a refund', 'action', 'failed', { problem: 'It is booked already.' }, 7, 'run-1', 'desk', 'answer'],
      ['get-invoice', 'Read an invoice', 'read', 'failed', { problem: 'No answer.' }, 9, 'run-1', 'desk', 'answer'],
      ['book', 'Book a refund', 'action', 'unknown', { problem: 'The line broke.' }, 11, 'run-1', 'desk', 'answer'],
      // the record ends before anybody knows
      ['get-invoice', 'Read an invoice', 'read', 'unknown', null, 13, 'run-1', 'desk', 'answer'],
    ])
  })
  test('a system that has no such thing was asked: the call failed. What a rule, a check or a limit kept back never left', async () => {
    const states = async (code: string) => (await seen(asked('a', 'get-invoice'), { type: 'action.refused', requestKey: 'a', problem: { code, message: 'No.', by: null } })).calls![0]!.state
    expect([await states('not_found'), await states('not_allowed'), await states('over_limit'), await states('content')]).toEqual(['failed', 'refused', 'refused', 'refused'])
  })
  test('what later turned out to have happened has happened', async () => {
    const { calls } = await seen(asked('a', 'book'), { type: 'action.unknown', requestKey: 'a', problem: problem('?') }, done('a', { id: 7 }))
    expect(calls).toMatchObject([{ state: 'done', output: { id: 7 } }])
  })
  test('a rule, a helper with its own calls, a helper of another package, the memory and a program that a model wrote', async () => {
    const { calls } = await seen(
      { type: 'rule.decided', step: 'answer', rule: 'may-refund', input: { n: 1 }, output: { ok: true } },
      { type: 'helper.asked', step: 'answer/clerk/1', helper: 'clerk', input: { q: 'count' } }, asked('h', 'get-invoice', {}, { step: 'answer/clerk/1' }), done('h'), { type: 'step.finished', step: 'answer/clerk/1', result: 'done', output: '3' },
      { type: 'helper.asked', step: 'answer/credit.expert/1', helper: 'credit/expert', input: { q: 'ok?' } }, { type: 'step.finished', step: 'answer/credit.expert/1', result: 'failed', output: null, problem: problem('Too late.') },
      { type: 'memory.used', step: 'answer', does: 'recall', refused: null, input: { words: 'Mia' }, output: { texts: [] } }, { type: 'memory.used', step: 'answer', does: 'remember', refused: 'full', input: { text: 'x' }, output: {} },
      { type: 'code.asked', step: 'answer', requestKey: 'k', writtenBy: 'agent', program: '1+1' }, { type: 'code.ended', step: 'answer', requestKey: 'k', result: 'done', output: '2', errors: '' },
      { type: 'code.asked', step: 'answer', requestKey: 'l', writtenBy: 'people', program: '2+2' },
    )
    expect(calls!.map(({ tool, title, kind, state, output, agent }) => [tool, title, kind, state, output, agent])).toEqual([
      ['may-refund', 'May we refund', 'rule', 'done', { ok: true }, 'desk'], ['clerk', 'Clerk', 'other', 'done', '3', 'desk'], ['get-invoice', 'Read an invoice', 'read', 'done', 'ok', 'clerk'],
      ['credit/expert', undefined, 'other', 'failed', { problem: 'Too late.' }, 'desk'],
      ['memory', 'Look into its memory', 'other', 'done', { texts: [] }, 'desk'], ['memory', 'Keep something in its memory', 'other', 'refused', { problem: 'full' }, 'desk'], ['calculate', 'Calculate with a program', 'other', 'done', '2', 'desk'],
    ])
  })
  test('a step of the workflow asks too, and that is no call of an agent', async () => {
    expect((await seen(asked('a', 'get-invoice', {}, { step: 'look' }), done('a'))).calls).toEqual([])
  })
  test('those of a conversation stand in the order of its messages, whichever run is looked at first', async () => {
    const [second, first] = [await record([20, asked('b', 'book')], [21, done('b')]), await record([1, asked('a', 'get-invoice')], [2, done('a')])]
    const { calls } = evidenceOf([{ id: 'two', message: 3, steps: STEPS, ...second }, { id: 'one', message: 1, steps: STEPS, ...first }], PKG)
    expect(calls!.map(({ tool, message, run, event }) => [tool, message, run, event])).toEqual([['get-invoice', 1, 'one', 1], ['book', 3, 'two', 1]])
  })
})

describe('the time', () => {
  const [begins, ends] = [{ type: 'run.started' }, { type: 'run.finished' }] as Loose[]
  test('goes from the question to the answer, without the time in which somebody was waited for', async () => {
    const run = await record(
      [0, begins!], [4, { type: 'approval.asked', approvalId: 'p' }], [10, { type: 'question.asked', questionId: 'q' }], [30, { type: 'approval.decided', approvalId: 'p' }], [40, { type: 'question.answered', questionId: 'q' }],
      [41, { type: 'step.started', step: 'pause', kind: 'wait' }], [51, { type: 'step.finished', step: 'pause', result: 'done' }], [52, { type: 'step.started', step: 'write', kind: 'agent' }], [55, ends!],
    )
    // 55 seconds, less 4 to 40, and less 41 to 51
    expect(tookOf(run)).toBe(9_000)
  })
  test('of one step, from its first attempt on', async () => {
    const run = await record([0, begins!], [5, { type: 'step.started', step: 'a', kind: 'agent' }], [7, { type: 'step.started', step: 'a', kind: 'agent' }], [12, { type: 'step.finished', step: 'a', result: 'done' }], [40, ends!])
    expect([tookOf(run, 'a'), tookOf(run)]).toEqual([7_000, 40_000])
  })
  test('of a conversation, the slowest answer', async () => {
    const [slow, quick] = [await record([0, begins!], [31, ends!]), await record([100, begins!], [102, ends!])]
    expect(evidenceOf([{ steps: [], message: 3, ...quick }, { steps: [], message: 1, ...slow }]).tookMs).toBe(31_000)
  })
  test('nobody knows it without the times, or when the run has no end yet', async () => {
    const { events } = await record(begins!, ends!)
    expect([tookOf({ events }), tookOf(await record(begins!))]).toEqual([undefined, undefined])
    expect(evidenceOf([{ steps: [], events }])).not.toHaveProperty('tookMs')
  })
})

test('the costs of all models together, and nobody knows them when one has no price', () => {
  const called = (costUsd: string | null, failure: string | null = null) => ({ type: 'model.called', costUsd, failure }) as unknown as RunEvent
  expect([costOf([{ events: [called('0.02'), called('0.003')] }, { events: [called('0.1')] }]), costOf([{ events: [] }]), costOf([{ events: [called('0.02'), called(null)] }]), costOf([{ events: [called('0.02'), called(null, 'model_unavailable')] }])]).toEqual(['0.123', '0', undefined, '0.02'])
})

test('the tools of the agents, each once, with what the package says about them', () => {
  expect(toolsOf(PKG, ['desk', 'clerk', 'desk', 'nobody'])).toEqual([
    { name: 'get-invoice', kind: 'read', title: 'Read an invoice', about: 'One invoice by its number.' }, { name: 'find-rules', kind: 'search', title: 'Look up the rules' }, { name: 'book', kind: 'action', title: 'Book a refund' },
    { name: 'may-refund', kind: 'rule', title: 'May we refund' }, { name: 'clerk', kind: 'other', title: 'Clerk', about: 'Counts.' }, { name: 'credit/expert', kind: 'other' }, { name: 'memory', kind: 'other', title: 'Its memory' },
  ])
})

test('what is known of a case: its fields, and what each call gave', () => {
  const calls: SeenCall[] = [{ tool: 'a', title: 'Read it', input: {}, output: { x: 1 }, state: 'done' as const }, { tool: 'b', input: {}, output: { problem: 'no' }, state: 'failed' as const }, { tool: 'c', input: {}, output: 'yes', state: 'done' as const }]
  expect(factsOf({ name: 'Mia', none: null, empty: '' }, calls)).toEqual([{ name: 'name', text: 'Mia' }, { name: 'What call 1 gave (Read it)', text: '{"x":1}' }, { name: 'What call 3 gave (c)', text: 'yes' }])
  expect([factsOf(null, []), factsOf('A letter', [])]).toEqual([[], [{ name: 'the case', text: 'A letter' }]])
})

test('a conversation: the files that came with a message, what was done before an answer, no answer, and no signs of sources', () => {
  const agent = { by: 'agent' as const, sources: [], problem: null }
  const used = (title: string) => ({ title, kind: 'read' as const, state: 'read' })
  expect(seenTalk([
    { by: 'person', text: 'Here it is', tools: [], sources: [], problem: null, files: ['a.pdf', 'b.pdf'] }, { ...agent, text: 'Thank you [source 1].', tools: [used('Read a file'), used('Read a file')], runId: 'one' },
    { by: 'person', text: '', tools: [], sources: [], problem: null, files: ['c.pdf'] }, { ...agent, text: '', tools: [], problem: { code: 'failed', message: 'The model is away.' }, runId: 'two' },
  ], (run) => (run === 'one' ? { event: 9, run } : undefined))).toEqual([
    { by: 'person', text: 'Here it is\n(With the files "a.pdf", "b.pdf".)' }, { by: 'agent', text: 'Thank you.', did: ['Read a file'], event: 9, run: 'one' },
    { by: 'person', text: '(With the file "c.pdf".)' }, { by: 'agent', text: '(There was no answer: The model is away.)' },
  ])
})

test('personal data by its form, each value once, and a sign for a value that the area hides', () => {
  const found = (text: string) => Object.fromEntries(personalIn(text))
  expect(found('Write to mia@home.test or MIA@home.test, or ring +49 30 901820.')).toEqual({ email: 1, phone: 1 })
  expect(found('We wrote to [email 1 kfzqt], and to [email 1 kfzqt] again, and to [person 2 kfzqt].')).toEqual({ email: 1, name: 1 })
  expect(found('Your order 4711 of 3 May costs 120.00 euros.')).toEqual({})
})
