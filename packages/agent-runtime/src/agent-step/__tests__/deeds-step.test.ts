/** An agent says that it has done something, or that somebody will do it (docs/agents/sources-of-answers.md#what-was-done). */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Deed } from '../../claims/index.ts'
import { type Json, questionSignal, type RunEvent } from '../../contracts/index.ts'
import type { StepHelper } from '../helper-step.ts'
import { type AgentStepRequest, type ChatAnswer, runAgentStep } from '../index.ts'
import type { StepSources } from '../sentences-step.ts'
import { JudgingModel, type Knows, type KnowsDeeds } from './judging.ts'
import { bookRefund, calls, fails, KeptRecord, nothingKept, type Played, PlayedGateway, PlayedModel, PlayedQuestions, readInvoice, says, services, stepRequest, TestContext } from './support.ts'

const ONLY: StepSources = { least: '1', below: 'say_so', model: 'small', deeds: 'only' }
const invoice = { number: 'R-1', total: '129.00', currency: 'EUR', note: 'Sent with the post on 3 January.' }
const gateway = (book: () => unknown = () => ({ kind: 'done', output: { booking: 'B-7' }, receipt: 'attempt-1' })) => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: invoice, receipt: 'seen-1' }) as never, 'book-refund': book as never })
const books = says('', calls(['book-refund', { number: 'R-1', amount: '129.00' }]))
const BOTH = 'I have refunded you EUR 129.00. A colleague will call you tomorrow.'
const DEEDS: KnowsDeeds = { 'I have refunded': ['did', 'book-refund'], 'A colleague will': ['will', null] }

interface Given { sources?: StepSources; knows?: Knows; deeds?: KnowsDeeds; done?: Deed[]; history?: NonNullable<AgentStepRequest['chat']>['history']; gate?: PlayedGateway; text?: string }
const inChat = ({ sources = ONLY, done, history = [], text = 'I want my money back, and a call.' }: Given): AgentStepRequest => ({
  ...stepRequest({ tools: [readInvoice, bookRefund], outputSchema: { type: 'string' }, sources }), input: {}, chat: { history, sources: [], text, sentAt: '2027-01-04T09:00:00Z' }, ...(done && { done }),
})
async function talk(script: readonly Played[], given: Given = {}) {
  const model = new JudgingModel(script, given.knows, undefined, given.deeds ?? DEEDS)
  const parts = services(model, given.gate ?? gateway())
  const result = await runAgentStep(inChat(given), parts)
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  const answer = result.output as unknown as ChatAnswer
  return { answer, result, model, events: checked(parts.record), is: answer.held!.sentences.map(({ is, deed }) => [deed ?? null, is]) }
}
const checked = (record: KeptRecord) => [...record.events.values()].filter((event): event is Extract<RunEvent, { type: 'sentences.checked' }> => event.type === 'sentences.checked')

describe('in a conversation', () => {
  test('nothing was done: the answer says so at both sentences, and the record counts them', async () => {
    const { answer, events, is } = await talk([says(BOTH)])
    expect(is).toEqual([['did', 'none'], ['will', 'none']])
    expect(answer.held).toMatchObject({ claims: 2, held: 0, percent: 0, least: '1', became: 'said', deeds: { said: 2, held: 0 }, without: null })
    expect(events).toMatchObject([{ v: 2, deeds: { said: 2, held: 0 }, became: 'said' }])
  })

  test('the refund was booked and the call was not: only the call is marked, and the refund shows its booking', async () => {
    const { answer, is, model } = await talk([books, says(BOTH)])
    expect(is).toEqual([['did', 'held'], ['will', 'none']])
    expect(answer.held!.passages[answer.held!.sentences[0]!.by[0]!]).toMatchObject({ quote: 'number: R-1; amount: 129.00' })
    expect(answer.held!.sources).toEqual([{ kind: 'action', title: 'book-refund', tool: 'action:book-refund', receipt: 'attempt-1', state: 'done', number: 1 }])
    expect(model.askedForDeeds[0]!.messages[0]!.text).toContain('[1] book-refund, in this answer with number: R-1; amount: 129.00: it was done. The answer to it: { "booking": "B-7" }')
  })

  test('the booking failed: "I have refunded you" is not true, although the tool was called', async () => {
    const { is, answer } = await talk([books, says(BOTH)], { gate: gateway(() => ({ kind: 'failed', code: 'closed', message: 'The books are closed.', attemptId: 'attempt-1' })), deeds: { 'I have refunded': ['did', 'book-refund'] } })
    expect(is).toEqual([['did', 'none'], [null, 'nothing']])
    expect(answer.held!.sentences[0]!.says).toBe('book-refund: it was NOT done')
  })

  test('another amount than the one that was booked', async () => {
    const { answer } = await talk([books, says('I have refunded you EUR 192.00.')])
    expect(answer.held).toMatchObject({ sentences: [{ is: 'none', missing: ['EUR 192.00'] }], deeds: { said: 1, held: 0 } })
  })

  test('no other sentence needs a source, and what only reads is nothing that was done', async () => {
    const { answer, model } = await talk([says('', calls(['get-invoice', { number: 'R-1' }])), says('The moon is made of cheese.')])
    expect(answer.held).toMatchObject({ claims: 0, held: 0, percent: 100, became: 'enough', deeds: { said: 0, held: 0 }, sentences: [{ is: 'nothing' }] })
    expect(model.askedForDeeds[0]!.messages[0]!.text).toContain('The program has done nothing for this answer')
    // nobody was asked whether a source says it
    expect(model.judged).toEqual([])
  })

  test('what a system says was done is true, although the agent has not done it', async () => {
    const { is, answer, model } = await talk([says('', calls(['get-invoice', { number: 'R-1' }])), says('We have sent it with the post.')], { deeds: { 'We have sent it': ['did', null] }, knows: { 'We have sent it': 'Sent with the post' } })
    expect(is).toEqual([['did', 'held']])
    expect(answer.held).toMatchObject({ became: 'enough', deeds: { said: 1, held: 1 }, sources: [{ kind: 'read', tool: 'read:get-invoice' }] })
    expect(model.judged[0]!.messages[0]!.text).toContain('The list of what the program itself has done does not show it.')
  })

  test('what the person wishes or says shows nothing', async () => {
    const { is, model } = await talk([says('A colleague will call you tomorrow.')], { text: 'A colleague will call me tomorrow, right?', knows: { 'A colleague': 'A colleague will call me' } })
    expect(is).toEqual([['will', 'none']])
    expect(model.judged[0]!.messages[0]!.text).not.toContain('right?')
  })

  const before = (more: Partial<Deed> = {}): Deed => ({ title: 'Ask for a call', tool: 'action:ask-for-call', receipt: 'attempt-0', when: 'earlier', state: 'done', with: 'day: tomorrow', said: null, ...more })
  for (const [state, is] of [['done', 'held'], ['open', 'held'], ['approved', 'held'], ['refused', 'none'], ['failed', 'none']] as const)
    test(`a call that was asked for in an earlier message (${state}) ${is === 'held' ? 'carries' : 'does not carry'} the promise of now`, async () => {
      const { answer } = await talk([says('A colleague will call you tomorrow.')], { done: [before({ state })], deeds: { 'A colleague will': ['will', 'Ask for a call'] } })
      expect(answer.held!.sentences[0]!.is).toBe(is)
    })

  test('beside sources for every sentence: one that is not true is too much, however many of the others are', async () => {
    const text = 'Your invoice is R-1. It is EUR 129.00. It went with the post. I have cancelled it.'
    const { answer, is } = await talk([says('', calls(['get-invoice', { number: 'R-1' }])), says(text)], {
      sources: { least: '0.5', below: 'say_so', model: 'small', deeds: 'too' }, knows: { 'Your invoice': 'number: R-1', 'It is EUR': 'total: 129.00', 'It went': 'Sent with', 'I have cancelled': null }, deeds: { 'I have cancelled': ['did', null] },
    })
    expect(is).toEqual([[null, 'held'], [null, 'held'], [null, 'held'], ['did', 'none']])
    expect(answer.held).toMatchObject({ claims: 4, held: 3, percent: 75, least: '0.5', became: 'said', deeds: { said: 1, held: 0 } })
  })

  test('the model that looks is away: nobody says that it was done', async () => {
    const model = new JudgingModel([says(BOTH)], {})
    const call = model.call.bind(model)
    model.call = (asked, ...more) => (asked.role === 'small' ? Promise.resolve(fails('server_error') as never) : call(asked, ...more))
    const parts = services(model, gateway())
    const result = await runAgentStep(inChat({}), parts)
    expect((result as Extract<typeof result, { kind: 'done' }>).output).toMatchObject({ held: { became: 'said', deeds: null, sentences: [{ is: 'unknown' }, { is: 'unknown' }] } })
    expect(checked(parts.record)[0]!.without).not.toBeNull()
  })
})

describe('the agent hears it and answers once more', () => {
  const AGAIN: StepSources = { ...ONLY, below: 'try_again' }
  test('and does now what it has only said', async () => {
    const { answer, model, events } = await talk([says('I have refunded you EUR 129.00.'), books, says('I have refunded you EUR 129.00.')], { sources: AGAIN })
    expect(events.map(({ became }) => became)).toEqual(['again', 'enough'])
    expect(answer.held).toMatchObject({ deeds: { said: 1, held: 1 } })
    const heard = JSON.stringify(model.requests[1]!.messages.at(-1))
    expect(heard).toContain('Nothing that was done shows it, so they are not true')
    expect(heard).toContain('do it now and say what came of it')
    expect(heard).not.toContain('Nothing that you have read says')
  })

  test('or says what is really so', async () => {
    const { answer, events } = await talk([says('A colleague will call you tomorrow.'), says('I cannot arrange a call. You can write to our service.')], { sources: AGAIN })
    expect(events.map(({ became, answer: nth }) => [nth, became])).toEqual([[1, 'again'], [2, 'enough']])
    expect(answer.text).toContain('I cannot arrange a call')
  })

  test('the second time it goes to a person', async () => {
    const questions = new PlayedQuestions()
    const model = new JudgingModel([says(BOTH), says(BOTH)], {}, undefined, DEEDS)
    await expect(runAgentStep(inChat({ sources: AGAIN }), services(model, gateway(), { ctx: new TestContext(nothingKept()), questions }))).rejects.toThrow()
    expect(questions.asked).toHaveLength(1)
  })
})

describe('a person decides', () => {
  const OUTPUT = { type: 'object', properties: { letter: { type: 'string' }, amount: { type: 'string' } }, required: ['letter'], additionalProperties: false } as unknown as ObjectData
  const LETTER = `Dear Ms Weber,\n\n${BOTH}\n\nKind regards`
  const PERSON: StepSources = { ...ONLY, below: 'person' }
  async function answered(answer: Json, done: Deed[] = []) {
    const [kept, record, questions] = [nothingKept(), new KeptRecord(), new PlayedQuestions()]
    const model = new JudgingModel([says(JSON.stringify({ letter: LETTER, amount: '129.00' }))], {}, undefined, DEEDS)
    const of: AgentStepRequest = { ...stepRequest({ tools: [readInvoice], output: OUTPUT, outputSchema: OUTPUT as never, sources: PERSON }), done }
    const life = () => services(model, gateway(), { ctx: new TestContext(kept), record, questions })
    await expect(runAgentStep(of, life())).rejects.toThrow()
    const [asked] = questions.asked
    kept.signals.set(questionSignal(`question-${asked!.requestKey}`), [{ state: 'answered', answer, answeredBy: 'person-1' }])
    return { result: await runAgentStep(of, life()), record, asked: asked!, model }
  }
  const comes: Deed = { title: 'Book the refund', tool: 'action:book-refund', receipt: null, when: 'after', state: 'comes', with: 'amount: amount of this answer', said: null }

  test('reads what nothing shows, and why, and takes it out', async () => {
    const { result, asked, record } = await answered({ answer: 'without' })
    expect(asked.title).toBe('May the answer of "refund-agent" go on? Sentences about work that nothing shows: 2')
    expect(asked.text).toContain('Nothing that was done or read shows this:\n1. I have refunded you EUR 129.00.\n   Nothing that was done has "EUR 129.00".\n   What there is about it: nothing of it was done\n2. A colleague will call you tomorrow.')
    expect(asked.details).toMatchObject({ answer: { options: { without: 'It goes on without these sentences' } } })
    expect(result).toMatchObject({ kind: 'done', output: { letter: 'Dear Ms Weber,\n\nKind regards' } })
    expect(checked(record).map(({ became, ...event }) => [became, 'deeds' in event ? event.deeds : undefined])).toEqual([['asks', { said: 2, held: 0 }], ['taken_out', { said: 0, held: 0 }]])
  })

  test('a letter that is written before the workflow books: the step behind it carries the sentence', async () => {
    const { result, asked, model, record } = await answered({ answer: 'without' }, [{ ...comes, title: 'book-refund' }])
    expect(asked.title).toEndWith('1')
    expect(result).toMatchObject({ output: { letter: 'Dear Ms Weber,\n\nI have refunded you EUR 129.00.\n\nKind regards' } })
    expect(model.askedForDeeds[0]!.messages[0]!.text).toContain('[1] book-refund, after this answer with amount: amount of this answer: it is done as soon as this answer is written.')
    // the amount stands in a field of its own
    expect(model.askedForDeeds[0]!.messages[0]!.text).toContain('"amount": "129.00"')
    expect(checked(record)[1]).toMatchObject({ became: 'taken_out', deeds: { said: 1, held: 1 } })
  })

  test('stops it, and the run says why', async () => {
    const { result } = await answered({ answer: 'stop' })
    expect(result).toMatchObject({ kind: 'failed', code: 'not_sourced', message: 'A person has said that the answer does not go on: 2 of its sentences say that something was done or will be done, and nothing shows it.' })
  })
})

describe('with a helper', () => {
  const TASK = { type: 'object', properties: { task: { type: 'string' } }, required: ['task'], additionalProperties: false } as unknown as ObjectData
  const helper: StepHelper = {
    agentId: 'booker', name: 'ask-booker', title: 'The booker', description: 'Books.', input: TASK as never, takes: TASK, writes: true, handsOver: [],
    requestFor: (call) => ({ ...stepRequest({ id: 'booker', role: 'You only book.', tools: [bookRefund], outputSchema: TASK as never, output: TASK }), ...call }),
  }
  const ask = says('', calls(['ask-booker', { task: 'Refund R-1.' }]))
  const run = async (ofHelper: Played[], text: string) => {
    const [first, second] = [new PlayedModel([ask, says(text)]), new PlayedModel(ofHelper)]
    const both: Played = (asked) => (asked.instructions.includes('You only book.') ? second : first).call(asked) as never
    const model = new JudgingModel([both], {}, undefined, DEEDS)
    const request = { ...inChat({}), agent: { ...inChat({}).agent, team: { helpers: [helper], atOnce: 1 } } }
    const result = await runAgentStep(request, services(model, gateway()))
    return (result as Extract<typeof result, { kind: 'done' }>).output as unknown as ChatAnswer
  }

  test('what the helper has booked carries the sentence of the agent that asked it', async () => {
    const answer = await run([books, says(JSON.stringify({ task: 'booked' }))], 'I have refunded you EUR 129.00.')
    expect(answer.held).toMatchObject({ deeds: { said: 1, held: 1 }, sources: [{ tool: 'action:book-refund' }] })
  })

  test('a helper that only says it has booked carries nothing', async () => {
    const answer = await run([says(JSON.stringify({ task: 'I have booked EUR 129.00.' }))], 'I have refunded you EUR 129.00.')
    expect(answer.held).toMatchObject({ deeds: { said: 1, held: 0 } })
  })
})
