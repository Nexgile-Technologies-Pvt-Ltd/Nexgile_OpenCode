/** Three things stand in one letter, and the agent answers two (docs/agents/sources-of-answers.md#what-was-asked). */
import { describe, expect, test } from 'bun:test'
import { type Json, type JsonObject, questionSignal, type RunEvent } from '../../contracts/index.ts'
import { type AgentStepRequest, type ChatAnswer, runAgentStep } from '../index.ts'
import type { StepSources } from '../sentences-step.ts'
import type { StepTool } from '../types.ts'
import { JudgingModel, type KnowsAsks, type KnowsDeeds } from './judging.ts'
import { bookRefund, calls, fails, KeptRecord, nothingKept, type Played, PlayedGateway, PlayedQuestions, readInvoice, says, services, stepRequest, TestContext } from './support.ts'

const MAIL = 'Where is my parcel? And please send the invoice to my new address. Can I still change the colour?'
const ASKS: KnowsAsks = {
  'Where is my parcel': [['where the parcel is', 'parcel']], 'And please send': [['send the invoice to the new address', 'invoice']], 'Can I still': [['whether the colour can be changed', 'colour']],
}
const TWO = 'Your parcel comes on Friday. You can still change the colour.'
const ALL = `${TWO} I cannot change the address of the invoice, and the office can.`
const ONLY: StepSources = { least: '1', below: 'say_so', model: 'small', asks: 'only' }

const sendMail: StepTool = {
  ref: { kind: 'action', id: 'send-mail' }, name: 'send-mail', title: 'Send a mail', description: 'Sends a mail to the customer.',
  input: { type: 'object', required: ['to', 'body'], additionalProperties: false, properties: { to: { type: 'string', format: 'email' }, body: { type: 'string', minLength: 3 } } },
}
const gateway = () => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: { number: 'R-1' }, receipt: 'seen-1' }) as never, 'book-refund': () => ({ kind: 'done', output: { booking: 'B-7' }, receipt: 'attempt-1' }) as never, 'send-mail': () => ({ kind: 'done', output: { mail: 'M-1' }, receipt: 'attempt-2' }) as never })
const checked = (record: KeptRecord) => [...record.events.values()].filter((event): event is Extract<RunEvent, { type: 'sentences.checked'; v: 4 }> => event.type === 'sentences.checked')

interface Given { sources?: StepSources; asks?: KnowsAsks; deeds?: KnowsDeeds; text?: string; history?: NonNullable<AgentStepRequest['chat']>['history']; files?: never }
const inChat = ({ sources = ONLY, text = MAIL, history = [] }: Given): AgentStepRequest => ({
  ...stepRequest({ tools: [readInvoice, bookRefund, sendMail], outputSchema: { type: 'string' }, sources }), input: {}, chat: { history, sources: [], text, sentAt: '2027-01-04T09:00:00Z' },
})
async function talk(script: readonly Played[], given: Given = {}) {
  const model = new JudgingModel(script, {}, undefined, given.deeds, given.asks ?? ASKS)
  const parts = services(model, gateway())
  const result = await runAgentStep(inChat(given), parts)
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { answer: result.output as unknown as ChatAnswer, model, events: checked(parts.record), asked: model.askedForAsks.map(({ messages }) => messages[0]!.text) }
}

describe('in a conversation', () => {
  test('the third thing is left out: the answer says so, and the record counts it', async () => {
    const { answer, events } = await talk([says(TWO)])
    expect(answer.text).toBe(TWO)
    expect(answer.held).toMatchObject({
      claims: 0, held: 0, percent: 100, became: 'said', asks: { asked: 3, answered: 2 }, without: null, sentences: [{ is: 'nothing' }, { is: 'nothing' }],
      asked: [{ says: 'where the parcel is', is: 'answered', by: [0] }, { quote: 'And please send the invoice to my new address.', says: 'send the invoice to the new address', is: 'left_out', by: [] }, { is: 'answered', by: [1] }],
    })
    expect(answer.held).not.toHaveProperty('deeds')
    expect(events).toMatchObject([{ v: 4, asks: { asked: 3, answered: 2 }, became: 'said', output: { asked: [{ is: 'answered' }, { is: 'left_out' }, { is: 'answered' }] } }])
    expect(events[0]).not.toHaveProperty('deeds')
  })

  test('to say that it is not possible, or that somebody comes back to it, is an answer', async () => {
    expect((await talk([says(ALL)])).answer.held).toMatchObject({ became: 'enough', asks: { asked: 3, answered: 3 } })
    const later = await talk([says(`${TWO} We write to you about the invoice.`)], { asks: { ...ASKS, 'And please send': [['send the invoice', 'invoice', 'later']] } })
    expect(later.answer.held).toMatchObject({ became: 'enough', asks: { asked: 3, answered: 3 }, asked: [{}, { is: 'put_off', by: [2] }, {}] })
  })

  test('a message that asks for nothing holds nothing', async () => {
    expect((await talk([says('You are welcome.')], { text: 'Thank you, that was all.' })).answer.held).toMatchObject({ became: 'enough', asks: { asked: 0, answered: 0 }, asked: [] })
  })

  test('only what was written since the last answer is asked now, with what the agent has said before beside it', async () => {
    const { asked } = await talk([says('It is cancelled.')], {
      text: 'And hurry, please.', asks: {},
      history: [{ by: 'person', text: 'Is the lamp heavy?', sentAt: '2027-01-04T08:00:00Z' }, { by: 'agent', text: 'No. Shall I cancel it? [1]' }, { by: 'person', text: 'Yes, cancel it.', sentAt: '2027-01-04T08:30:00Z' }],
    })
    expect(asked[0]).toContain('[1] Yes, cancel it.\n\n[2] And hurry, please.')
    expect(asked[0]).toContain('source="what the program has said before">\nNo. Shall I cancel it?')
    expect(asked[0]).not.toContain('heavy')
  })

  test('beside the other two: a sentence without a source and a thing that is left out are both told', async () => {
    const { answer, events } = await talk([says(`${TWO} I have refunded you.`)], { sources: { ...ONLY, deeds: 'only', asks: 'too' }, deeds: { 'I have refunded': ['did', null] } })
    expect(answer.held).toMatchObject({ became: 'said', deeds: { said: 1, held: 0 }, asks: { asked: 3, answered: 2 } })
    expect(events[0]).toMatchObject({ v: 4, deeds: { said: 1, held: 0 } })
  })

  test('the model that looks is away: nobody says that all of it is answered', async () => {
    const model = new JudgingModel([says(TWO)], {})
    const call = model.call.bind(model)
    model.call = (asked, ...more) => (asked.role === 'small' ? Promise.resolve(fails('server_error') as never) : call(asked, ...more))
    const parts = services(model, gateway())
    const result = await runAgentStep(inChat({}), parts)
    expect((result as Extract<typeof result, { kind: 'done' }>).output).toMatchObject({ held: { became: 'said', asks: null, asked: [] } })
    expect(checked(parts.record)[0]!.without).not.toBeNull()
  })
})

describe('the agent hears it and answers once more', () => {
  const AGAIN: StepSources = { ...ONLY, below: 'try_again' }
  test('with what is missing, in the words of whoever asked', async () => {
    const { answer, model, events } = await talk([says(TWO), says(ALL)], { sources: AGAIN })
    expect(answer.text).toBe(ALL)
    expect(events.map(({ became }) => became)).toEqual(['again', 'enough'])
    expect(model.requests[1]!.messages.at(-1)!.text).toBe(`This was asked, and your answer says nothing about it:
- "And please send the invoice to my new address." (send the invoice to the new address)

Read what you still need for it, or do it with your tools when the rules that you have allow it in this case. When it is not possible, not allowed or not known, say just that, and who can help.

Then write the whole answer again. Leave the other sentences as they are.`)
  })
})

// --- In a workflow, where a person decides ------------------------------------------------------------------------------------------------

const WITH_TEXT = { type: 'object', properties: { letter: { type: 'string' } }, required: ['letter'], additionalProperties: false } as const
const letter = (text: string) => says(JSON.stringify({ letter: text }))
/** The process ends with each question to a person, and the next one goes on with the answer. */
async function untilOver(of: AgentStepRequest, model: JudgingModel, answers: readonly JsonObject[], gate = gateway()) {
  const [kept, record, questions] = [nothingKept(), new KeptRecord(), new PlayedQuestions()]
  const life = () => runAgentStep(of, services(model, gate, { ctx: new TestContext(kept), record, questions }))
  for (const answer of answers) {
    await expect(life()).rejects.toThrow()
    kept.signals.set(questionSignal(`question-${questions.asked.at(-1)!.requestKey}`), [{ state: 'answered', answer, answeredBy: 'cara' }])
  }
  return { result: await life(), asked: questions.asked, events: checked(record), record, gate }
}
async function decided(script: readonly Played[], answer: JsonObject, { sources = { ...ONLY, below: 'person' as const } as StepSources, asks = ASKS, deeds = {} as KnowsDeeds, input = { letter: MAIL, number: '4711', kind: 'complaint' } as JsonObject } = {}) {
  const model = new JudgingModel(script, {}, undefined, deeds, asks)
  const over = await untilOver({ ...stepRequest({ outputSchema: WITH_TEXT as never, sources }), input }, model, [answer])
  return { ...over, asked: over.asked[0]!, model }
}
const choicesOf = ({ details }: { details?: unknown }) => Object.keys((details as { answer: { options: object } }).answer.options)

describe('a person decides', () => {
  test('they read what is missing, and can let the agent write it again', async () => {
    const { result, asked, events } = await decided([letter(TWO), letter(ALL)], { answer: 'again' })
    expect(asked.title).toBe('May the answer of "refund-agent" go on? Asked for, and not in it: 1')
    expect(asked.text).toStartWith('Everything that somebody has asked for has to be in the answer before it goes on. Something is missing, so a person decides.\n\nThe answer says nothing about this:\n1. And please send the invoice to my new address.\n   This is asked: send the invoice to the new address\n\nThe whole answer:\nletter:\nYour parcel')
    expect(choicesOf(asked)).toEqual(['go', 'again', 'stop'])
    expect(result).toMatchObject({ kind: 'done', output: { letter: ALL } })
    expect(events.map(({ became, person }) => [became, person])).toEqual([['asks', null], ['again', 'cara'], ['enough', null]])
  })

  test('they let it go, or stop it', async () => {
    const gone = await decided([letter(TWO)], { answer: 'go' })
    expect(gone.result).toMatchObject({ kind: 'done', output: { letter: TWO } })
    expect(gone.events.map(({ became }) => became)).toEqual(['asks', 'let_go'])
    expect((await decided([letter(TWO)], { answer: 'stop' })).result).toMatchObject({ kind: 'failed', code: 'not_sourced', message: 'A person has said that the answer does not go on: the answer says nothing about 1 of 3 things that were asked.' })
  })

  test('with a sentence that is not true beside it, the question has both, and a sentence that is taken out can be what answered something', async () => {
    const text = `${TWO} I have sent the invoice.`
    const { asked, result, events } = await decided([letter(text)], { answer: 'without', take_out: ['1'] }, { sources: { ...ONLY, below: 'person', deeds: 'only', asks: 'too' }, deeds: { 'I have sent': ['did', null] }, asks: { ...ASKS, 'Can I still': [['whether the colour can be changed', 'paint']] } })
    expect(asked.title).toContain('Sentences about work that nothing shows: 1')
    expect(asked.text).toContain('\n\nAsked for, and not in it:\n1. Can I still change the colour?\n   This is asked: whether the colour can be changed\n\nThe whole answer:')
    expect(choicesOf(asked)).toEqual(['go', 'without', 'again', 'stop'])
    expect(result).toMatchObject({ kind: 'done', output: { letter: TWO } })
    // the invoice was answered by the sentence that is gone
    expect(events.at(-1)).toMatchObject({ became: 'taken_out', asks: { asked: 3, answered: 1 }, output: { asked: [{ is: 'answered', by: [0] }, { is: 'left_out', by: [] }, { is: 'left_out' }] } })
  })

  test('nobody could look: the question says so', async () => {
    const model = new JudgingModel([letter(TWO)], {})
    const call = model.call.bind(model)
    model.call = (asked, ...more) => (asked.role === 'small' ? Promise.resolve(fails('server_error') as never) : call(asked, ...more))
    const { asked: [asked], result } = await untilOver({ ...stepRequest({ outputSchema: WITH_TEXT as never, sources: { ...ONLY, below: 'try_again' } }), input: { letter: MAIL } }, model, [{ answer: 'go' }])
    expect(asked!.title).toEndWith('Asked for, and not in it: ?')
    expect(asked!.text).toContain('The model that looks for that could not be asked, so a person decides.\n\nThe answer says nothing about this:\nNobody could look.')
    expect(choicesOf(asked!)).toEqual(['go', 'stop'])
    expect(result).toMatchObject({ kind: 'done' })
  })

  test('what somebody wrote in a conversation does not stand in the question to somebody else', async () => {
    const { asked: [asked] } = await untilOver(inChat({ sources: { ...ONLY, below: 'person' } }), new JudgingModel([says(TWO)], {}, undefined, {}, ASKS), [{ answer: 'go' }])
    expect(asked!.text).toContain('\n1. send the invoice to the new address\n')
    expect(asked!.text).not.toContain('And please send')
  })

  test('the letter is each text of the input with more than a word, and no name of a kind', async () => {
    const { model } = await decided([letter(TWO)], { answer: 'go' })
    const [{ text }] = model.askedForAsks[0]!.messages as unknown as [{ text: string }]
    expect(text).toContain('(letter)\n[1] Where is my parcel?')
    expect(text).not.toContain('complaint')
  })
})

describe('a mail that an agent sends', () => {
  const sends = (body: string, to = 'ada@example.test') => says('', calls(['send-mail', { to, body }]))
  async function work(script: readonly Played[], answers: readonly JsonObject[] = [], below: StepSources['below'] = 'say_so') {
    const model = new JudgingModel([...script, letter('Done.')], {}, undefined, {}, ASKS)
    const over = await untilOver({ ...stepRequest({ tools: [sendMail], outputSchema: WITH_TEXT as never, sources: { ...ONLY, below } }), input: { letter: MAIL } }, model, answers)
    return { ...over, model, mails: over.gate.requests.map(({ input }) => input.body), ofMail: over.events.filter(({ action }) => action).map(({ became }) => became), refused: [...over.record.events.values()].filter((event) => event.type === 'action.refused') }
  }

  test('is not sent before everything is in it: the agent hears what is missing', async () => {
    const { model, mails, ofMail, refused } = await work([sends(TWO), sends(ALL)])
    expect(mails).toEqual([ALL])
    expect(ofMail).toEqual(['again', 'enough'])
    expect(refused).toMatchObject([{ problem: { code: 'not_complete' } }])
    expect(model.requests[1]!.messages.at(-1)!.text).toBe(`Refused (not_complete). Nothing happened. The text of this action is for whoever asked, and says nothing about this, which they have asked for:
- "And please send the invoice to my new address." (send the invoice to the new address)
Read what you still need for it, or do it with your tools when the rules that you have allow it in this case. When it is not possible, not allowed or not known, say just that, and who can help. Then call this tool again.`)
  })

  test('the model hears which action it is, and to whom', async () => {
    const { model } = await work([sends(ALL)])
    expect(model.askedForAsks[0]!.messages[0]!.text).toContain('This answer is the text of an action of the program. The action, and what it is done with:\n')
    expect(model.askedForAsks[0]!.messages[0]!.text).toContain('Send a mail: to: ada@example.test')
  })

  test('the second one that leaves it out goes to a person, who can only let it go or stop it', async () => {
    // what the agent says at the end is not for whoever asked. This made-up model does not know that, so a person is asked once more
    const { asked, mails, ofMail } = await work([sends(TWO), sends(TWO)], [{ answer: 'stop' }, { answer: 'go' }], 'person')
    expect(asked[0]!.title).toContain('do this with its text: Send a mail? Asked for, and not in it: 1')
    expect(choicesOf(asked[0]!)).toEqual(['go', 'stop'])
    expect(mails).toEqual([])
    expect(ofMail).toEqual(['again', 'asks', 'stopped'])
  })
})
