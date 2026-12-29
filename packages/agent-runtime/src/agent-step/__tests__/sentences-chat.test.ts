/** The sentences of an answer in a conversation, of a helper, and of an agent with a memory and files: what is a source, and what is none (SAF-5). */
import { describe, expect, test } from 'bun:test'
import { markOf } from '@nexgile/agent-spec/claims'
import type { Agent, ObjectData } from '@nexgile/agent-spec/schema'
import type { JsonObject } from '../../contracts/index.ts'
import { MadeUpAgentMemory } from '../../testing/made-up-agent-memory.ts'
import { agentRequests } from '../from-package.ts'
import { type AgentStepRequest, type AgentStepServices, type ChatAnswer, type LiveEvent, runAgentStep } from '../index.ts'
import type { StepHelper } from '../helper-step.ts'
import type { AnswerReader } from '../live-answer.ts'
import type { StepTool } from '../types.ts'
import type { StepSources } from '../sentences-step.ts'
import { packageWith } from '../../interpreter/__tests__/made-up.ts'
import { MemoryCaseFiles } from '../../testing/memory-files.ts'
import { MemoryWrittenFiles } from '../../testing/memory-written-files.ts'
import { JudgingModel, type Knows } from './judging.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const MEMORY = { about: 'invoiceId', what: 'How the customer wants to be written to.', keep: '90d' }
const READER = 'letter-reader'
const LETTER = { type: 'object', properties: { letter: { type: 'string' } }, required: ['letter'], additionalProperties: false } as unknown as ObjectData

const invoice = { number: 'R-1', total: '129.00', currency: 'EUR', state: 'paid' }
const RULES = [
  { title: 'Refund rules', address: 'https://docs.acme.test/refunds', place: 'page 3', text: 'A lost delivery is paid back in full.' },
  { title: 'Refund rules', address: 'https://docs.acme.test/refunds', place: 'page 4', text: 'The money goes back the way in which the customer paid.' },
]
const findRules: StepTool = { ...readInvoice, ref: { kind: 'read' as const, id: 'find-rules' }, name: 'find-rules', input: { type: 'object', properties: { words: { type: 'string' } }, required: ['words'], additionalProperties: false }, documents: { use: 'explain' as const, connection: 'handbook' } }
const documents = [{ page: 'rules/refunds', version: '7', title: 'Refund rules', address: 'https://docs.acme.test/refunds', changedAt: null, why: null, places: ['page 3', 'page 4'] }]
const gateway = () => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: invoice, receipt: 'seen-1' }) as never, 'find-rules': () => ({ kind: 'done', output: RULES, receipt: 'seen-2', documents }) as never })
const looks = says('', calls(['get-invoice', { number: 'R-1' }], ['find-rules', { words: 'lost' }]))
const SAY: StepSources = { least: '0.8', below: 'say_so', model: 'small' }

const chat = (text = 'Was my invoice paid? I live in Kiel.', more: Partial<NonNullable<AgentStepRequest['chat']>> = {}): NonNullable<AgentStepRequest['chat']> => ({ history: [], sources: [], text, sentAt: '2027-01-04T09:00:00Z', ...more })
async function talk(script: readonly Played[], knows: Knows, { sources = SAY, of = chat(), agent = {} }: { sources?: StepSources | null; of?: NonNullable<AgentStepRequest['chat']>; agent?: Partial<AgentStepRequest['agent']> } = {}) {
  const model = new JudgingModel(script, knows)
  const parts = services(model, gateway())
  const result = await runAgentStep({ ...stepRequest({ tools: [readInvoice, findRules], outputSchema: { type: 'string' }, ...(sources && { sources }), ...agent }), chat: of, input: {} }, parts)
  const events = [...parts.record.events.values()].flatMap((event) => (event.type === 'sentences.checked' ? [event] : []))
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { answer: result.output as unknown as ChatAnswer, result, model, parts, events }
}
const wordsIn = ({ text, held }: ChatAnswer) => held!.sentences.map(({ start, end, is }) => [text.slice(start, end), is])

describe('an answer in a conversation', () => {
  const KNOWS: Knows = { 'Your invoice R-1': 'state: paid', 'We pay a lost': 'paid back in full', 'The money is there': null, 'You live in Kiel': 'I live in Kiel' }

  test('has the signs that the check has found, not those that the model wrote', async () => {
    const { answer } = await talk([looks, says('Your invoice R-1 is paid [source 2]. We pay a lost delivery back in full. The money is there within two days [source 1].')], KNOWS)
    expect(answer.text).toBe('Your invoice R-1 is paid. [source 1] We pay a lost delivery back in full. [source 2] The money is there within two days.')
    expect(answer.sources.map(({ number, title, tool }) => [number, title, tool])).toEqual([[1, 'get-invoice: R-1', 'read:get-invoice'], [2, 'Refund rules', 'read:find-rules']])
    expect(wordsIn(answer)).toEqual([['Your invoice R-1 is paid. [source 1]', 'held'], ['We pay a lost delivery back in full. [source 2]', 'held'], ['The money is there within two days.', 'none']])
    expect(answer.held).toMatchObject({ claims: 3, held: 2, percent: 67, least: '0.8', became: 'said', without: null })
    expect(answer.held!.sources.map(({ kind, title, number }) => [kind, title, number])).toEqual([['read', 'get-invoice: R-1', 1], ['read', 'Refund rules', 2]])
    expect(answer.held!.passages[1]).toEqual({ source: 1, place: 'page 3', quote: 'A lost delivery is paid back in full.', mark: markOf('A lost delivery is paid back in full.') })
  })

  test('what the person said is a source without a sign', async () => {
    const { answer } = await talk([says('You live in Kiel.')], KNOWS)
    expect(answer).toMatchObject({ text: 'You live in Kiel.', sources: [], held: { claims: 1, held: 1, became: 'enough', sources: [{ kind: 'person', title: 'What the person wrote' }] } })
    expect(answer.held!.sources[0]).not.toHaveProperty('number')
  })

  test('so is what they said before, and what an earlier answer has shown, but not what the agent said', async () => {
    const shown = { passages: [{ source: 0, place: 'page 9', quote: 'Lamps have a guarantee of 24 months.', mark: 'm-1' }], sources: [{ kind: 'read' as const, title: 'Guarantees', tool: 'read:find-rules', receipt: 'seen-0' }] }
    const of = chat('And now?', { history: [{ by: 'person', text: 'My order is 4711.', sentAt: '2027-01-03T09:00:00Z' }, { by: 'agent', text: 'Order 4711 comes on 9 January.' }], shown: [shown] })
    const { events } = await talk([says('Your order is 4711. It comes on 9 January. Lamps have a guarantee of 24 months.')], { 'Your order': 'My order is 4711' }, { of })
    const { sentences, sources, passages } = events[0]!.output
    expect(sentences.map(({ is, missing }) => [is, missing])).toEqual([['held', []], ['none', ['9 January']], ['held', []]])
    expect(sentences.flatMap(({ by }) => by.map((one) => [sources[passages[one]!.source]!.title, passages[one]!.place]))).toEqual([['What the person wrote', 'an earlier message'], ['Guarantees', 'page 9']])
  })

  test('nothing is claimed: no model is asked', async () => {
    const { answer, model } = await talk([says('Thank you for your letter! How can I help you?')], {})
    expect(answer.held).toMatchObject({ claims: 0, held: 0, percent: 100, became: 'enough' })
    expect(model.judged).toHaveLength(0)
  })

  test('without the option it is as it was', async () => {
    const { answer, model } = await talk([looks, says('Your invoice R-1 is paid [source 1].')], {}, { sources: null })
    expect(answer).toEqual({ text: 'Your invoice R-1 is paid [source 1].', sources: [expect.objectContaining({ number: 1 })] as never })
    expect(model.judged).toHaveLength(0)
  })

  for (const below of ['say_so', 'person', 'try_again'] as const)
    test(`${below}: the person ${below === 'say_so' ? 'reads it while it is written' : 'reads no word before it is checked'}`, async () => {
      const shown: string[] = []
      const told: LiveEvent[] = []
      const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: (event: LiveEvent) => (told.push(event), Promise.resolve()), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
      const model = new JudgingModel([looks, says('Your invoice R-1 is paid.')], { 'Your invoice R-1': 'state: paid' })
      const parts = services(model, gateway())
      const result = await runAgentStep({ ...stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' }, sources: { ...SAY, below } }), chat: chat(), input: {}, reader }, parts)
      expect(result).toMatchObject({ kind: 'done', output: { text: 'Your invoice R-1 is paid. [source 1]' } })
      expect(shown.some((one) => one.includes('invoice'))).toBe(below === 'say_so')
    })
})

describe('its own words are no source', () => {
  const asks = (things: AgentStepRequest['agent']['sources'], change: Partial<Agent>, input: JsonObject = {}): AgentStepRequest => {
    const pkg = structuredClone(packageWith())
    Object.assign(pkg.agents[READER]!, { tools: [], ...change })
    const of = agentRequests({ dollarsFor: () => '1.10' }).requestFor({
      pkg, agentId: READER, key: 'read-letter', scope: { areaId: 'finance', runId: 'run-1', caseId: 'case-1', releaseDigest: 'sha256:made-up' }, workflowId: 'refund', forPerson: null,
      input: { invoiceId: 'R-1', letter: 'I want my money back.', ...input }, observationIds: ['obs-1'], startedAt: '2027-01-04T09:00:00Z',
    })
    return { ...of, agent: { ...of.agent, sources: things, output: LETTER, outputSchema: LETTER as never } }
  }
  const letter = (text: string) => says(JSON.stringify({ letter: text }))
  const ends = async (request: AgentStepRequest, script: Played[], more: Partial<AgentStepServices> = {}) => {
    const parts = services(new JudgingModel(script), undefined, more)
    const result = await runAgentStep(request, parts)
    return { result, sentences: [...parts.record.events.values()].flatMap((event) => (event.type === 'sentences.checked' ? event.output.sentences : [])), parts }
  }

  test('what it has remembered itself a moment ago, while an older memory is one', async () => {
    const memory = new MadeUpAgentMemory()
    const [mine, older] = ['She wants letters on paper.', 'She moved to Kiel in 2025.']
    await runAgentStep(asks(undefined, { memory: MEMORY }), services(new PlayedModel([says('', calls(['remember', { text: older }])), letter('Yes.')]), undefined, { memory }))
    const now = asks(SAY, { memory: MEMORY })
    now.scope.runId = 'run-2'
    const { sentences } = await ends(now, [says('', calls(['remember', { text: mine }])), says('', calls(['recall', {}])), letter(`${mine} ${older}`)], { memory })
    expect(sentences.map(({ is, missing }) => [is, missing])).toEqual([['none', []], ['held', []]])
  })
  test('a file that it has written itself, while a file that somebody else has sent is one', async () => {
    const [mine, sent] = ['The customer is content.', 'The lamp has a crack.']
    const file = (name: string, text: string) => ({ name, kind: 'text' as const, parts: [{ place: 'Page 1', text }], notes: [], about: { holds: { pages: 1 }, noticed: [] } })
    const SENT = '0190a1b2-0000-7000-8000-000000000001'
    const files: Record<string, ReturnType<typeof file>> = { [SENT]: file('photo.pdf', sent) }
    let id = ''
    const { sentences, parts } = await ends(
      { ...stepRequest({ tools: [], opensFiles: true, writes: { kinds: ['md'], templates: [] }, sources: SAY, output: LETTER, outputSchema: LETTER as never }) },
      [
        says('', calls(['write-file', { name: 'Note', kind: 'md', text: mine }])),
        ({ messages }) => {
          id = /file-case-1-Note\.md-\d+/u.exec(messages.at(-1)!.text)![0]
          files[id] = file('Note.md', mine)
          return says('', calls(['open-file', { file: id }], ['open-file', { file: SENT }]))
        },
        letter(`${mine} ${sent}`),
      ],
      { writtenFiles: new MemoryWrittenFiles(), files: new MemoryCaseFiles(files) },
    )
    expect(sentences.map(({ is }) => is)).toEqual(['none', 'held'])
    expect([...parts.record.events.values()].flatMap((event) => (event.type === 'sentences.checked' ? event.output.sources : []))).toEqual([{ kind: 'file', title: 'photo.pdf', tool: null, receipt: null }])
  })
})

describe('a helper', () => {
  const TASK = { type: 'object', properties: { task: { type: 'string' } }, required: ['task'], additionalProperties: false } as unknown as ObjectData
  const answers = { output: LETTER, outputSchema: LETTER as never }
  const team = (own: StepSources | undefined, ofHelper: StepSources | undefined, tools = [readInvoice]): AgentStepRequest => {
    const helper: StepHelper = {
      agentId: 'reader', name: 'ask-reader', title: 'The reader', description: 'Reads.', input: TASK as never, takes: TASK, writes: false, handsOver: [], ...(ofHelper && { needsSources: true }),
      requestFor: (call) => ({ ...stepRequest({ id: 'reader', role: 'You only read.', tools: [readInvoice], ...answers, ...(ofHelper && { sources: ofHelper }) }), ...call }),
    }
    return stepRequest({ tools, ...answers, ...(own && { sources: own }), team: { helpers: [helper], atOnce: 1 } })
  }
  const letter = (text: string) => says(JSON.stringify({ letter: text }))
  const reads = calls(['get-invoice', { number: 'R-1' }])
  /** Each of the two has its own script. */
  const played = async (request: AgentStepRequest, lead: Played[], reader: Played[]) => {
    const [first, second] = [new PlayedModel(lead), new PlayedModel(reader)]
    const both: Played = (asked) => (asked.instructions.includes('You only read.') ? second : first).call(asked) as never
    const parts = services(new JudgingModel([both], { 'It is EUR': 'total: 129.00' }), gateway())
    const result = await runAgentStep(request, parts)
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    return [...parts.record.events.values()].flatMap((event) => (event.type === 'sentences.checked' ? [{ step: event.step, is: event.output.sentences.map(({ is }) => is), missing: event.output.sentences.flatMap(({ missing }) => missing), titles: event.output.sources.map(({ title }) => title) }] : []))
  }

  test('what it has read is a source for the agent that asked it, what it says is none', async () => {
    const said = 'It is EUR 129.00. It comes on 9 May 2026.'
    expect(await played(team(SAY, undefined, []), [says('', calls(['ask-reader', { task: 'Read R-1.' }])), letter(said)], [says('', reads), letter(said)])).toEqual([
      { step: 'check', is: ['held', 'none'], missing: ['9 May 2026'], titles: ['get-invoice: R-1'] },
    ])
  })

  test('the words of the agent itself do not become a source because it has handed them to a helper', async () => {
    const said = 'It is EUR 129.00. It comes on 9 May 2026.'
    expect(await played(team(SAY, undefined, []), [says('', calls(['ask-reader', { task: said }])), letter(said)], [says('', reads), letter('It is so.')])).toEqual([
      { step: 'check', is: ['held', 'none'], missing: ['9 May 2026'], titles: ['get-invoice: R-1'] },
    ])
  })

  test('what the agent has read that asks it is a source for it, what that agent hands over is none', async () => {
    const said = 'It is EUR 129.00. It comes on 9 May 2026.'
    expect(await played(team(undefined, SAY), [says('', reads), says('', calls(['ask-reader', { task: said }])), letter('Done.')], [letter(said)])).toEqual([
      { step: 'check/reader/1', is: ['held', 'none'], missing: ['9 May 2026'], titles: ['get-invoice: R-1'] },
    ])
  })
})
