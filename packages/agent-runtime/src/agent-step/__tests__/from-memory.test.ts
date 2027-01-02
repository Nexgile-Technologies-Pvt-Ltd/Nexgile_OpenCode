/** Telephone numbers, accounts, addresses and links that an agent writes and has read nowhere, and "Mr" where it has only guessed (#2215): in an answer to a person, and in one that goes to other steps. */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { ModelRequest } from '../../contracts/index.ts'
import type { StepHelper } from '../helper-step.ts'
import { type AgentStepRequest, type ChatAnswer, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const gateway = () => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: { number: 'R-1', hotline: '+49 800 1234567', page: 'https://lamps.test/orders/{number}' }, receipt: 'seen-1' }) as never })
const MADE_UP = 'Your lamp is on its way. Call us at 0800 765 4321 when it is late.'
const RIGHT = 'Your lamp is on its way.'
const lastOf = (model: PlayedModel) => (model.requests.at(-1) as ModelRequest).messages.at(-1)!.text

async function talk(script: readonly Played[], { text = 'Where is my lamp?', agent = {}, reader }: { text?: string; agent?: Partial<AgentStepRequest['agent']>; reader?: AnswerReader } = {}) {
  const model = new PlayedModel(script)
  const result = await runAgentStep({
    ...stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' }, ...agent }), chat: { history: [], sources: [], text, sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']>, input: {}, ...(reader && { reader }),
  }, services(model, gateway()))
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { said: (result.output as unknown as ChatAnswer).text, times: model.requests.length, model }
}

describe('an answer in a conversation', () => {
  test('the agent hears of a number that it has read nowhere, and writes its answer without it', async () => {
    const { said, times, model } = await talk([says(MADE_UP), says(RIGHT)])
    expect([said, times]).toEqual([RIGHT, 2])
    expect(lastOf(model)).toStartWith('Nothing that you have read says “0800 765 4321”. Take each telephone number')
  })

  test('once: what it says again all the same, the person reads', async () => {
    expect(await talk([says(MADE_UP), says(MADE_UP)])).toMatchObject({ said: MADE_UP, times: 2 })
  })

  test.each([
    ['what the person has written', 'My number is 0171 2345678.', 'We call you at +49 171 2345678.'],
    ['a site that everybody can know', 'Where is the law?', 'It is at https://laws.test/civil/433.'],
    ['an address that is only an example', 'How do I write one?', 'Call it with someone@example.com and https://www.example.org/a.'],
    ['code', 'How do I ask it?', 'Like this: `curl https://lamps.test/api`. Write to us here.'],
  ])('%s is right', async (_what, text, answer) => expect(await talk([says(answer)], { text })).toMatchObject({ said: answer, times: 1 }))

  test('what a tool has said is right, and a page of its site that nobody has named is not', async () => {
    const looks = says('', calls(['get-invoice', { number: 'R-1' }]))
    const good = 'Call 0800 1234567, or see https://lamps.test/orders/R-1.'
    expect(await talk([looks, says(good)])).toMatchObject({ said: good, times: 2 })
    const bad = 'The form is at https://lamps.test/returns/form.'
    const { said, model } = await talk([looks, says(bad), says(RIGHT)])
    expect([said, lastOf(model).includes('“https://lamps.test/returns/form”')]).toEqual([RIGHT, true])
  })

  test('while it is written, nobody reads it from there on, and not half of it', async () => {
    const shown: string[] = []
    const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
    const { said } = await talk([says(MADE_UP), says(RIGHT)], { reader })
    expect(said).toBe(RIGHT)
    expect(shown.filter((text) => /\d/u.test(text))).toEqual([])
  })

  const MR = 'Hello Mr Kim, your lamp is on its way.'
  const WHOLE = 'Hello Kim Weber, your lamp is on its way.'
  const asks = { text: 'Where is my lamp?\nKim Weber' }
  test('it hears once that nothing says whether Kim is a man', async () => {
    const { said, times, model } = await talk([says(MR), says(WHOLE)], asks)
    expect([said, times]).toEqual([WHOLE, 2])
    expect(lastOf(model)).toStartWith('Your answer says “Mr Kim”, and nothing that you have read says whether that is a man or a woman. A first name does not say it.')
    expect(await talk([says(MR), says(MR)], asks)).toMatchObject({ said: MR, times: 2 })
    expect(await talk([says(MR)], { text: 'Where is my lamp?\nKim Weber (Mr)' })).toMatchObject({ said: MR, times: 1 })
    expect(lastOf((await talk([says(MR), says(WHOLE)], { text: 'Where is my lamp?\nMrs Kim Weber' })).model)).toStartWith('Your answer says “Mr Kim”, and you have read “Mrs Kim Weber”.')
  })

  test('a number and a guess are told at once', async () => {
    const { times, model } = await talk([says(`Hello Mr Kim. ${MADE_UP}`), says(RIGHT)], asks)
    expect([times, /0800 765 4321.*Mr Kim.*Write the whole answer again/su.test(lastOf(model))]).toEqual([2, true])
  })

  test.each([[MR, WHOLE, asks.text], [MR, MR, 'Where is my lamp?\nMr Kim Weber']])('nobody reads “Mr Ki” while it is written: %s', async (first, second, text) => {
    const shown: string[] = []
    const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: (one: { text: string }) => (shown.push(one.text), Promise.resolve()) } as unknown as AnswerReader
    const { said } = await talk([says(first), says(second)], { reader, text })
    expect(said).toBe(second)
    expect(shown.filter((one) => /Mr?$|Ki$/u.test(one) || (second === WHOLE && one.includes('Mr')))).toEqual([])
  })

  test('where the step has no room for another answer, this one counts', async () => {
    const { limits } = stepRequest().agent
    for (const less of [{ modelCalls: 1 }, { costUsd: '0.00105' }]) {
      const { said, times } = await talk([says(MADE_UP), says(RIGHT)], { agent: { limits: { ...limits, ...less } } })
      expect({ ...less, said, times }).toEqual({ ...less, said: MADE_UP, times: 1 })
    }
    const looks = says('', calls(['get-invoice', { number: 'R-1' }]))
    expect(await talk([says(MADE_UP), looks], { agent: { limits: { ...limits, toolCalls: 0 } } })).toMatchObject({ said: MADE_UP })
  })
})

describe('an answer that other steps use', () => {
  const LETTER = { type: 'object', properties: { letter: { type: 'string' }, phone: { type: 'string' } }, required: ['letter'], additionalProperties: false } as unknown as ObjectData
  const answers = { output: LETTER, outputSchema: LETTER as never }
  const letter = (text: string, more: object = {}) => says(JSON.stringify({ letter: text, ...more }))
  const run = async (request: AgentStepRequest, script: readonly Played[]) => {
    const model = new PlayedModel(script)
    const result = await runAgentStep(request, services(model, gateway()))
    if (result.kind !== 'done') throw new Error(JSON.stringify(result))
    return { output: result.output, nowhere: result.nowhere, salutations: result.salutations, times: model.requests.length, model }
  }

  test('it is told once, and says to the workflow what it has made up all the same', async () => {
    const request = stepRequest({ tools: [readInvoice], ...answers })
    expect(await run(request, [letter(MADE_UP), letter(RIGHT)])).toMatchObject({ output: { letter: RIGHT }, nowhere: [], times: 2 })
    expect(await run(request, [letter(MADE_UP), letter(MADE_UP)])).toMatchObject({ output: { letter: MADE_UP }, nowhere: ['0800 765 4321'], times: 2 })
  })

  test('it says to the workflow how it has addressed somebody all the same', async () => {
    const request = stepRequest({ tools: [], ...answers, role: 'You write to the customer Kim Weber.' })
    const [guess, whole] = [letter('Dear Mr Kim, it is here.'), letter('Dear Kim Weber, it is here.')]
    const { model, ...first } = await run(request, [guess, whole])
    expect([first.times, first.salutations]).toEqual([2, undefined])
    expect(lastOf(model)).toContain('- "letter" says “Mr Kim”, and nothing that you have read says whether that is a man or a woman')
    expect(lastOf(model)).not.toContain('Fill each gap')
    expect(await run(request, [guess, guess])).toMatchObject({ times: 2, salutations: [{ written: 'Mr Kim' }] })
    expect(await run(stepRequest({ tools: [], ...answers, role: 'You write to Mrs Kim Weber.' }), [guess, guess])).toMatchObject({ salutations: [{ written: 'Mr Kim', read: 'Mrs Kim Weber' }] })
  })

  test('a guess is no reason to use up the last answer that an action has', async () => {
    const { limits } = stepRequest().agent
    const sendMail = { ...readInvoice, ref: { kind: 'action' as const, id: 'send-mail' }, name: 'send-mail', description: 'Sends a mail.', input: { type: 'object', properties: { body: { type: 'string' } }, required: ['body'] } as never }
    const sends = (body: string) => says('', calls(['send-mail', { body }]))
    const mails = async (modelCalls: number, body: string) => {
      const gate = new PlayedGateway({ 'send-mail': () => ({ kind: 'done', output: {}, receipt: 'sent-1' }) as never })
      const result = await runAgentStep(stepRequest({ tools: [sendMail], ...answers, role: 'You write to the customer Kim Weber.', limits: { ...limits, modelCalls } }), services(new PlayedModel([sends(body), letter(RIGHT), letter(RIGHT)]), gate))
      return [result.kind, gate.requests.filter(({ tool }) => tool.id === 'send-mail').length]
    }
    expect(await mails(2, 'Dear Mr Kim, it is here.')).toEqual(['done', 1])
    expect(await mails(3, 'Dear Mr Kim, it is here.')).toEqual(['done', 0])
    expect(await mails(2, 'Dear [Customer Name], it is here.')).toEqual(['done', 0])
  })

  test('a number in a field of its own is no letter', async () => {
    expect(await run(stepRequest({ tools: [readInvoice], ...answers }), [letter(RIGHT, { phone: '0800 765 4321' })])).toMatchObject({ nowhere: [], times: 1 })
  })

  test('where the step has no room for another answer, a letter with a gap counts', async () => {
    const { limits } = stepRequest().agent
    expect(await run(stepRequest({ tools: [readInvoice], ...answers, limits: { ...limits, modelCalls: 1 } }), [letter('Dear [Customer Name], it is here.')])).toMatchObject({ output: { letter: 'Dear [Customer Name], it is here.' }, times: 1 })
  })

  test('what a helper has made up stands nowhere for the agent that asked it either', async () => {
    const TASK = { type: 'object', properties: { task: { type: 'string' } }, required: ['task'], additionalProperties: false } as unknown as ObjectData
    const helper: StepHelper = {
      agentId: 'reader', name: 'ask-reader', title: 'The reader', description: 'Reads.', input: TASK as never, takes: TASK, writes: false, handsOver: [],
      requestFor: (call) => ({ ...stepRequest({ id: 'reader', role: 'You only read.', tools: [], ...answers }), ...call }),
    }
    const [lead, reader] = [new PlayedModel([says('', calls(['ask-reader', { task: 'The number?' }])), letter(MADE_UP), letter(RIGHT)]), new PlayedModel([letter(MADE_UP), letter(MADE_UP)])]
    const both: Played = (asked) => (asked.instructions.includes('You only read.') ? reader : lead).call(asked) as never
    expect(await run(stepRequest({ tools: [], ...answers, team: { helpers: [helper], atOnce: 1 } }), [both])).toMatchObject({ output: { letter: RIGHT }, nowhere: [] })
    expect(JSON.stringify(lead.requests.at(-1)!.messages)).toContain('nothing that you have read says so')
  })
})
