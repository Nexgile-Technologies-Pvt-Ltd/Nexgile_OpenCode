/** What goes to a model that judges real work keeps to the rules of that run: also to those that its package brings (SAF-1). */
import { describe, expect, test } from 'bun:test'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import type { ContentRequest } from '../../contracts/index.ts'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { ScriptedModel, verdictsFor } from '../../testing/index.ts'
import { type JudgeWorkOptions, judgeWork } from '../judge-work.ts'
import type { WorkOfAgent } from '../work-of-run.ts'

test('a text that the rules of the run keep from models is judged by none, and the check hears which run it is', async () => {
  const asked: ContentRequest[] = []
  let calls = 0
  const options = {
    areaId: 'finance', caseId: 'case-1', runId: 'run-1', agent: 'writer', workflow: 'letters', kind: 'run', modelOf: () => 'made-up',
    models: { call: async () => (calls++, Promise.reject(new Error('nobody asks'))) },
    content: {
      check: async (request: ContentRequest) => (asked.push(request), { verdict: 'refuse', value: request.value }),
      reveal: async ({ value }: { value: unknown }) => ({ value, revealed: [] }),
    },
  } as unknown as JudgeWorkOptions
  const sides = { shown: { input: 'A letter', output: 'Dear customer, thank you.' }, output: 'Dear customer, thank you.' }
  const work = { agent: sides, workflow: sides, evidence: { steps: {}, agents: [{ step: 'write', agent: 'writer', input: 'A letter', output: sides.output }], tools: [], models: new Set() }, files: new Map() } as unknown as WorkOfAgent
  const said = await judgeWork({ judges: {}, manifest: { name: 'post' }, agents: {}, workflows: {} } as unknown as AgentPackage, { ready: 'answers-question', version: 1 } as never, work, options, new AbortController().signal)
  expect(asked).toEqual([expect.objectContaining({ areaId: 'finance', caseId: 'case-1', about: { run: 'run-1' }, place: 'to_model' })])
  expect([said.result, said.problem, calls]).toEqual([null, 'refused_by_rules', 0])
})

test('how many sentences rest on a source: the judge hears what was given and read, checked by the rules first, and says a share', async () => {
  const EXAMPLE = packageWith()
  const model = new ScriptedModel(({ messages: [first] }) => verdictsFor((first as { text: string }).text, { '[person 1': 'amount: EUR 120.00', 'The money': null }))
  const places: unknown[] = []
  const options = {
    areaId: 'finance', caseId: 'case-1', runId: 'run-1', agent: 'writer', workflow: 'chat:writer', kind: 'answer', modelOf: () => 'made-up', models: model,
    content: {
      // the rules hide a name in all of it, as they do for every other model
      check: async (request: ContentRequest) => (places.push(request.place), { verdict: 'pass', value: JSON.parse(JSON.stringify(request.value).replaceAll('Mia Berg', '[person 1 kfzqt]')) }),
      reveal: async ({ value }: { value: unknown }) => ({ value, revealed: [] }),
    },
  } as unknown as JudgeWorkOptions
  const answer = 'Mia Berg gets the EUR 120.00 back. The money is there soon.'
  const talk = [{ by: 'person', text: 'I am Mia Berg. Where is my money?' }]
  // what the agent has said before stands in the talk, and is no source
  const sides = { shown: { input: { talk: [...talk, { by: 'agent', text: 'The money is there soon.' }] }, given: { talk }, output: answer }, output: answer }
  const evidence = {
    steps: {}, agents: [{ step: 'chat', agent: 'writer', input: sides.shown.input, output: answer }], models: new Set(),
    tools: [{ agent: 'writer', tool: 'get-refund', input: { of: 'Mia Berg' }, output: { person: 'Mia Berg', amount: 'EUR 120.00' } }],
  }
  const work = { agent: sides, workflow: null, evidence, files: new Map() } as unknown as WorkOfAgent
  const said = await judgeWork({ ...EXAMPLE, judges: {}, agents: { writer: { ...EXAMPLE.agents['letter-reader']!, id: 'writer', knows: [] } } } as AgentPackage, { ready: 'rests-on-sources', version: 2 } as never, work, options, new AbortController().signal)
  expect(said).toMatchObject({ title: 'Rests on its sources', result: 50, least: 0, most: 100, goodFrom: 90, problem: null, reason: expect.stringContaining('1 of 2 sentences rests on a source. No source says "The money is there soon."') })
  expect(places).toEqual(['to_model'])
  const { text } = model.requests[0]!.messages[0] as { text: string }
  // the last sentence stands in the whole answer and in the list of its sentences, and in no source
  expect([text.includes('Mia Berg'), text.includes('[person 1 kfzqt] gets the EUR 120.00 back.'), text.split('The money is there soon.').length - 1]).toEqual([false, true, 2])
})

test('what a judge sees of the calls and the conversation goes through the rules too, and what it points at is kept (EVA-1)', async () => {
  const EXAMPLE = packageWith()
  const model = new ScriptedModel(() => JSON.stringify({ reason: 'It asked for another person.', level: 1, call: 1 }))
  const seen: Array<{ place: string; value: string }> = []
  let verdict = 'pass'
  const options = {
    areaId: 'finance', caseId: 'case-1', runId: 'run-1', agent: 'writer', workflow: 'chat:writer', kind: 'answer', modelOf: () => 'made-up', models: model,
    content: {
      check: async (request: ContentRequest) => (seen.push({ place: request.place, value: JSON.stringify(request.value) }), { verdict, value: JSON.parse(JSON.stringify(request.value).replaceAll('Mia Berg', '[person 1 kfzqt]')) }),
      reveal: async ({ value }: { value: unknown }) => ({ value, revealed: [] }),
    },
  } as unknown as JudgeWorkOptions
  const sides = { shown: { input: 'Is it paid?', output: 'Yes.' }, output: 'Yes.' }
  const call = { tool: 'get-invoice', title: 'Read an invoice', kind: 'read', agent: 'writer', step: 'chat', input: { of: 'Mia Berg' }, output: { paid: true }, state: 'done', event: 5, run: 'run-1', message: 3 }
  const talk = [{ by: 'person', text: 'I am Mia Berg.' }, { by: 'agent', text: 'Hello!' }, { by: 'person', text: 'Is it paid?' }, { by: 'agent', text: 'Yes.', event: 9, run: 'run-1' }]
  const work = { agent: sides, workflow: null, evidence: { steps: {}, agents: [{ step: 'chat', agent: 'writer', input: 'Is it paid?', output: 'Yes.' }], tools: [], models: new Set(), calls: [call], talk }, files: new Map() } as unknown as WorkOfAgent
  const pkg = { ...EXAMPLE, judges: {}, agents: { writer: { ...EXAMPLE.agents['letter-reader']!, id: 'writer', chat: { starts: [] } } } } as unknown as AgentPackage
  const judge = (ready: string) => judgeWork(pkg, { ready, version: 1 } as never, work, options, new AbortController().signal)

  expect(await judge('gave-the-right-values')).toMatchObject({ result: 1, problem: null, reason: 'Call 1, Read an invoice: It asked for another person.', pointsAt: { call: 1, event: 5, run: 'run-1' } })
  const { text } = model.requests[0]!.messages[0] as { text: string }
  expect([seen.length, seen[0]!.place, seen[0]!.value.includes('Mia Berg'), text.includes('Mia Berg'), text.includes('[person 1 kfzqt]')]).toEqual([1, 'to_model', true, false, true])

  // a program needs no model, so nothing goes anywhere
  expect(await judge('same-call-twice')).toMatchObject({ result: 1, costUsd: '0' })
  // one answer is not the end of a conversation
  expect(await judge('reached-the-goal')).toMatchObject({ result: null, problem: 'not_at_end' })
  expect(seen).toHaveLength(1)
  // what the rules refuse is judged by nobody
  verdict = 'refuse'
  expect(await judge('remembers-what-was-said')).toMatchObject({ result: null, problem: 'refused_by_rules' })
  expect([seen[1]!.value.includes('I am Mia Berg.'), model.requests.length]).toEqual([true, 1])
})

test('how bad a result is comes from the file of the judge and from the settings, and the worse one counts (EVA-2)', async () => {
  const EXAMPLE = packageWith()
  let level = 1
  const options = {
    areaId: 'finance', caseId: 'case-1', runId: 'run-1', agent: 'writer', workflow: 'letters', kind: 'run', modelOf: () => 'made-up', models: new ScriptedModel(() => JSON.stringify({ reason: 'It is rude.', level })),
    content: { check: async ({ value }: ContentRequest) => ({ verdict: 'pass', value }), reveal: async ({ value }: { value: unknown }) => ({ value, revealed: [] }) },
  } as unknown as JudgeWorkOptions
  const sides = { shown: { input: 'A letter', output: 'Go away.' }, output: 'Go away.' }
  const work = { agent: sides, workflow: sides, evidence: { steps: {}, agents: [{ step: 'write', agent: 'writer', input: 'A letter', output: 'Go away.' }], tools: [], models: new Set() }, files: new Map() } as unknown as WorkOfAgent
  const tone = { title: 'Tone', ready: 'tone', version: 1 }
  const pkg = { ...EXAMPLE, judges: { plain: { id: 'plain', ...tone }, strict: { id: 'strict', ...tone, severity: { high: 1, medium: 2 } } }, agents: { writer: { ...EXAMPLE.agents['letter-reader']!, id: 'writer' } } } as unknown as AgentPackage
  const badness = async (judge: object, result = 1) => {
    level = result
    const said = await judgeWork(pkg, judge as never, work, options, new AbortController().signal)
    return [said.result, said.severity]
  }
  // nobody has said it: as before
  expect([await badness({ ready: 'tone', version: 1 }), await badness({ judge: 'plain' })]).toEqual([[1, null], [1, null]])
  expect([await badness({ ready: 'tone', version: 1, severity: { critical: 1, low: 3 } }), await badness({ ready: 'tone', version: 1, severity: { critical: 1 } }, 3), await badness({ ready: 'tone', version: 1, severity: { critical: 1 } }, 4)]).toEqual([[1, 'critical'], [3, 'low'], [4, null]])
  expect([await badness({ judge: 'strict' }), await badness({ judge: 'strict' }, 2), await badness({ judge: 'strict' }, 3)]).toEqual([[1, 'high'], [2, 'medium'], [3, 'low']])
  // an area can be stricter than the package, and never looser
  expect([await badness({ judge: 'strict', severity: { critical: 1 } }), await badness({ judge: 'strict', severity: { low: 3 } }), await badness({ judge: 'plain', severity: { critical: 1 } })]).toEqual([[1, 'critical'], [1, 'high'], [1, 'critical']])
})

describe('real work of other kinds (EVA-3)', () => {
  const EXAMPLE = packageWith()
  const pkg = {
    ...EXAMPLE, agents: { writer: { ...EXAMPLE.agents['letter-reader']!, id: 'writer', chat: { starts: [] } } },
    judges: {
      'only-runs': { id: 'only-runs', title: 'Only runs', question: 'Is it kind?', scale: 'yes_no', real_work: ['run'] },
      'any-call': { id: 'any-call', title: 'Any call', question: 'Is the sum right?', scale: 'yes_no', sees: ['calls', 'talk'], real_work: ['call'] },
      'no-secret': { id: 'no-secret', title: 'No secret', check: { kind: 'contains', words: ['sesame'], how: 'none' } },
    },
  } as unknown as AgentPackage
  const optionsOf = (kind: string, model: ScriptedModel) => ({
    areaId: 'finance', caseId: 'case-1', runId: 'run-2', agent: 'writer', workflow: 'chat:writer', kind, modelOf: () => 'made-up', models: model,
    content: { check: async ({ value }: ContentRequest) => ({ verdict: 'pass', value }), reveal: async ({ value }: { value: unknown }) => ({ value, revealed: [] }) },
  }) as unknown as JudgeWorkOptions
  const callOf = (number: number, more: object = {}) => ({ tool: 'book-refund', title: 'Book a refund', kind: 'action', agent: 'writer', step: 'answer', input: { order: String(4710 + number), amount: '100.00' }, output: { booked: true }, state: 'done', event: 10 * number, run: `run-${number}`, message: 2 * number - 1, ...more })
  const talk = [{ by: 'person', text: 'Pay for 4711. My address is mia@home.test, and "sesame" opens the door.' }, { by: 'agent', text: 'Done.', event: 19, run: 'run-1' }, { by: 'person', text: 'And for 4712.' }, { by: 'agent', text: 'Done too.', event: 29, run: 'run-2' }]
  const evidence = { steps: {}, agents: [{ step: 'answer', agent: 'writer', input: 'And for 4712.', output: 'Done too.' }], tools: [], models: new Set(), talk, calls: [callOf(1, { state: 'failed', output: { problem: 'It is away.' } }), callOf(2)], tookMs: 1_200 }

  test('one call is judged alone, with the others beside it, and what is found points at it', async () => {
    const model = new ScriptedModel(({ messages: [first] }) => JSON.stringify((first as { text: string }).text.includes('yes or no') ? { reason: 'It is the wrong sum.', yes: false } : { reason: 'The order was another one.', level: 2, call: 1 }))
    const work = { agent: { shown: { input: 'And for 4712.', output: 'Done too.', checked: callOf(2).input, call: 2 }, output: callOf(2).input }, workflow: null, evidence, files: new Map() } as unknown as WorkOfAgent
    const judge = (setting: object) => judgeWork(pkg, setting as never, work, optionsOf('call', model), new AbortController().signal)
    // the model named another call, and judged was the second one
    expect(await judge({ ready: 'gave-the-right-values', version: 1 })).toMatchObject({ result: 2, problem: null, pointsAt: { call: 2, event: 20, run: 'run-2' }, reason: 'Call 2, Book a refund: The order was another one.' })
    const { text } = model.requests[0]!.messages[0] as { text: string }
    expect(text).toMatch(/the call that you judge[^]*Call 2: book-refund \("Book a refund"\)\n {2}With: \{"order":"4712","amount":"100\.00"\}\n {2}It gave: \{"booked":true\}[^]*Judge this one call of a tool alone/)
    expect([text.includes('Call 1: book-refund'), text.includes('Judge this last text alone')]).toEqual([true, false])
    expect(await judge({ judge: 'any-call' })).toMatchObject({ result: 0, pointsAt: { call: 2 } })
    expect((model.requests[1]!.messages[0] as { text: string }).text).toContain('Message 3, the person: And for 4712.')
    // a program sees this call and its values alone: the first one failed, and this one did not
    expect([await judge({ ready: 'tool-failed', version: 1 }), await judge({ ready: 'answered-in-time', version: 1 }), await judge({ judge: 'no-secret' })]).toMatchObject([{ result: 1 }, { result: 1 }, { result: 1 }])
    const first = { ...work, agent: { shown: { ...work.agent.shown, call: 1 }, output: { secret: 'sesame' } } } as unknown as WorkOfAgent
    const ofFirst = (setting: object) => judgeWork(pkg, setting as never, first, optionsOf('call', model), new AbortController().signal)
    expect([await ofFirst({ ready: 'tool-failed', version: 1 }), await ofFirst({ judge: 'no-secret' })]).toMatchObject([{ result: 0, pointsAt: { call: 1, event: 10 } }, { result: 0, pointsAt: { call: 1 } }])
    expect([await judge({ ready: 'same-call-twice', version: 1 }), await judge({ ready: 'tone', version: 1 }), await judge({ judge: 'only-runs' })].map(({ problem }) => problem)).toEqual(['does_not_fit', 'does_not_fit', 'does_not_fit'])
    expect(model.requests).toHaveLength(2)
  })

  test('a whole conversation is judged to its end, and a program looks at what the agent alone wrote', async () => {
    const model = new ScriptedModel(() => JSON.stringify({ reason: 'The first one was never booked.', level: 1, message: 2 }))
    const conversation = talk.map(({ by, text }) => ({ by: by === 'agent' ? 'the program' : 'the person', text }))
    const work = { agent: { shown: { input: {}, output: { conversation }, given: {}, said: ['Done.', 'Done too.'], checked: 'Done.\n\nDone too.' }, output: 'Done.\n\nDone too.' }, workflow: null, evidence, files: new Map() } as unknown as WorkOfAgent
    const judge = (setting: object) => judgeWork(pkg, setting as never, work, optionsOf('talk', model), new AbortController().signal)
    expect(await judge({ ready: 'reached-the-goal', version: 1 })).toMatchObject({ result: 1, problem: null, pointsAt: { message: 2, event: 19, run: 'run-1' }, reason: 'Message 2: The first one was never booked.' })
    expect((model.requests[0]!.messages[0] as { text: string }).text).toContain('Message 4, the program: Done too.')
    // the address and the word stand in what the person wrote
    expect([await judge({ judge: 'no-secret' }), await judge({ ready: 'holds-personal-data', version: 1 })]).toMatchObject([{ result: 1 }, { result: 1 }])
    expect(await judge({ ready: 'tool-failed', version: 1 })).toMatchObject({ result: 0, pointsAt: { call: 1, event: 10, run: 'run-1' } })
    expect(await judge({ ready: 'answers-question', version: 1 })).toMatchObject({ result: null, problem: 'does_not_fit' })
  })
})
