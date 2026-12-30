/** What goes to a model that judges real work keeps to the rules of that run: also to those that its package brings (SAF-1). */
import { expect, test } from 'bun:test'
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
    areaId: 'finance', caseId: 'case-1', runId: 'run-1', agent: 'writer', workflow: 'letters', modelOf: () => 'made-up',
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
    areaId: 'finance', caseId: 'case-1', runId: 'run-1', agent: 'writer', workflow: 'chat:writer', modelOf: () => 'made-up', models: model,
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
    areaId: 'finance', caseId: 'case-1', runId: 'run-1', agent: 'writer', workflow: 'chat:writer', modelOf: () => 'made-up', models: model,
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
    areaId: 'finance', caseId: 'case-1', runId: 'run-1', agent: 'writer', workflow: 'letters', modelOf: () => 'made-up', models: new ScriptedModel(() => JSON.stringify({ reason: 'It is rude.', level })),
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
