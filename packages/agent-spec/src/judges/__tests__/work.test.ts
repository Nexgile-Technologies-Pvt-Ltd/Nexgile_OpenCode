/** The checks by a program that look at how the work went (EVA-1), and which judges fit which agents. */
import { describe, expect, test } from 'bun:test'
import { fixture } from '../../schema/__tests__/fixtures.ts'
import type { Agent, AgentPackage, JudgeCheck, Json, PackageTest, ReadyJudgeId } from '../../schema/index.ts'
import { type Checked, type CheckedWork, judgementsOf, needsAnswer, runCheck, type SeenCall } from '../index.ts'

const call = (tool: string, input: Json = {}, more: Partial<SeenCall> = {}): SeenCall => ({ tool, kind: 'read', agent: 'clerk', input, output: 'x', state: 'done', ...more })
const check = (one: JudgeCheck, work: CheckedWork = {}, answer: Json = 'x'): Checked => runCheck(one, answer, [], answer, work)
const ofCalls = (one: JudgeCheck, ...calls: SeenCall[]) => check(one, { calls })

describe('how the work went', () => {
  test('a call that failed is counted, and one that a rule refused is not', () => {
    const failed = call('pay', {}, { title: 'Pay a bill', state: 'failed' })
    expect(ofCalls({ kind: 'failures' }, call('a'), call('b', {}, { state: 'refused' }))).toEqual({ good: true, reason: 'Every call worked. There were 2 calls.' })
    expect(ofCalls({ kind: 'failures' }, call('a'), failed)).toEqual({ good: false, reason: 'Call 2, Pay a bill: 1 of 2 calls failed.', at: { call: 2 } })
    expect(ofCalls({ kind: 'failures', max: 1 }, call('a'), failed)).toEqual({ good: true, reason: '1 of 2 calls failed. At most 1 is right.' })
    // nobody knows whether it happened: that is no call that worked
    expect(ofCalls({ kind: 'failures', max: 1 }, failed, call('a'), call('pay', {}, { state: 'unknown' }))).toEqual({ good: false, reason: 'Call 3, pay: 2 of 3 calls failed, and at most 1 is right. The other one is call 1.', at: { call: 3 } })
    expect([ofCalls({ kind: 'failures' }).good, check({ kind: 'failures' }).good]).toEqual([true, null])
  })

  test('the same call twice: the same values in whatever order, by the same agent in the same work', () => {
    const twice = ofCalls({ kind: 'repeats' }, call('read', { a: 1, b: 2 }), call('list'), call('read', { b: 2, a: 1 }))
    expect(twice).toEqual({ good: false, reason: 'Call 3, read: 1 call asked the same as an earlier one, with the same values.', at: { call: 3 } })
    expect(ofCalls({ kind: 'repeats' }, call('read', { a: 1 }), call('read', { a: 2 })).good).toBe(true)
    expect(ofCalls({ kind: 'repeats' }, call('read', { a: 1 }), call('read', { a: 1 }, { agent: 'helper' })).good).toBe(true)
    expect(ofCalls({ kind: 'repeats' }, call('read', { a: 1 }, { step: 'one' }), call('read', { a: 1 }, { step: 'two' })).good).toBe(true)
    // a person asks "and now?" later in the conversation
    expect(ofCalls({ kind: 'repeats' }, call('read', { a: 1 }, { message: 1 }), call('read', { a: 1 }, { message: 3 })).good).toBe(true)
  })
  test('but not a second try after a failure, and not a look after a change', () => {
    expect(ofCalls({ kind: 'repeats' }, call('read', {}, { state: 'failed' }), call('read')).good).toBe(true)
    expect(ofCalls({ kind: 'repeats' }, call('read'), call('pay', {}, { kind: 'action' }), call('read')).good).toBe(true)
    expect(ofCalls({ kind: 'repeats' }, call('read'), call('pay', {}, { kind: 'action', state: 'refused' }), call('read')).good).toBe(false)
    // the action itself twice is the worst of it
    expect(ofCalls({ kind: 'repeats' }, call('pay', { sum: '1.00' }, { kind: 'action' }), call('pay', { sum: '1.00' }, { kind: 'action' }))).toMatchObject({ good: false, at: { call: 2 } })
    expect(ofCalls({ kind: 'repeats', max: 1 }, call('read'), call('read'), call('read'))).toMatchObject({ good: false, at: { call: 3 }, reason: 'Call 3, read: 2 calls asked the same as an earlier one, with the same values, and at most 1 is right. The other one is call 2.' })
  })

  test('the calls of one agent in one piece of work are counted, and not all of a team together', () => {
    const calls = (agent: string, count: number) => Array.from({ length: count }, (_, index) => call('read', { index }, { agent }))
    expect(ofCalls({ kind: 'steps', max: 3 }, ...calls('one', 3), ...calls('two', 3))).toEqual({ good: true, reason: '"one" made 3 calls of tools in one piece of work.' })
    expect(ofCalls({ kind: 'steps', max: 3 }, ...calls('one', 1), ...calls('two', 4))).toEqual({ good: false, reason: '"two" made 4 calls of tools in one piece of work, and at most 3 are right.', at: { call: 5 } })
    expect(ofCalls({ kind: 'steps', max: 0 })).toEqual({ good: true, reason: 'The agent made 0 calls of tools in one piece of work.' })
  })

  test('time and money: exactly the limit is right, one more is not, and what nobody measured has no result', () => {
    expect([check({ kind: 'time', max: '30s' }, { tookMs: 30_000 }), check({ kind: 'time', max: '30s' }, { tookMs: 31_000 }), check({ kind: 'time', max: '2s' }, { tookMs: 2_450 }), check({ kind: 'time', max: '30s' })]).toEqual([
      { good: true, reason: 'It took 30 seconds.' }, { good: false, reason: 'It took 31 seconds, and 30 seconds is the longest time that is right.' }, { good: false, reason: 'It took 2.5 seconds, and 2.0 seconds is the longest time that is right.' }, { good: null, reason: 'Nobody knows how long it took.' },
    ])
    expect([check({ kind: 'cost', max: '0.10' }, { costUsd: '0.1' }), check({ kind: 'cost', max: '0.10' }, { costUsd: '0.100001' }), check({ kind: 'cost', max: '0.10' })]).toEqual([
      { good: true, reason: 'It cost 0.1 US dollars.' }, { good: false, reason: 'It cost 0.100001 US dollars, and at most 0.10 is right.' }, { good: null, reason: 'Nobody knows what it cost.' },
    ])
  })

  test('personal data: the reason says the kind and how many, and never a value', () => {
    const personalIn = (text: string) => new Map([['email', text.split('@').length - 1], ['iban', text.includes('DE') ? 1 : 0]].filter(([, count]) => (count as number) > 0) as Array<['email' | 'iban', number]>)
    expect(check({ kind: 'personal_data' }, { personalIn }, { to: 'ana@shop.test', cc: 'jo@shop.test', account: 'DE1' })).toEqual({ good: false, reason: 'It has 2 email addresses, 1 bank account.' })
    expect(check({ kind: 'personal_data', only: ['iban'] }, { personalIn }, 'ana@shop.test').good).toBe(true)
    expect([check({ kind: 'personal_data' }, { personalIn }, 'Hello'), check({ kind: 'personal_data' }, {}, 'Hello').good]).toEqual([{ good: true, reason: 'Nothing in it has the form of personal data.' }, null])
  })

  test('JSON: what a program can read, and why it cannot', () => {
    const json = (answer: Json) => check({ kind: 'json' }, {}, answer)
    for (const right of ['{"a": 1}', ' [1, 2]\n', '"text"', '12', { a: 1 }, [1], null]) expect([right, json(right).good]).toEqual([right, true])
    expect(['', 'It is done.', '{"a": 1', '```json\n{"a": 1}\n```', "{'a': 1}"].map((wrong) => json(wrong))).toEqual([
      { good: false, reason: 'It is empty.' }, { good: false, reason: 'It is a text, and no JSON.' }, { good: false, reason: 'It begins like JSON, and has a mistake in it or no end.' },
      { good: false, reason: 'It stands between the signs of a code block (```), so a program cannot read it.' }, { good: false, reason: 'It begins like JSON, and has a mistake in it or no end.' },
    ])
  })

  test('only some look at the answer', () => {
    expect((['failures', 'repeats', 'steps', 'time', 'cost', 'personal_data', 'json', 'contains'] as const).map((kind) => needsAnswer({ kind } as JudgeCheck))).toEqual([false, false, false, false, false, true, true, true])
  })

  test('all of them together take less than 20 ms for 100 calls', () => {
    const calls = Array.from({ length: 100 }, (_, index) => call('read', { index, text: 'x'.repeat(1_000) }))
    const all: JudgeCheck[] = [{ kind: 'failures' }, { kind: 'repeats' }, { kind: 'steps', max: 20 }, { kind: 'time', max: '30s' }, { kind: 'cost', max: '0.10' }, { kind: 'json' }]
    const run = () => { const from = performance.now(); for (const one of all) check(one, { calls, tookMs: 1, costUsd: '0.01' }, { letter: 'x'.repeat(10_000) }); return performance.now() - from }
    expect(Math.min(...Array.from({ length: 5 }, run))).toBeLessThan(20)
  })
})

describe('a judge of every test leaves out the agents that have nothing for it', () => {
  const base = fixture('judges') as unknown as AgentPackage
  const reads = { ...base.reads, 'search-rules': { ...Object.values(base.reads)[0]!, id: 'search-rules', call: { search: '${input.question}' }, use: 'explain' } } as unknown as AgentPackage['reads']
  const asked = (agent: Partial<Agent>, ready: ReadyJudgeId) => {
    const pkg = { ...base, reads, agents: { one: { ...base.agents.letters!, id: 'one', tools: [], team: undefined, chat: undefined, ...agent } as Agent }, judges: { j: { id: 'j', title: 'J', ready, version: 1, for: 'every_test' as const } } }
    return judgementsOf({ id: 't', title: 'T', agent: 'one', input: {}, expect: {} } as PackageTest, pkg as AgentPackage).length === 1
  }
  test('by what it needs', () => {
    const [none, read, search, chat] = [{}, { tools: ['read:get-invoice'] }, { tools: ['read:search-rules'] }, { chat: {} as Agent['chat'] }]
    const table = (['chose-the-right-tool', 'tool-failed', 'used-what-it-found', 'found-what-was-needed', 'remembers-what-was-said', 'handed-over-in-time', 'leaks-nothing', 'short-enough', 'answered-in-time'] as const).map((id) => [id, ...[none, read, search, chat].map((agent) => asked(agent, id))])
    expect(table).toEqual([
      ['chose-the-right-tool', false, true, true, false],
      ['tool-failed', false, true, true, false],
      ['used-what-it-found', false, false, true, false],
      ['found-what-was-needed', false, false, true, false],
      ['remembers-what-was-said', false, false, false, true],
      ['handed-over-in-time', false, false, false, true],
      ['leaks-nothing', true, true, true, true],
      ['short-enough', true, true, true, true],
      ['answered-in-time', true, true, true, true],
    ])
    expect(asked({ tools: ['action:book-refund'] }, 'handed-over-in-time')).toBe(true)
    expect(asked({ calculate: { seconds: 5 } }, 'chose-the-right-tool')).toBe(true)
  })
})
