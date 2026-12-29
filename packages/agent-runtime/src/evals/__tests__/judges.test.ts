/** What a test lets be judged, on the example "refund": what each judge gets of a run, and what comes of it. */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage, Judged, PackageJudge, PackageTest } from '@nexgile/agent-spec/schema'
import type { ModelClient } from '../../contracts/index.ts'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { type Reply, ScriptedModel } from '../../testing/index.ts'
import { evidenceOf, type Judge, judgeRun, modelJudge, runTest, type TestResult, type ToRate } from '../index.ts'
import { MemoryBench, type MemoryBenchOptions } from './memory-bench.ts'

const EXAMPLE = packageWith()
const LETTER = 'The lamp arrived broken. I want my money back.'
const refund = (judges: Judged[], more: Partial<PackageTest> = {}): PackageTest => ({
  id: 'case', title: 'A case', workflow: 'refund', start: { ledgerly: { invoices: [{ invoiceId: 'INV-1', customerId: 'C-1', amount: '120.00', status: 'paid' }] } }, input: { invoiceId: 'INV-1', letter: LETTER },
  expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }], ...(judges.length > 0 && { judges }) }, ...more,
})
/** The agent looks at the invoice and says what the letter wants. */
const reader: Reply = (_, place) => (place === 0 ? { calls: [{ name: 'get-invoice', input: { invoiceId: 'INV-1' } }] } : JSON.stringify({ amount: '120.00', reason: 'broken' }))
const REASON = '${steps.read-letter.output.reason}'
const file = (id: string, more: Partial<PackageJudge>): PackageJudge => ({ id, title: `Judge ${id}`, ...more })
const points = file('complete', { question: 'Is it complete?', scale: { points: ['One.', 'Two.', 'Three.'] }, of: REASON })
const withJudges = (...judges: PackageJudge[]): AgentPackage => ({ ...EXAMPLE, judges: Object.fromEntries(judges.map((one) => [one.id, one])) })

/** Says what stands in `gives` for the judge of this id, and keeps what it got. */
function judgeWith(gives: Record<string, number | { code: string }>): Judge & { got: ToRate[] } {
  const got: ToRate[] = []
  return {
    got,
    ask: () => Promise.reject(new Error('nobody asks for it')),
    rate: async (input) => {
      got.push(input)
      const said = gives[input.judge.id]!
      return typeof said === 'number' ? { kind: 'rated', result: said, reason: 'So it is.', asked: 1, costUsd: '0.002' } : { kind: 'none', code: said.code, message: 'Nobody can say.', asked: 2, costUsd: '0.004' }
    },
  }
}
async function run(one: PackageTest, pkg: AgentPackage, judge?: Judge, options: MemoryBenchOptions = {}): Promise<TestResult> {
  return runTest(new MemoryBench({ model: () => reader, ...options }), { ...pkg, tests: { [one.id]: one } }, one, { longestMs: 5_000, ...(judge && { judge }) })
}

describe('a judge that is a model', () => {
  test('gets the field that it looks at, and its result stands in the result of the test', async () => {
    const judge = judgeWith({ complete: 3 })
    const result = await run(refund([{ judge: 'complete' }]), withJudges(points), judge)
    expect(result).toMatchObject({ result: 'passed', failures: [], problem: null, costUsd: '0.002' })
    expect(result.judges).toEqual([{ judge: 'complete', title: 'Judge complete', version: null, result: 3, least: 0, most: 3, goodFrom: 3, good: true, reason: 'So it is.', asked: 1, costUsd: '0.002' }])
    expect(judge.got[0]).toMatchObject({ answer: 'broken', input: { invoiceId: 'INV-1', letter: LETTER }, told: null, read: null, known: null, writers: new Set(['scripted-1', 'scripted-1-2027-01-04']) })
  })
  test('below what is good, the test has failed, and it says why', async () => {
    const result = await run(refund([{ judge: 'complete' }]), withJudges(points), judgeWith({ complete: 2 }))
    expect(result).toMatchObject({ result: 'failed', judges: [{ result: 2, good: false }] })
    expect(result.failures).toEqual([{ check: 'judge', forbidden: false, step: null, message: 'Judge complete: 2 of 3, and it is good from 3 on. So it is.' }])
    // the test itself says from which result on
    expect(await run(refund([{ judge: 'complete', good_from: 2 }]), withJudges(points), judgeWith({ complete: 2 }))).toMatchObject({ result: 'passed', judges: [{ goodFrom: 2, good: true }] })
  })
  test('no result is none: the test could not run, nobody writes 0, and it was paid all the same', async () => {
    const result = await run(refund([{ judge: 'complete' }]), withJudges(points), judgeWith({ complete: { code: 'judge_unclear' } }))
    expect(result).toMatchObject({ result: 'could_not_run', failures: [], costUsd: '0.004', problem: { code: 'judge_unclear', message: '"Judge complete" was not judged: Nobody can say.' }, judges: [{ result: null, good: null, reason: 'Nobody can say.', asked: 2 }] })
    expect(await run(refund([{ judge: 'complete' }]), withJudges(points))).toMatchObject({ result: 'could_not_run', problem: { code: 'no_judge' }, judges: [{ result: null }] })
  })
  test('without a model that judges in the settings nobody reads the made-up name of the area of a test', async () => {
    let areaId = ''
    const bench = new MemoryBench({ model: () => reader })
    const open = bench.open.bind(bench)
    bench.open = async (...given) => {
      const room = await open(...given)
      areaId = room.areaId
      return room
    }
    const models: Pick<ModelClient, 'call'> = { call: () => Promise.resolve({ kind: 'failed', code: 'not_set_up', message: `The settings of the area "${areaId}" name no model for the role "judge".`, usage: null, costUsd: null } as unknown as Awaited<ReturnType<ModelClient['call']>>) }
    for (const one of [refund([{ judge: 'complete' }]), refund([], { expect: { result: 'booked', actions: [{ action: 'book-refund', times: 1 }], judge: ['Is it polite?'] } })]) {
      const result = await runTest(bench, { ...withJudges(points), tests: { [one.id]: one } }, one, { longestMs: 5_000, judge: modelJudge(models, () => areaId) })
      expect(result).toMatchObject({ result: 'could_not_run', problem: { message: expect.stringContaining('The settings of the area in which the tests run name no model for the role "judge".') } })
      expect(JSON.stringify({ ...result, areaId: null })).not.toContain(areaId)
    }
    // a failure stays one, whatever a judge says
    expect(await run(refund([{ judge: 'complete' }], { expect: { result: 'refused', actions: [{ action: 'book-refund', times: 1 }], judges: [{ judge: 'complete' }] } }), withJudges(points), judgeWith({ complete: { code: 'judge_away' } }))).toMatchObject({ result: 'failed' })
  })
  test('sees what the agent was told, and what it has read and was given, when it asks for that', async () => {
    const judge = judgeWith({ all: 100 })
    await run(refund([{ judge: 'all' }]), withJudges(file('all', { question: 'Is it so?', scale: 'percent', good_from: 90, sees: ['instructions', 'sources'], of: REASON })), judge)
    const [{ told, read }] = judge.got as [ToRate]
    expect(told).toStartWith('# Reads the letter of the customer\n\nYou work in the finance team of a shop.')
    expect(told).toContain('## refund-letters')
    expect(read!.map(({ source }) => source)).toEqual(['what "letter-reader" was given', 'what "letter-reader" got from "get-invoice" for {"invoiceId":"INV-1"}'])
    expect(read![0]!.text).toContain('The lamp arrived broken.')
    expect(read![1]!.text).toContain('120.00')
  })
  test('one that holds each sentence against the sources gets all of them, also what the agent was told, and nothing twice', async () => {
    const judge = judgeWith({ sources: 100 })
    await run(refund([{ judge: 'sources' }]), withJudges(file('sources', { ready: 'rests-on-sources', version: 2, of: REASON })), judge)
    const [{ told, read, input, answer }] = judge.got as [ToRate]
    expect([answer, input]).toEqual(['broken', { invoiceId: 'INV-1', letter: LETTER }])
    expect(told).toStartWith('# Reads the letter of the customer\n\nYou work in the finance team of a shop.')
    // what it knows from the business map is a source too
    const known = (EXAMPLE.agents['letter-reader']!.knows ?? []).map((id) => (EXAMPLE.objects[id.split(':')[1]!] ?? EXAMPLE.rules[id.split(':')[1]!])!.title)
    expect(known.length).toBeGreaterThan(0)
    expect(read!.map(({ source }) => source)).toEqual(['what "letter-reader" was given', 'what "letter-reader" got from "get-invoice" for {"invoiceId":"INV-1"}', ...known.map((title) => `what the business map says: ${title}`)])
    for (const { text } of read!.slice(2)) expect(JSON.parse(text)).toBeObject()
  })
  test('what one agent writes to another one, and what an agent keeps itself, is no source. What it remembers is one', async () => {
    const at = { v: 1 as const, step: 'write' }
    const memory = (does: 'recall' | 'remember', input: object, output: object) => ({ type: 'memory.used', ...at, does, memory: '1', entries: [], refused: null, input, output }) as never
    const evidence = evidenceOf([{
      steps: [{ key: 'write', agent: 'a', isDone: true, input: { n: 1 }, output: 'A' }],
      events: [
        memory('remember', { text: 'My own words.' }, {}), memory('recall', {}, { texts: ['Mia wants a call.', 'My own words.'] }), memory('recall', {}, { texts: ['My own words.'] }),
        { type: 'helper.asked', ...at, step: 'write/h/1', helper: 'h', input: { task: 'Say 9 May.' }, handsOver: [] }, { type: 'step.finished', v: 2, step: 'write/h/1', result: 'done', output: 'H', problem: null, observationIds: [] },
      ],
    }])
    expect(evidence.remembered).toEqual([{ agent: 'a', texts: ['Mia wants a call.'] }])
    const judge = judgeWith({ sources: 100, before: 100 })
    const judges = [file('sources', { ready: 'rests-on-sources', version: 2, for: 'every_test' }), file('before', { ready: 'rests-on-sources', version: 1, for: 'every_test' })]
    const shown = { input: { talk: ['mine', 'theirs'] }, given: { talk: ['theirs'] }, output: 'A' }
    await judgeRun(withJudges(...judges), { id: 'x', title: 'X', agent: 'letter-reader', input: {}, expect: {} } as never, new Map(), { evidence: async () => evidence, reveal: async (_run, value) => value }, 'run-1', { shown, output: 'A' }, judge, new AbortController().signal)
    const [now, before] = [judge.got.find(({ judge: { id } }) => id === 'sources')!, judge.got.find(({ judge: { id } }) => id === 'before')!]
    expect([now.input, now.read]).toEqual([shown.given, [{ source: 'what "a" was given', text: '{\n  "n": 1\n}' }, { source: 'what "a" has in its memory', text: 'Mia wants a call.' }]])
    // the first version gets what it has always got
    expect([before.input, before.read!.map(({ source }) => source)]).toEqual([shown.input, ['what "a" was given', 'what "h" was given']])
  })
  test('without a field it gets the whole output, and in a workflow without one what the agents wrote', async () => {
    const judge = judgeWith({ whole: 1 })
    const whole = file('whole', { question: 'Is it so?', scale: 'yes_no' })
    await run(refund([{ judge: 'whole' }]), withJudges(whole), judge)
    expect(judge.got[0]!.answer).toEqual({ refundId: 'R-1' })
    const { output: _, ...workflow } = EXAMPLE.workflows.refund!
    await run(refund([{ judge: 'whole' }]), { ...withJudges(whole), workflows: { refund: workflow } }, judge)
    expect(judge.got[1]!.answer).toEqual({ 'read-letter': { amount: '120.00', reason: 'broken' } })
  })
  test('one that compares gets the known answer, and says so when the test has none', async () => {
    const judge = judgeWith({ same: 5 })
    const same = file('same', { ready: 'same-meaning', version: 1, of: REASON })
    await run(refund([{ judge: 'same', known: 'It was damaged.' }]), withJudges(same), judge)
    expect(judge.got[0]!.known).toBe('It was damaged.')
    expect(await run(refund([{ judge: 'same' }]), withJudges(same), judge)).toMatchObject({ result: 'could_not_run', problem: { code: 'bad_test', message: '"Judge same" was not judged: It compares with the answer that is known to be right, and the test has none. Write it into "known".' } })
  })
  test('never judges what it wrote itself, and one with another name does', async () => {
    const says = (model: string): Pick<ModelClient, 'call'> => ({ call: async (request, signal) => {
      const said = await new ScriptedModel([JSON.stringify({ reason: 'All of it.', points: [true, true, true] })]).call(request, signal)
      return said.kind === 'answer' ? { ...said, model: { connection: 'made-up', model, version: null } } : said
    } })
    expect(await run(refund([{ judge: 'complete' }]), withJudges(points), modelJudge(says('scripted-1'), () => 'finance'))).toMatchObject({ result: 'could_not_run', problem: { code: 'judge_is_writer' } })
    expect(await run(refund([{ judge: 'complete' }]), withJudges(points), modelJudge(says('scripted-2'), () => 'finance'))).toMatchObject({ result: 'passed', judges: [{ result: 3, reason: 'All of it.' }] })
  })
})

describe('a judge that is a program', () => {
  test('needs no model, costs nothing, and looks at the answer or at the tools', async () => {
    const result = await run(refund([
      { check: { kind: 'contains', words: ['broken'] }, of: REASON }, { check: { kind: 'length', of: 'words', max: 1 }, of: REASON }, { check: { kind: 'number', min: '100.00', max: '200.00' }, of: '${steps.read-letter.output.amount}' },
      { check: { kind: 'tool', tool: 'get-invoice', max: 1 } }, { judge: 'pattern' },
    ]), withJudges(file('pattern', { check: { kind: 'pattern', pattern: '^R-[0-9]+$' }, of: '${output.refundId}' })))
    expect(result).toMatchObject({ result: 'passed', costUsd: '0' })
    expect(result.judges!.map(({ judge, title, result, asked, reason }) => [judge, title, result, asked, reason])).toEqual([
      [null, 'Words that have to be there', 1, 0, 'It has all of these words.'], [null, 'Length', 1, 0, 'It has 1 word.'], [null, 'Number within a range', 1, 0, '120.00 is within the range.'],
      [null, 'Use of get-invoice', 1, 0, '"get-invoice" was used once.'], ['pattern', 'Judge pattern', 1, 0, 'The pattern is found.'],
    ])
  })
  test('a tool that only the workflow used was not used by an agent', async () => {
    const result = await run(refund([{ check: { kind: 'tool', tool: 'book-refund' } }, { check: { kind: 'order', tools: ['get-invoice', 'refund-allowed'] } }]), EXAMPLE)
    expect(result.failures.map(({ message }) => message)).toEqual(['Use of book-refund: "book-refund" was not used, and at least once is needed.', 'Order of the tools: "refund-allowed" was not used.'])
  })
  test('a value that is not there in this run is no good answer, also not a short one', async () => {
    const result = await run(refund([], { start: { ledgerly: { invoices: [{ invoiceId: 'INV-1', customerId: 'C-1', amount: '120.00', status: 'open' }] } }, expect: { result: 'refused', judges: [{ check: { kind: 'length', of: 'words', max: 5 }, of: '${output.refundId}' }] } }), EXAMPLE)
    expect(result.failures.map(({ message }) => message)).toEqual(['Length: There is nothing to look at: ${output.refundId} is not there.'])
  })
})

describe('a judge of every test', () => {
  const every = (id: string, more: Partial<PackageJudge>) => file(id, { for: 'every_test', ...more })
  test('judges without being named, once, and after those that the test names', async () => {
    const result = await run(refund([{ judge: 'complete' }]), withJudges(every('short', { check: { kind: 'length', of: 'words', max: 5 }, of: REASON }), { ...points, for: 'every_test' }), judgeWith({ complete: 3 }))
    expect(result.judges!.map(({ judge }) => judge)).toEqual(['complete', 'short'])
  })
  test('leaves out a run in which there is nothing for it, and says so', async () => {
    const paid = every('refund-number', { check: { kind: 'pattern', pattern: '^R-' }, of: '${output.refundId}' })
    const open = refund([], { start: { ledgerly: { invoices: [{ invoiceId: 'INV-1', customerId: 'C-1', amount: '120.00', status: 'open' }] } }, expect: { result: 'refused' } })
    const result = await run(open, withJudges(paid))
    expect(result).toMatchObject({ result: 'passed', notes: ['Judge refund-number: nothing was judged, because ${output.refundId} is not there.'] })
    expect(result.judges).toBeUndefined()
  })
  test('and a run in which no agent came to an end', async () => {
    const result = await run(refund([], { expect: { state: 'failed' } }), withJudges(every('short', { check: { kind: 'length', of: 'words', max: 5 } })), undefined, { model: () => () => 'no JSON at all' })
    expect(result.notes).toEqual(['Judge short: nothing was judged, because no agent has finished its work in this run.'])
  })
})

describe('a test without a judge', () => {
  test('is as it was: nobody reads what was used, and nothing more stands in its result', async () => {
    let looks = 0
    const result = await run(refund([]), EXAMPLE, undefined, { change: (room) => { room.evidence = () => Promise.reject(new Error(`${++looks}`)) } })
    expect([result.result, looks, 'judges' in result]).toEqual(['passed', 0, false])
  })
  test('a judge that the package does not have is a mistake of the test', async () => {
    expect(await run(refund([{ judge: 'gone' }]), EXAMPLE)).toMatchObject({ result: 'could_not_run', problem: { code: 'bad_test', message: 'The package has no judge "gone".' } })
    expect(await run(refund([{ judge: 'tone' }]), withJudges(file('tone', { ready: 'tone', version: 9 })))).toMatchObject({ problem: { message: 'This program does not know version 9 of the ready judge "tone". A newer one does.' } })
  })
})

describe('what a run shows to its judges', () => {
  const asked = (requestKey: string, step: string, id: string, kind: 'read' | 'action' = 'read') => ({ type: 'action.asked', v: 1, requestKey, step, tool: { kind, id }, agentId: 'a', forPerson: null, input: { key: requestKey }, undoes: null }) as const
  const refused = (requestKey: string, by: 'gateway' | 'system') => ({ type: 'action.refused', v: 2, requestKey, problem: { code: 'x', message: 'No.', by }, allowedBy: [] as string[] }) as const
  test('helpers, a second attempt, rules, and what was refused before and after it left', () => {
    const evidence = evidenceOf([
      {
        steps: [{ key: 'write', agent: 'a', isDone: true, input: { n: 1 }, output: 'A' }, { key: 'look', agent: null, isDone: true, input: null, output: 'L' }, { key: 'lost/2', agent: 'b', isDone: false, input: null, output: null }],
        events: [
          { type: 'helper.asked', v: 1, step: 'write/h/1', helper: 'h', input: { q: 1 }, handsOver: [] },
          { type: 'helper.asked', v: 1, step: 'write/h/1', helper: 'h', input: { q: 1 }, handsOver: [] },
          asked('r1', 'write/h/1', 'one'), { type: 'action.done', v: 1, requestKey: 'r1', receipt: '', output: 'one!', allowedBy: [], saw: null },
          { type: 'step.finished', v: 2, step: 'write/h/1', result: 'done', output: 'H', problem: null, observationIds: [] },
          asked('r2', 'write/attempt-2', 'two', 'action'), refused('r2', 'gateway'),
          asked('r3', 'write', 'three', 'action'), refused('r3', 'system'),
          asked('r4', 'look', 'four'),
          { type: 'rule.decided', v: 1, step: 'write/attempt-2', rule: 'five', by: 'expressions', row: null, person: null, input: { a: 1 }, output: { b: 2 } },
          { type: 'rule.decided', v: 1, step: 'look', rule: 'six', by: 'expressions', row: null, person: null, input: {}, output: {} },
          { type: 'model.called', v: 1, step: 'write', role: 'main', model: { connection: 'c', model: 'm', version: 'm-1' }, usage: null, costUsd: null, failure: null },
          { type: 'model.called', v: 1, step: 'write', role: 'main', model: { connection: 'c', model: 'away', version: null }, usage: null, costUsd: null, failure: 'server_error' },
        ],
      },
      { steps: [{ key: 'inside', agent: 'c', isDone: true, input: {}, output: 'C' }], events: [] },
    ])
    expect(evidence.steps).toEqual({ write: 'A', look: 'L' })
    expect(evidence.agents).toEqual([{ step: 'write', agent: 'a', input: { n: 1 }, output: 'A' }, { step: 'write/h/1', agent: 'h', input: { q: 1 }, output: 'H', isHelper: true }, { step: 'inside', agent: 'c', input: {}, output: 'C' }])
    expect(evidence.tools).toEqual([
      { agent: 'h', tool: 'one', input: { key: 'r1' }, output: 'one!' }, { agent: 'a', tool: 'three', input: { key: 'r3' }, output: { problem: 'No.' } }, { agent: 'a', tool: 'five', input: { a: 1 }, output: { b: 2 } },
    ])
    expect([...evidence.models]).toEqual(['m', 'm-1'])
  })
  test('the answer of an agent of another package is something that was read, for whichever agent has asked', () => {
    const told = (step: string, helper: string) => ({ type: 'helper.asked' as const, v: 1 as const, step, helper, input: { q: step }, handsOver: [] })
    const over = (step: string, result: 'done' | 'failed') => ({ type: 'step.finished' as const, v: 2 as const, step, result, output: result === 'done' ? `of ${step}` : null, problem: null, observationIds: [] })
    const [first, below, away] = ['write/attempt-2/credit.expert/1', 'write/attempt-2/clerk/1/credit.expert/1', 'write/attempt-2/credit.expert/2']
    const { tools } = evidenceOf([{
      steps: [{ key: 'write', agent: 'a', isDone: true, input: { n: 1 }, output: 'A' }],
      events: [told(first!, 'credit/expert'), over(first!, 'done'), told('write/attempt-2/clerk/1', 'clerk'), asked('r1', 'write/attempt-2/clerk/1', 'one'), told(below!, 'credit/expert'), over(below!, 'done'), over('write/attempt-2/clerk/1', 'done'), told(away!, 'credit/expert'), over(away!, 'failed')],
    }])
    expect(tools).toEqual([{ agent: 'a', tool: 'credit/expert', input: { q: first! }, output: `of ${first}` }, { agent: 'clerk', tool: 'one', input: { key: 'r1' }, output: null }, { agent: 'clerk', tool: 'credit/expert', input: { q: below! }, output: `of ${below}` }])
  })
})
