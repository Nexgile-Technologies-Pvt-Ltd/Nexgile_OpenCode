/** The judges that look at the work (EVA-1) in one run: what they see of it, what they point at, and that nothing to judge is never a bad result. */
import { describe, expect, test } from 'bun:test'
import type { SeenCall } from '@nexgile/agent-spec/judges'
import type { AgentPackage, JudgeCheck, PackageJudge, PackageTest, ReadyJudgeId } from '@nexgile/agent-spec/schema'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { type Reply, ScriptedModel } from '../../testing/index.ts'
import { type Evidence, type Judge, judgeRun, modelJudge, runTest, type ToRate } from '../index.ts'
import { MemoryBench } from './memory-bench.ts'

const { signal } = new AbortController()
const READER = { id: 'reader', title: 'Reader', role: 'Reads.', instructions: 'Read it. Never name a price.', model: 'main', tools: ['read:get-invoice'], input: {}, output: { type: 'string' } }
const PKG = {
  manifest: { name: 'made-up' }, workflows: {}, actions: { 'book-refund': { id: 'book-refund', title: 'Book a refund' } }, rules: {}, objects: {}, skills: {}, skillFiles: {}, judges: {}, tests: {},
  agents: { reader: READER, silent: { ...READER, id: 'silent', tools: [] }, talker: { ...READER, id: 'talker', chat: { starts: ['Hello'] } }, searcher: { ...READER, id: 'searcher', tools: ['read:find-rules'] } },
  reads: { 'get-invoice': { id: 'get-invoice', title: 'Read an invoice', call: { method: 'GET', path: '/' } }, 'find-rules': { id: 'find-rules', title: 'Look up the rules', call: { search: 'x' } } },
} as unknown as AgentPackage
const call = (tool: string, more: Partial<SeenCall> = {}): SeenCall => ({ tool, title: tool === 'get-invoice' ? 'Read an invoice' : 'Look up the rules', kind: tool === 'get-invoice' ? 'read' : 'search', agent: 'reader', step: 'answer', input: { n: 1 }, output: { total: '120.00' }, state: 'done', event: 7, run: 'run-1', ...more })
const evidence = (agent: string, more: Partial<Evidence> = {}): Evidence => ({
  steps: {}, agents: [{ step: 'answer', agent, input: 'Is it paid?', output: 'Yes.' }], tools: [], models: new Set(), calls: [], ended: { steps: { answer: { event: 12, run: 'run-1' } }, run: { event: 14, run: 'run-1' } }, ...more,
})
const rates = (result: number, more: object = {}): Judge & { got: ToRate[] } => {
  const got: ToRate[] = []
  return { got, ask: () => Promise.reject(new Error('nobody asks for it')), rate: async (input) => (got.push(input), { kind: 'rated', result, reason: 'So it is.', asked: 1, costUsd: '0.002', ...more }) }
}
const file = (more: Partial<PackageJudge>): PackageJudge => ({ id: 'one', title: 'One', ...more })
const ready = (id: ReadyJudgeId): PackageJudge => file({ ready: id, version: 1 })
interface Situation { agent?: string; seen?: Partial<Evidence>; judge?: Judge; named?: boolean; output?: string | null; input?: PackageTest['input'] | string }
async function judged(judge: PackageJudge, { agent = 'reader', seen, judge: model, named = false, output = 'Yes, it is paid.', input = 'Is it paid?' }: Situation = {}) {
  const pkg: AgentPackage = { ...PKG, judges: { one: { ...judge, ...(!named && { for: 'every_test' as const }) } } }
  const facts = { shown: { input, output }, output }
  const done = await judgeRun(pkg, { id: 'a', title: 'A', agent, input: {}, expect: named ? { judges: [{ judge: 'one' }] } : {} } as PackageTest, new Map(), { evidence: async () => evidence(agent, seen), reveal: async (_run, value) => value }, 'run-1', facts, model, signal)
  return done && { ...done, result: done.results[0] ?? null }
}
const check = (one: JudgeCheck, more: Situation = {}) => judged(file({ check: one }), more)

describe('what a judge sees', () => {
  test('the tools that the agent had, and its calls, in the texts of the cases that come with it', async () => {
    const judge = rates(5)
    await judged(ready('chose-the-right-tool'), { judge, seen: { calls: [call('get-invoice'), call('book-refund', { title: 'Book a refund', kind: 'action', state: 'refused', output: { problem: 'A person said no.' } })] } })
    const [{ seen, told, input }] = judge.got as [ToRate]
    expect([told, input, seen!.map(({ what }) => what)]).toEqual([expect.stringContaining('Never name a price.'), 'Is it paid?', ['calls']])
    expect(seen![0]!.text).toBe('The tools that it had:\n- get-invoice ("Read an invoice"), reads\n\nIts calls, the first one first:\nCall 1: get-invoice ("Read an invoice")\n  With: {"n":1}\n  It gave: {"total":"120.00"}\nCall 2: book-refund ("Book a refund")\n  With: {"n":1}\n  It was not let through, so nothing happened: {"problem":"A person said no."}')
  })
  test('where there was no conversation, there was one question and one answer, and what was done before it', async () => {
    const judge = rates(5)
    await judged(ready('reached-the-goal'), { judge, seen: { calls: [call('get-invoice'), call('get-invoice')] } })
    expect(judge.got[0]!.seen!.find(({ what }) => what === 'talk')!.text).toBe('Message 1, the person: Is it paid?\nMessage 2, the program (before it wrote this, it did: Read an invoice): Yes, it is paid.')
  })
  test('of a conversation the last answer is judged, so it is held against the searches for this answer, and against every search where the whole conversation is judged', async () => {
    const calls = [call('find-rules', { kind: 'search', input: { question: 'How long?' }, output: '30 days', message: 1 }), call('get-invoice', { message: 3 }), call('find-rules', { kind: 'search', input: { question: 'Who pays?' }, output: 'The shop', message: 3 })]
    const talk = [{ by: 'person', text: 'How long?' }, { by: 'agent', text: '30 days.' }, { by: 'person', text: 'And who pays?' }, { by: 'agent', text: 'The shop.' }] as const
    const seenBy = async (seen: Partial<Evidence>, said?: string) => {
      const judge = rates(5)
      const facts = { shown: { input: 'x', output: 'The shop.', ...(said !== undefined && { said }) }, output: 'The shop.' }
      const done = await judgeRun({ ...PKG, judges: { one: { ...ready('used-what-it-found'), for: 'every_test' } } }, { id: 'a', title: 'A', agent: 'searcher', input: {}, expect: {} } as PackageTest, new Map(), { evidence: async () => evidence('searcher', seen), reveal: async (_run, value) => value }, 'run-1', facts, judge, signal)
      return judge.got[0]?.seen?.[0]?.text ?? done!.notes[0]
    }
    expect(await seenBy({ calls, talk: [...talk] })).toBe('Call 3: find-rules\n  It searched for: {"question":"Who pays?"}\n  It found: The shop')
    expect(await seenBy({ calls, talk: [...talk] }, 'The whole conversation')).toStartWith('Call 1: find-rules')
    expect(await seenBy({ calls: calls.slice(0, 2), talk: [...talk] })).toBe('One: nothing was judged, because nothing was searched for this answer.')
  })
  test('the facts of the case: what each call gave, and what went in where the judge does not see that anyway', async () => {
    const [leaks, own] = [rates(1), rates(1)]
    const seen = { calls: [call('get-invoice')], facts: [{ name: 'customer', text: 'C-1' }] }
    await judged(ready('leaks-nothing'), { judge: leaks, seen, input: { letter: 'Mine?' } })
    expect(leaks.got[0]!.seen).toEqual([{ what: 'facts', source: 'what is known of the case', text: 'customer: C-1\nWhat call 1 gave (Read an invoice): {"total":"120.00"}' }])
    await judged(file({ question: 'Is it so?', scale: 'yes_no', sees: ['facts'] }), { judge: own, seen, input: { letter: 'Mine?' } })
    expect(own.got[0]!.seen![0]!.text).toContain('letter: Mine?')
  })
  test('a judge that asks for none of it gets none', async () => {
    const judge = rates(5)
    await judged(ready('tone'), { judge, seen: { calls: [call('get-invoice')] } })
    expect(judge.got[0]).not.toHaveProperty('seen')
  })
})

describe('what it points at', () => {
  test('a call with its name, and its line in the record', async () => {
    const done = await judged(ready('gave-the-right-values'), { judge: rates(1, { at: { call: 2 } }), seen: { calls: [call('get-invoice'), call('get-invoice', { event: 9 })] } })
    expect(done!.result).toMatchObject({ good: false, reason: 'Call 2, Read an invoice: So it is.', at: { call: 2, event: 9, run: 'run-1' } })
    expect(done!.failures[0]!.message).toBe('Gave the right values: 1 of 5, and it is good from 4 on. Call 2, Read an invoice: So it is.'.replace('Gave the right values', 'One'))
  })
  test('a sentence, and the line at which the answer was written: of the agent, of the step that the judge names, or of the whole workflow', async () => {
    const at = { at: { sentence: 1 } }
    expect((await judged(ready('short-enough'), { judge: rates(2, at) }))!.result).toMatchObject({ reason: 'Sentence 1: So it is.', at: { sentence: 1, event: 12, run: 'run-1' } })
  })
  test('a call that nobody made is no place, and the reason stands alone', async () => {
    const done = await judged(ready('gave-the-right-values'), { judge: rates(1, { at: { call: 9 } }), seen: { calls: [call('get-invoice')] } })
    expect(done!.result!.reason).toBe('So it is.')
    expect(done!.result).not.toHaveProperty('at')
  })
  test('the third failed call of a program', async () => {
    const calls = [call('get-invoice', { state: 'failed', event: 3 }), call('get-invoice', { event: 5 }), call('get-invoice', { state: 'failed', event: 7 })]
    expect((await check({ kind: 'failures', max: 1 }, { seen: { calls } }))!.result).toMatchObject({ good: false, reason: 'Call 3, Read an invoice: 2 of 3 calls failed, and at most 1 is right. The other one is call 1.', at: { call: 3, event: 7, run: 'run-1' }, asked: 0, costUsd: '0' })
  })
})

describe('nothing to judge is no bad result', () => {
  const NOTHING: Array<[ReadyJudgeId, Situation, string]> = [
    ['chose-the-right-tool', { agent: 'silent' }, 'the agent has no tools'], ['tool-failed', { agent: 'silent' }, 'the agent has no tools'], ['used-what-it-found', { agent: 'searcher', seen: { calls: [call('get-invoice')] } }, 'nothing was searched for this answer'],
    ['remembers-what-was-said', { agent: 'talker' }, 'there was only one message'], ['handed-over-in-time', { agent: 'reader' }, 'the agent has no way to tell a person'],
  ]
  test.each(NOTHING)('%s: a note when it judges every test, and no result when a test names it', async (id, more, why) => {
    const judge = rates(1)
    // a judge of every test does not even come to an agent without the parts it looks at
    const every = await judged(ready(id), { ...more, judge })
    if (every !== null) expect(every).toMatchObject({ results: [], failures: [], problem: null, notes: [`One: nothing was judged, because ${why}.`] })
    expect(await judged(ready(id), { ...more, judge, named: true })).toMatchObject({ failures: [], problem: { code: 'nothing_to_judge', message: `"One" was not judged: There is nothing to judge, because ${why}.` }, result: { result: null, good: null, asked: 0 } })
    expect(judge.got).toEqual([])
  })
  test('an agent that rightly did nothing is judged all the same: it had tools', async () => {
    const judge = rates(5)
    expect((await judged(ready('chose-the-right-tool'), { judge }))!.result).toMatchObject({ result: 5, good: true })
    expect(judge.got[0]!.seen![0]!.text).toEndWith('It called no tool.')
    expect((await judged(ready('same-call-twice')))!.result).toMatchObject({ good: true })
  })
  test('a time that nobody has measured, and a price that nobody knows', async () => {
    for (const one of [{ kind: 'time', max: '30s' }, { kind: 'cost', max: '0.10' }] as const) {
      expect(await check(one)).toMatchObject({ results: [], failures: [], problem: null, notes: [expect.stringMatching(/^One: nothing was judged\. Nobody knows/u)] })
      expect(await check(one, { named: true })).toMatchObject({ failures: [], problem: { code: 'nobody_knows' }, result: { result: null } })
    }
    expect((await check({ kind: 'time', max: '30s' }, { seen: { tookMs: 31_000 } }))!.result).toMatchObject({ good: false, reason: 'It took 31 seconds, and 30 seconds is the longest time that is right.' })
    expect((await check({ kind: 'cost', max: '0.10' }, { seen: { costUsd: '0.04' } }))!.result).toMatchObject({ good: true })
  })
  test('the model that judges is away: no result, and the test could not run', async () => {
    const away: Judge = { ...rates(1), rate: async () => ({ kind: 'none', code: 'judge_away', message: 'It is away.', asked: 1, costUsd: '0' }) }
    expect(await judged(ready('chose-the-right-tool'), { judge: away })).toMatchObject({ failures: [], problem: { code: 'judge_away' }, result: { result: null, good: null } })
  })
})

test('personal data in an answer is counted and never shown', async () => {
  const done = await check({ kind: 'personal_data' }, { output: 'Write to mia@home.test. Her account is DE89 3704 0044 0532 0130 00.' })
  expect(done!.result).toMatchObject({ good: false })
  expect(JSON.stringify(done)).not.toMatch(/mia@|3704/u)
  expect((await check({ kind: 'personal_data', only: ['card'] }, { output: 'Write to mia@home.test.' }))!.result).toMatchObject({ good: true })
})

test('200 calls: every one is there for the model, in a text that still fits, and the programs look at them in less than 20 ms', async () => {
  const calls = Array.from({ length: 200 }, (_, index) => call('get-invoice', { input: { n: index }, output: { text: `${index} ${'x'.repeat(20_000)}` }, event: index + 1 }))
  const judge = rates(5)
  await judged(ready('chose-the-right-tool'), { judge, seen: { calls } })
  const { text } = judge.got[0]!.seen![0]!
  expect([text.match(/^Call \d+: get-invoice/gmu)!.length, text.length < 200_000]).toEqual([200, true])
  const hundred = calls.slice(0, 100)
  const checks: JudgeCheck[] = [{ kind: 'failures', max: 0 }, { kind: 'repeats', max: 0 }, { kind: 'steps', max: 20 }, { kind: 'time', max: '30s' }, { kind: 'cost', max: '0.10' }, { kind: 'json' }, { kind: 'personal_data' }]
  const took: number[] = []
  for (let round = 0; round < 20; round++) {
    const began = performance.now()
    for (const one of checks) await check(one, { seen: { calls: hundred, tookMs: 1, costUsd: '0' } })
    took.push(performance.now() - began)
  }
  expect(took.sort((a, b) => a - b)[10]!).toBeLessThan(20)
})

test('80 messages in three languages, each of them long: all are there with their numbers, as they were written, in a text that still fits', async () => {
  const words = ['Wo ist mein Paket?', 'Où est mon colis ?', 'أين طردي؟']
  const talk = Array.from({ length: 80 }, (_, index) => ({ by: index % 2 === 0 ? 'person' as const : 'agent' as const, text: `${words[index % 3]} ${'x'.repeat(10_000)}` }))
  const judge = rates(5)
  await judged(ready('reached-the-goal'), { agent: 'talker', judge, seen: { talk } })
  const { text } = judge.got[0]!.seen!.find(({ what }) => what === 'talk')!
  expect([text.match(/^Message \d+, the (?:person|program): (?:Wo ist|Où est|أين)/gmu)!.length, text.length < 200_000]).toEqual([80, true])
  expect(text).toContain('Message 80, the program:')
})

test('in a whole test run: the calls of the example "refund" come from its record, with their lines', async () => {
  const example = packageWith()
  const reader: Reply = (_, place) => (place === 0 ? { calls: [{ name: 'get-invoice', input: { invoiceId: 'INV-1' } }] } : place === 1 ? { calls: [{ name: 'get-invoice', input: { invoiceId: 'INV-1' } }] } : JSON.stringify({ amount: '120.00', reason: 'broken' }))
  const one = {
    id: 'case', title: 'A case', workflow: 'refund', start: { ledgerly: { invoices: [{ invoiceId: 'INV-1', customerId: 'C-1', amount: '120.00', status: 'paid' }] } }, input: { invoiceId: 'INV-1', letter: 'My lamp is broken.' },
    expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }], judges: [{ judge: 'twice' }, { judge: 'tools' }] },
  } as unknown as PackageTest
  const pkg = { ...example, judges: { twice: { id: 'twice', title: 'No call twice', ready: 'same-call-twice', version: 1 }, tools: { id: 'tools', title: 'Right tool', ready: 'chose-the-right-tool', version: 1, own_model: 'allowed' } }, tests: { case: one } } as AgentPackage
  const model = new ScriptedModel((() => JSON.stringify({ reason: 'It asks the same again.', level: 4, call: 2 })) as Reply)
  const result = await runTest(new MemoryBench({ model: () => reader }), pkg, one, { longestMs: 5_000, judge: modelJudge(model, () => 'finance') })
  expect(result).toMatchObject({ result: 'failed', judges: [{ judge: 'twice', good: false, reason: expect.stringMatching(/^Call 2, .+: 1 call asked the same as an earlier one/u), at: { call: 2, event: expect.any(Number) } }, { judge: 'tools', result: 4, good: true, at: { call: 2 } }] })
})
