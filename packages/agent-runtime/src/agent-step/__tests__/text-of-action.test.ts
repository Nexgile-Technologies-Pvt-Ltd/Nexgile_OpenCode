/** What an agent writes into an action, such as a mail, has to be true before it goes out (docs/agents/sources-of-answers.md#in-the-text-of-an-action). */
import { describe, expect, test } from 'bun:test'
import type { Deed } from '../../claims/index.ts'
import { type Json, type JsonObject, questionSignal, type RunEvent } from '../../contracts/index.ts'
import { type AgentStepRequest, runAgentStep } from '../index.ts'
import type { StepSources } from '../sentences-step.ts'
import type { StepTool } from '../types.ts'
import { JudgingModel, type Knows, type KnowsDeeds } from './judging.ts'
import { bookRefund, calls, fails, KeptRecord, nothingKept, type Played, PlayedGateway, PlayedQuestions, readInvoice, says, services, stepRequest, TestContext } from './support.ts'

const sendMail: StepTool = {
  ref: { kind: 'action', id: 'send-mail' }, name: 'send-mail', title: 'Send a mail', description: 'Sends a mail to the customer.',
  input: {
    type: 'object', required: ['to', 'body'], additionalProperties: false,
    properties: { to: { type: 'string', format: 'email' }, subject: { type: ['string', 'null'] }, body: { type: 'string', minLength: 3 }, tone: { enum: ['as friendly as it can be', 'short'] }, parts: { type: 'array', items: { type: 'string' } } },
  },
}
/** As it comes from a server that says more than one thing about a field. */
const addNote: StepTool = { ref: { kind: 'action', id: 'add-note' }, name: 'add-note', description: 'Writes a note.', input: { type: 'object', properties: { note: { anyOf: [{ type: 'string' }, { type: 'null' }] } } } }

const gateway = (book: () => unknown = () => ({ kind: 'done', output: { booking: 'B-7' }, receipt: 'attempt-1' })) =>
  new PlayedGateway({
    'get-invoice': () => ({ kind: 'done', output: { number: 'R-1', note: 'Sent with the post on 3 January.' }, receipt: 'seen-1' }) as never, 'book-refund': book as never,
    'send-mail': () => ({ kind: 'done', output: { mail: 'M-1' }, receipt: 'attempt-2' }) as never, 'add-note': () => ({ kind: 'done', output: {}, receipt: 'attempt-3' }) as never,
  })
const TO = 'ada@example.test'
const REFUNDED = 'I have refunded you EUR 129.00.'
const mail = (body: string, more: JsonObject = {}): ReturnType<typeof calls>[number] => calls(['send-mail', { to: TO, body, ...more }])[0]!
const books = says('', calls(['book-refund', { number: 'R-1', amount: '129.00' }]))
const sends = (body: string, more?: JsonObject) => says('', [mail(body, more)])
const DEEDS: KnowsDeeds = { 'I have refunded': ['did', 'book-refund'], 'A colleague will': ['will', null] }
const ONLY: StepSources = { least: '1', below: 'try_again', model: 'small', deeds: 'only' }

interface Given { below?: StepSources['below']; sources?: StepSources; knows?: Knows; deeds?: KnowsDeeds; done?: Deed[]; gate?: PlayedGateway; model?: JudgingModel }
const request = ({ below = 'try_again', sources = { ...ONLY, below }, done }: Given): AgentStepRequest => ({ ...stepRequest({ tools: [readInvoice, bookRefund, sendMail, addNote], instructions: 'Read the invoice of Ms Weber and decide.', sources }), ...(done && { done }) })
const DONE = says('{"decision":"refund"}')

async function work(script: readonly Played[], given: Given = {}) {
  const gate = given.gate ?? gateway()
  const model = given.model ?? new JudgingModel([...script, DONE], given.knows, undefined, given.deeds ?? DEEDS)
  const parts = services(model, gate)
  const result = await runAgentStep(request(given), parts)
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { model, gate, mails: mailsOf(gate), events: [...parts.record.events.values()], became: checked(parts.record) }
}
const mailsOf = (gate: PlayedGateway): Json[] => gate.requests.filter(({ tool }) => tool.id === 'send-mail').map(({ input }) => input.body!)
const checked = (record: KeptRecord) => [...record.events.values()].filter((event): event is Extract<RunEvent, { type: 'sentences.checked' }> => event.type === 'sentences.checked').filter(({ v }) => v === 3).map(({ became }) => became)
const lastHeard = (model: JudgingModel, at: number) => model.requests[at]!.messages.at(-1) as { text: string; isError: boolean }

describe('before a mail goes out', () => {
  test('nothing was booked: nothing is sent, the agent hears why, books, and sends it then', async () => {
    const { model, mails, events, became } = await work([sends(REFUNDED), books, sends(REFUNDED)])
    expect(mails).toEqual([REFUNDED])
    expect(became).toEqual(['again', 'enough'])
    expect(lastHeard(model, 1)).toMatchObject({ isError: true })
    expect(lastHeard(model, 1).text).toBe(`Refused (not_true). Nothing happened. The text of this action says that something was done, or that somebody is going to do it, and nothing that was done shows it:
- "I have refunded you EUR 129.00." Nothing that was done has "EUR 129.00". What there is about it: nothing of it was done
When one of your tools does it, and the rules that you have allow it in this case, do that first, and write the text when it is done. Otherwise write what is really so: what was not done, and who can do it. Promise nothing in the name of others. Then call this tool again.`)
    // the record has the call that never got to the gateway, and the text in it
    expect(events).toContainEqual(expect.objectContaining({ type: 'action.asked', requestKey: 'check/tool-1', tool: { kind: 'action', id: 'send-mail' }, input: { to: TO, body: REFUNDED } }))
    expect(events).toContainEqual(expect.objectContaining({ type: 'action.refused', requestKey: 'check/tool-1', problem: expect.objectContaining({ code: 'not_true' }) }))
    expect(events).toContainEqual(expect.objectContaining({ type: 'sentences.checked', v: 3, step: 'check', answer: 1, became: 'again', deeds: { said: 1, held: 0 }, action: { id: 'send-mail', requestKey: 'check/tool-1' } }))
  })

  test('the refund in the same answer comes first, and the mail is held against what became of it', async () => {
    const both = says('', calls(['book-refund', { number: 'R-1', amount: '129.00' }], ['send-mail', { to: TO, body: REFUNDED }]))
    expect(await work([both])).toMatchObject({ mails: [REFUNDED], became: ['enough'] })
    const failed = await work([both, sends('I could not refund it yet.')], { gate: gateway(() => ({ kind: 'failed', code: 'closed', message: 'The books are closed.', attemptId: 'attempt-1' })) })
    expect(failed).toMatchObject({ mails: ['I could not refund it yet.'], became: ['again'] })
    expect(lastHeard(failed.model, 1).text).toContain('book-refund: it was NOT done')
  })

  test('another amount than the one that was booked does not go out', async () => {
    const { mails, became } = await work([books, sends('I have refunded you EUR 192.00.'), sends(REFUNDED)])
    expect([mails, became]).toEqual([[REFUNDED], ['again', 'enough']])
  })

  test('the action itself carries what it does, without its own words, and is no proof of anything else', async () => {
    const { model, mails } = await work([sends('I am sending you this mail as you asked.', { subject: 'Your refund was booked' })], { deeds: { 'I am sending': ['did', 'Send a mail'], 'Your refund was': ['did', null] } })
    expect(mails).toEqual([])
    const asked = model.askedForDeeds[0]!.messages[0]!.text
    expect(asked).toContain(`[1] Send a mail, in this answer with to: ${TO}: this text belongs to it, and it is done together with the text, not before.`)
    expect(asked).toContain('This answer is the text of an action')
    expect(lastHeard(model, 1).text).toContain('"Your refund was booked"')
    expect(lastHeard(model, 1).text).not.toContain('I am sending you')
  })

  test('what a system has said, and what comes after the step, is true as in an answer', async () => {
    const sent = 'We have sent it with the post.'
    expect(await work([says('', calls(['get-invoice', { number: 'R-1' }])), sends(sent)], { deeds: { 'We have sent it': ['did', null] }, knows: { 'We have sent it': 'Sent with the post' } })).toMatchObject({ mails: [sent], became: ['enough'] })
    const comes: Deed = { title: 'book-refund', tool: 'action:book-refund', receipt: null, when: 'after', state: 'comes', with: 'amount: 129.00', said: null }
    expect(await work([sends(REFUNDED)], { done: [comes] })).toMatchObject({ mails: [REFUNDED], became: ['enough'] })
  })

  test('each text of the input is looked at, also in a list and where a server says it in its own way; a choice and an address are not', async () => {
    for (const [name, input] of [['send-mail', { to: TO, body: 'Hello.', subject: REFUNDED }], ['send-mail', { to: TO, body: 'Hello.', parts: ['One more thing.', REFUNDED] }], ['add-note', { note: REFUNDED }]] as Array<[string, JsonObject]>)
      expect((await work([says('', calls([name, input]))])).became).toEqual(['again'])
    const { model, mails } = await work([sends('Lamp broken', { tone: 'as friendly as it can be' })])
    expect([model.askedForDeeds, mails]).toEqual([[], ['Lamp broken']])
  })

  test('a text that says nothing of the kind goes out, and the record has no word about it', async () => {
    expect(await work([sends('We refund within 14 days. Your lamp was broken.')])).toMatchObject({ mails: ['We refund within 14 days. Your lamp was broken.'], became: [] })
  })

  test('a language that writes without spaces is looked at too', async () => {
    const text = '129.00ユーロを返金しました。'
    expect((await work([sends(text)], { deeds: { '129.00ユーロ': ['did', null] } })).became).toEqual(['again'])
  })

  test('an agent whose answers nobody holds against its work does as before', async () => {
    const { sources: _, ...agent } = request({}).agent
    const [gate, model] = [gateway(), new JudgingModel([sends(REFUNDED), DONE], {}, undefined, DEEDS)]
    await runAgentStep({ ...request({}), agent }, services(model, gate))
    expect([mailsOf(gate), model.askedForDeeds]).toEqual([[REFUNDED], []])
  })

  test('with sources for every sentence beside it, a mail needs no source for its other sentences', async () => {
    const { mails, model } = await work([sends('The moon is made of cheese.')], { sources: { least: '1', below: 'say_so', model: 'small', deeds: 'too' }, knows: {} })
    expect(mails).toEqual(['The moon is made of cheese.'])
    expect(model.judged.every(({ messages }) => !messages[0]!.text.includes('The moon'))).toBe(true)
  })
})

describe('the second time', () => {
  test('with "say_so" it goes out, and the record says what nothing shows', async () => {
    expect(await work([sends(REFUNDED), sends(REFUNDED)], { below: 'say_so' })).toMatchObject({ mails: [REFUNDED], became: ['again', 'said'] })
  })

  test('each tool has its own first time', async () => {
    const note = says('', calls(['add-note', { note: REFUNDED }]))
    expect((await work([sends(REFUNDED), note, sends(REFUNDED)], { below: 'say_so' })).became).toEqual(['again', 'again', 'said'])
  })

  const BODY = `Dear Ms Weber,\n\n${REFUNDED} A colleague will call you tomorrow.\n\nYour lamp was broken.`
  /** `answer`: what the person says. Null: nobody in time. */
  async function decided(answer: JsonObject | null, { script = [sends(BODY), sends(BODY)], below = 'try_again' as StepSources['below'], deeds = DEEDS } = {}) {
    const [kept, record, questions, gate] = [nothingKept(), new KeptRecord(), new PlayedQuestions(), gateway()]
    const model = new JudgingModel([...script, DONE], {}, undefined, deeds)
    const life = () => services(model, gate, { ctx: new TestContext(kept), record, questions })
    await expect(runAgentStep(request({ below }), life())).rejects.toThrow()
    expect(mailsOf(gate)).toEqual([])
    const [asked] = questions.asked
    kept.signals.set(questionSignal(`question-${asked!.requestKey}`), [answer ? { state: 'answered', answer, answeredBy: 'person-1' } : { state: 'expired', answer: null, answeredBy: null }])
    const result = await runAgentStep(request({ below }), life())
    expect(result.kind).toBe('done')
    return { asked: asked!, questions, mails: mailsOf(gate), became: checked(record), heard: model.requests.at(-1)!.messages.at(-1) as { text: string; isError: boolean } }
  }

  test('a person reads what nothing shows, and takes it out', async () => {
    const { asked, mails, became, heard, questions } = await decided({ answer: 'without' })
    expect(asked).toMatchObject({ requestKey: 'check/tool-2/sentences-1', title: 'May the agent "refund-agent" do this with its text: Send a mail? Sentences about work that nothing shows: 2' })
    expect(asked.text).toContain('so a person decides before the text goes out.')
    expect(asked.text).toContain('1. I have refunded you EUR 129.00.\n   Nothing that was done has "EUR 129.00".')
    expect(asked.details).toMatchObject({ answer: { options: { go: 'It is done, with the text as it is', without: 'It is done without these sentences', stop: 'It is not done' } } })
    expect(mails).toEqual(['Dear Ms Weber,\n\nYour lamp was broken.'])
    expect(became).toEqual(['again', 'asks', 'taken_out'])
    expect(heard.isError).toBe(false)
    expect(heard.text).toContain('has taken these sentences out of it, because nothing shows that they are true:\n- "I have refunded you EUR 129.00."')
    expect(heard.text).toContain('So nobody was told this.')
    expect(questions.asked).toHaveLength(1)
  })

  test('only one of them is taken out, or none', async () => {
    expect((await decided({ answer: 'without', take_out: ['2'] })).mails).toEqual([`Dear Ms Weber,\n\n${REFUNDED}\n\nYour lamp was broken.`])
    expect(await decided({ answer: 'go' })).toMatchObject({ mails: [BODY], became: ['again', 'asks', 'let_go'], heard: { isError: false } })
  })

  test('the person says no, or nobody decides: nothing is sent, and the step goes on', async () => {
    const no = await decided({ answer: 'stop' })
    expect(no).toMatchObject({ mails: [], became: ['again', 'asks', 'stopped'], heard: { isError: true } })
    expect(no.heard.text).toContain('A person has read it and has said no. Do not send it again')
    expect((await decided(null)).heard.text).toContain('nobody has decided in time')
  })

  test('a mail of nothing else cannot go without these sentences', async () => {
    const { asked } = await decided({ answer: 'stop' }, { script: [sends(REFUNDED), sends(REFUNDED)] })
    expect(Object.keys((asked.details as unknown as { answer: { options: object } }).answer.options)).toEqual(['go', 'stop'])
  })

  test('"person" hears it first too, because nothing has gone out yet', async () => {
    expect((await decided({ answer: 'go' }, { below: 'person' })).became).toEqual(['again', 'asks', 'let_go'])
  })
})

describe('the model that looks is away', () => {
  const away = (script: readonly Played[]) => {
    const model = new JudgingModel([...script, DONE], {})
    const call = model.call.bind(model)
    model.call = (asked, ...more) => (asked.role === 'small' ? Promise.resolve(fails('server_error') as never) : call(asked, ...more))
    return model
  }
  test('with "say_so" it goes out, and the record says that nobody could look', async () => {
    expect(await work([], { below: 'say_so', model: away([sends(REFUNDED)]) })).toMatchObject({ mails: [REFUNDED], became: ['said'] })
  })

  test('otherwise a person decides at once: the agent could write nothing better', async () => {
    const questions = new PlayedQuestions()
    await expect(runAgentStep(request({}), services(away([sends(REFUNDED)]), gateway(), { ctx: new TestContext(nothingKept()), questions }))).rejects.toThrow()
    expect(questions.asked[0]!.text).toContain('could not be asked')
  })
})
