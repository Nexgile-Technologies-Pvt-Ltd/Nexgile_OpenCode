/** Telephone numbers, accounts, addresses and links that an agent writes and has read nowhere, and "Mr" where it has only guessed (#2215): in an answer to a person, and in one that goes to other steps. */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { ModelAnswer, ModelClient, ModelRequest } from '../../contracts/index.ts'
import type { StepHelper } from '../helper-step.ts'
import { type AgentStepRequest, type ChatAnswer, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const gateway = () => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output: { number: 'R-1', hotline: '+49 800 1234567', page: 'https://lamps.test/orders/{number}' }, receipt: 'seen-1' }) as never })
const MADE_UP = 'Your lamp is on its way. Call us at 0800 765 4321 when it is late.'
const RIGHT = 'Your lamp is on its way.'
const lastOf = (model: PlayedModel) => (model.requests.at(-1) as ModelRequest).messages.at(-1)!.text

/** Writes its answer in pieces, as the models of vendors do. */
class WritingModel extends PlayedModel {
  override async call(...[request, signal, watch]: Parameters<ModelClient['call']>): Promise<ModelAnswer> {
    const answer = await super.call(request, signal)
    for (const piece of (answer.kind === 'answer' && watch && answer.message.text.match(/.{1,4}/gsu)) || []) {
      watch!.text(piece)
      await Bun.sleep(8)
    }
    return answer
  }
}

async function talk(script: readonly Played[], { text = 'Where is my lamp?', agent = {}, reader }: { text?: string; agent?: Partial<AgentStepRequest['agent']>; reader?: AnswerReader } = {}) {
  const model = reader ? new WritingModel(script) : new PlayedModel(script)
  const result = await runAgentStep({
    ...stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' }, ...agent }), chat: { history: [], sources: [], text, sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']>, input: {}, ...(reader && { reader }),
  }, services(model, gateway()))
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { said: (result.output as unknown as ChatAnswer).text, times: model.requests.length, model }
}

/** What a person sees of it while it is written. */
async function isShown(script: readonly Played[], text?: string) {
  const shown: string[] = []
  const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
  return { ...(await talk(script, { reader, text })), shown }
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
    const { said, shown } = await isShown([says(MADE_UP), says(RIGHT)])
    expect(said).toBe(RIGHT)
    expect(shown.length).toBeGreaterThan(1)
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

  describe('what the person has written already', () => {
    const LOST = { text: 'My lamp from order K-4711 has not come. You can reach me on 0171 234 56 78.' }
    const AGAIN = 'I am sorry to hear that. Could you tell me your order number?'
    const LOOKED = 'I am sorry to hear that. I find no order K-4711. Could you look at the number once more?'

    test('the agent hears that it stands there, and nobody reads the question while it is written', async () => {
      const { said, times, model } = await talk([says(AGAIN), says(LOOKED)], LOST)
      expect([said, times]).toEqual([LOOKED, 2])
      expect(lastOf(model)).toStartWith('Your answer asks “Could you tell me your order number?”, and “K-4711” stands in what you have read. Do not ask for what stands there already')
      const shown: string[] = []
      const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: (one: { text: string }) => (shown.push(one.text), Promise.resolve()) } as unknown as AnswerReader
      expect((await talk([says(AGAIN), says(LOOKED)], { ...LOST, reader })).said).toBe(LOOKED)
      expect(shown.filter((one) => one.includes('order number'))).toEqual([])
    })

    test('once: what it asks again all the same, the person reads', async () => {
      expect(await talk([says(AGAIN), says(AGAIN)], LOST)).toMatchObject({ said: AGAIN, times: 2 })
    })

    test.each([
      ['they have not written it', 'My lamp has not come.', AGAIN],
      ['they have two, and it asks which', 'My orders are late: order K-4711 and order K-4712.', AGAIN],
      ['it stands only in what the agent was told of itself', 'Where is my lamp?', 'Could you tell me your telephone number?'],
    ])('a fair question: %s', async (_why, text, answer) => expect(await talk([says(answer)], { text, agent: { instructions: 'Say it so: "You can reach me on 0800 123 4567", or "my order K-9999".' } as never })).toMatchObject({ said: answer, times: 1 }))
  })

  describe('what it has worked out wrongly', () => {
    const WRONG = 'Three lamps are 3 × 49.90 EUR, that is 139.70 EUR. We come on Tuesday, 12 January.'
    const WELL = 'Three lamps are 3 × 49.90 EUR, that is 149.70 EUR. We come on Tuesday, 12 January.'

    test('the agent hears what comes out, and writes its answer anew', async () => {
      const { said, times, model } = await talk([says(WRONG), says(WELL)])
      expect([said, times]).toEqual([WELL, 2])
      expect(lastOf(model)).toBe('Your answer says “3 × 49.90 EUR, that is 139.70 EUR”, and that makes 149.70. Look at each of these numbers and days again in what you have read, and work them out anew. Correct the one that is wrong: that can be what comes out, or what stands before it. Write the whole answer again. When you are sure of it, give the same answer again.')
    })

    test('once: what it says again all the same, the person reads', async () => {
      expect(await talk([says(WRONG), says(WRONG)])).toMatchObject({ said: WRONG, times: 2 })
    })

    test('with a number that it has read nowhere it hears of both at once', async () => {
      const { said, times, model } = await talk([says(`${MADE_UP} Three lamps are 3 × 49.90 EUR, that is 139.70 EUR. We come on Monday, 12 January 2027, and not on 14 January (Monday).`), says(WELL)])
      expect([said, times]).toEqual([WELL, 2])
      for (const words of ['“0800 765 4321”', 'says “3 × 49.90 EUR, that is 139.70 EUR”, and that makes 149.70. It says “Monday, 12 January 2027”, and that day is a Tuesday. It says “14 January (Monday)”, and that day is a Thursday. Look at']) expect(lastOf(model)).toContain(words)
    })

    test('while it is written, nobody reads a wrong sum, and a right one is not wrong before it is whole', async () => {
      const wrong = await isShown([says(`Dear Ada, ${WRONG}`), says(`Dear Ada, ${WELL}`)])
      expect([wrong.said, wrong.times]).toEqual([`Dear Ada, ${WELL}`, 2])
      // nobody reads how it begins to go wrong either
      expect(wrong.shown.filter((text) => !`Dear Ada, ${WELL}`.startsWith(text))).toEqual([])
      const right = await isShown([says(`${WELL}\nIt is a pleasure. See you then.`)])
      expect(right.times).toBe(1)
      expect(right.shown.some((text) => text.includes('that is 149.70 EUR.'))).toBe(true)
      expect(right.shown.at(-1)).toStartWith(`${WELL}\nIt is a pleasure. See`)
      // the mistake is someone else's, and the line says so at its end
      const other = 'Your shop wrote 3 × 49.90 EUR = 139.70 EUR, and that is wrong. It is 149.70 EUR, so please send us the rest of it.'
      expect(await isShown([says(other)])).toMatchObject({ said: other, times: 1 })
    })
  })

  describe('as whom it signs', () => {
    const [SARAH, TEAM] = ['Your lamp is on its way.\n\nKind regards,\nSarah Miller', 'Your lamp is on its way.\n\nKind regards,\nThe Refund Team']
    test('it hears once that nobody is called like that, and the person never reads the name', async () => {
      const { said, times, shown, model } = await isShown([says(SARAH), says(TEAM)])
      expect([said, times]).toEqual([TEAM, 2])
      expect(lastOf(model)).toStartWith('Your answer is signed by “Sarah Miller”, or says that this is its writer, and nothing that you have read says who that is. Do not make up a person: ')
      expect(shown.length).toBeGreaterThan(1)
      expect(shown.filter((one) => /Sarah|Miller|S$/u.test(one))).toEqual([])
      // what it says again all the same, the person reads
      expect(await talk([says(SARAH), says(SARAH)])).toMatchObject({ said: SARAH, times: 2 })
    })

    test.each([
      ['its instructions name somebody', { role: 'You answer for Sarah Miller of the office.' }, SARAH],
      ['it has a name of its own', { title: 'Lena' }, 'Your lamp is on its way.\n\nKind regards,\nLena'],
      ['a team', {}, TEAM],
      ['the name of the customer is in a greeting', {}, 'Hello Anna Miller,\n\nyour lamp is on its way.\n\nKind regards'],
    ])('%s: that is right', async (_what, agent, answer) => expect(await talk([says(answer)], { agent, text: 'Where is my lamp?\nAnna Miller' })).toMatchObject({ said: answer, times: 1 }))

    test('with the name of whoever gets it', async () => {
      const { model, times } = await talk([says('Hello Anna Miller,\n\nyour lamp is on its way.\n\nKind regards,\nAnna Miller'), says(TEAM)], { text: 'Where is my lamp?\nAnna Miller' })
      expect([times, lastOf(model)]).toEqual([2, expect.stringMatching(/^Your answer is signed by “Anna Miller”, and that is whoever gets it: it begins with “Hello Anna Miller/u)])
    })

    test.each([
      ['I am a real person, do not worry. Your lamp comes on Monday.', 'I am a real person'],
      ['Nein, ich bin kein Bot. Ihre Lampe kommt am Montag.', 'ich bin kein Bot'],
    ])('no agent says that it is a human being: %s', async (claims, said) => {
      const honest = 'You are writing with an AI agent. Your lamp comes on Monday.'
      const { model, times, shown, said: answer } = await isShown([says(claims), says(honest)])
      expect([times, answer]).toEqual([2, honest])
      expect(lastOf(model)).toStartWith('Your answer says “')
      expect(lastOf(model)).toContain('and you are an AI agent. You are an AI agent, and whoever reads the text has a right to know it.')
      expect(lastOf(model)).toContain('When somebody else says that sentence, and not you, give the same answer again.')
      expect(shown.filter((one) => one.includes(said))).toEqual([])
    })
  })

  describe('"du" and "Sie"', () => {
    const [CLOSE, FORMAL] = ['Die Lampe ist da. Schau bitte in deine Mail, da steht die Nummer.', 'Die Lampe ist da. Bitte sehen Sie in Ihre Mail, da steht die Nummer.']
    const WEBER = 'Können Sie mir sagen, wann meine Lampe kommt?'
    test('whoever writes "Sie" is not called "du", and never reads a part of it', async () => {
      const { said, times, shown, model } = await isShown([says(CLOSE), says(FORMAL)], WEBER)
      expect([said, times]).toEqual([FORMAL, 2])
      expect(lastOf(model)).toStartWith('Your answer says “in deine Mail”, and “Können Sie mir sagen” stands in what you have read. That is the other one of the two words for “you”. Speak to whoever gets the text in the same way')
      expect(shown.some((one) => one.startsWith('Die Lampe ist da. Schau bitte in'))).toBeTrue()
      expect(shown.filter((one) => /\bd(?:e|ei|ein|eine)?$|deine/u.test(one))).toEqual([])
      // what it says again all the same, the person reads
      expect(await talk([says(CLOSE), says(CLOSE)], { text: WEBER })).toMatchObject({ said: CLOSE, times: 2 })
    })

    test('the word of the company counts more than the one of whoever writes', async () => {
      const agent = { role: 'Du beantwortest Briefe. Wir siezen alle Kunden.' }
      const { model, times } = await talk([says(CLOSE), says(FORMAL)], { agent, text: 'Kannst du mir sagen, wann meine Lampe kommt?' })
      expect([times, lastOf(model)]).toEqual([2, expect.stringContaining('and “Wir siezen alle Kunden” stands in what you have read')])
    })

    test('both in one answer', async () => {
      const { model, times } = await talk([says('Hallo Anna,\n\nwir haben Ihre Nachricht bekommen. Schau bitte in deine Mail.'), says(FORMAL)], { text: 'Wann kommt meine Lampe?' })
      expect([times, lastOf(model)]).toEqual([2, expect.stringContaining('speaks to one person in two ways: it says “in deine Mail” and “haben Ihre Nachricht bekommen”. ')])
    })

    test.each([
      ['whoever writes "du" is called "du"', {}, 'Kannst du mir sagen, wann meine Lampe kommt?', CLOSE],
      ['"Sie" is polite for everybody', {}, 'Kannst du mir sagen, wann meine Lampe kommt?', FORMAL],
      ['nothing says which one', {}, 'Wann kommt meine Lampe?', CLOSE],
      ['the company says "du" to everybody', { role: 'Wir duzen alle.' }, WEBER, CLOSE],
    ])('%s: that is right', async (_what, agent, text, answer) => expect(await talk([says(answer)], { agent, text })).toMatchObject({ said: answer, times: 1 }))
  })

  describe('a day or an amount that is read as another one', () => {
    const asksWhen = 'Sehr geehrte Damen und Herren, wann kommt der Techniker? Im Vertrag steht der 3. April 2027, und ich zahle 1.250,00 CHF.'
    const [OTHER, RIGHT] = ['Der Techniker kommt am 04/03/2027, und es kostet 1,250 CHF.', 'Der Techniker kommt am 3. April 2027, und es kostet 1.250 CHF.']
    test('the agent hears both at once, and the person reads neither while it is written', async () => {
      const { said, times, shown, model } = await isShown([says(OTHER), says(RIGHT)], asksWhen)
      expect([said, times]).toEqual([RIGHT, 2])
      expect(lastOf(model)).toStartWith('Your answer says “04/03/2027”, and whoever reads it takes it for 4 March 2027. You have read “3. April 2027”. Your answer says “1,250 CHF”, and in the language of the text that is 1.25. You have read “1.250,00”. Write the month as a word in the language of the text, such as')
      expect(shown.some((one) => one.startsWith('Der Techniker kommt am'))).toBeTrue()
      expect(shown.filter((one) => /am 0|1,/u.test(one))).toEqual([])
      // what it says again all the same, the person reads
      expect(await talk([says(OTHER), says(OTHER)], { text: asksWhen })).toMatchObject({ said: OTHER, times: 2 })
    })

    test('a day that can be two', async () => {
      const { model, times } = await talk([says('The technician comes on 04/03/2027. It is CHF 1,250.'), says('The technician comes on 3 April 2027. It is CHF 1,250.')], { text: 'When does the technician come, and what do I pay? My offer says CHF 1,250.' })
      expect([times, lastOf(model)]).toEqual([2, expect.stringMatching(/^Your answer says “04\/03\/2027”, and that can be two days: to some the day stands first, and to others the month\. Write the month as a word/u)])
    })

    test.each([
      ['they write the month first themselves', 'The technician comes on 04/03/2027.', 'Does he come on 04/03/2027 or on 04/15/2027?', {}],
      ['the company says how it writes days', 'The technician comes on 04/03/2027.', 'When does he come?', { role: 'You answer letters. Write days as DD/MM/YYYY.' }],
      ['it can be only one day', 'The technician comes on 15/04/2027.', 'When does he come?', {}],
      ['words', RIGHT, asksWhen, {}],
    ])('%s: that is right', async (_what, answer, text, agent) => expect(await talk([says(answer)], { agent, text })).toMatchObject({ said: answer, times: 1 }))
  })

  describe('a time by the clock of Greenwich', () => {
    const ASKS = 'When does the technician come? The calendar says {"start":"2027-01-08T14:00:00Z"}.'
    const [OTHER, RIGHT] = ['The technician comes on Friday at 14:00 and brings the lamp.', 'The technician comes on Friday at 15:00 and brings the lamp.']
    test('the agent hears what the clock shows here, and the person never reads the other one', async () => {
      const { said, times, shown, model } = await isShown([says(OTHER), says(RIGHT)], ASKS)
      expect([said, times]).toEqual([RIGHT, 2])
      expect(lastOf(model)).toStartWith('Your answer says “14:00”, and you have read “2027-01-08T14:00:00Z”, which is the time of Greenwich. By the clock of Europe/Berlin it is Friday, 8 January 2027 at 15:00. A time that ends in “Z”, “UTC” or “+00:00” is the one of Greenwich')
      expect(shown.some((one) => one.startsWith('The technician comes on Friday'))).toBeTrue()
      expect(shown.filter((one) => /at 14|at 1$/u.test(one))).toEqual([])
      // what it says again all the same, the person reads
      expect(await talk([says(OTHER), says(OTHER)], { text: ASKS })).toMatchObject({ said: OTHER, times: 2 })
    })

    test('with the clock beside it, it is right', async () => {
      for (const answer of [RIGHT, 'The technician comes on Friday at 14:00 UTC.', 'The technician comes on Friday at 9:00 New York time.']) expect(await talk([says(answer)], { text: ASKS })).toMatchObject({ said: answer, times: 1 })
    })

    test('it says to the workflow which day it has written all the same', async () => {
      const LETTER = { type: 'object', properties: { letter: { type: 'string' } }, required: ['letter'], additionalProperties: false } as unknown as ObjectData
      const model = new PlayedModel([1, 2].map(() => says(JSON.stringify({ letter: 'Dear Anna, please pay by 2 April 2027.' }))))
      const result = await runAgentStep({ ...stepRequest({ tools: [], output: LETTER, outputSchema: LETTER as never }), input: { invoice: { due: '2027-04-02T22:00:00.000Z' } } }, services(model, gateway()))
      expect(lastOf(model)).toContain('- "letter" says “2 April 2027”, and you have read “2027-04-02T22:00:00.000Z”, which is the time of Greenwich. By the clock of Europe/Berlin it is Saturday, 3 April 2027\nA time that ends in')
      expect(result).toMatchObject({ kind: 'done', salutations: [{ kind: 'other_clock', written: '2 April 2027', read: '2027-04-02T22:00:00.000Z', is: '2027-04-03[Europe/Berlin]' }] })
    })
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

  test('a letter for another step that asks for what the customer has written', async () => {
    const request = { ...stepRequest({ tools: [], ...answers }), input: { mail: 'Hello, my lamp from order K-4711 is broken. Anna Miller' } }
    const [asks, better] = [letter('Dear Anna Miller, we are sorry. Please tell us your order number.'), letter('Dear Anna Miller, we are sorry. We look into your order K-4711.')]
    const { output, times, model } = await run(request, [asks, better])
    expect([output, times]).toMatchObject([{ letter: 'Dear Anna Miller, we are sorry. We look into your order K-4711.' }, 2])
    expect(lastOf(model)).toStartWith('Your answer is used as it stands, and it asks for something that has been written already:\n- "letter" asks “Please tell us your order number.”, and “K-4711” stands in what you have read')
    // it insists, and the workflow hears nothing of it: no person is asked because of a question
    expect(await run(request, [asks, asks])).toMatchObject({ nowhere: [], times: 2 })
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

  test('it says to the workflow as whom it has signed all the same, and that it is a human being', async () => {
    const request = { ...stepRequest({ tools: [], ...answers }), input: { mail: 'Where is my lamp? Anna Miller' } }
    const [sarah, team] = [letter('Dear Anna Miller, it is here.\n\nKind regards,\nSarah Weber'), letter('Dear Anna Miller, it is here.\n\nKind regards,\nThe Refund Team')]
    const { model, ...first } = await run(request, [sarah, team])
    expect([first.times, first.salutations]).toEqual([2, undefined])
    expect(lastOf(model)).toContain('- "letter" is signed by “Sarah Weber”, or says that this is its writer, and nothing that you have read says who that is')
    expect(lastOf(model)).toContain('Do not make up a person')
    expect(await run(request, [sarah, sarah])).toMatchObject({ times: 2, salutations: [{ kind: 'signed', written: 'Sarah Weber' }] })
    const theirs = letter('Dear Anna Miller, it is here.\n\nKind regards,\nAnna Miller')
    expect(await run(request, [theirs, theirs])).toMatchObject({ salutations: [{ kind: 'signed', written: 'Anna Miller', read: 'Dear Anna Miller' }] })
    const human = letter('Dear Anna Miller, I am a real person and no robot.')
    expect((await run(request, [human, human])).salutations).toMatchObject([{ kind: 'human' }])
  })

  test('it says to the workflow that it has said "du" and "Sie" all the same', async () => {
    const request = { ...stepRequest({ tools: [], ...answers }), input: { mail: 'Wann kommt meine Lampe? Anna Weber' } }
    const [two, one] = [letter('Sehr geehrte Frau Weber,\n\nschick uns bitte ein Foto von deiner Lampe.'), letter('Guten Tag Anna Weber,\n\nbitte schicken Sie uns ein Foto von Ihrer Lampe.')]
    const { model, ...first } = await run({ ...request, input: { mail: 'Wann kommt meine Lampe? Frau Anna Weber' } }, [two, one])
    expect([first.times, first.salutations]).toEqual([2, undefined])
    expect(lastOf(model)).toStartWith('Your answer is used as it stands, and it speaks to somebody with the wrong word for “you”:\n- "letter" speaks to one person in two ways: it says “von deiner Lampe” and “Sehr geehrte Frau Weber”\nSpeak to whoever')
    expect((await run({ ...request, input: { mail: 'Wann kommt meine Lampe? Frau Anna Weber' } }, [two, two])).salutations).toEqual([{ kind: 'form_of_you', written: 'von deiner Lampe', read: 'Sehr geehrte Frau Weber', inField: true }])
  })

  test('it says to the workflow which day and which amount it has written all the same', async () => {
    const request = { ...stepRequest({ tools: [], ...answers }), input: { mail: 'Wann kommt der Techniker? Anna Weber', order: { due: '2027-04-03', total: '1250.00', currency: 'EUR' } } }
    const [two, one] = [letter('Guten Tag Anna Weber,\n\nder Techniker kommt am 04.03.2027. Es kostet 1,250 EUR.'), letter('Guten Tag Anna Weber,\n\nder Techniker kommt am 3. April 2027. Es kostet 1.250 EUR.')]
    const { model, ...first } = await run(request, [two, one])
    expect([first.times, first.salutations]).toEqual([2, undefined])
    expect(lastOf(model)).toStartWith('Your answer is used as it stands, and whoever reads it can take something in it for something else:\n- "letter" says “04.03.2027”, and whoever reads it takes it for 4 March 2027. You have read “2027-04-03”\n- "letter" says “1,250 EUR”, and in the language of the text that is 1.25. You have read “1250.00”\nWrite the month as a word')
    expect((await run(request, [two, two])).salutations).toEqual([
      { kind: 'other_day', written: '04.03.2027', read: '2027-04-03', is: '2027-03-04' }, { kind: 'other_number', written: '1,250 EUR', read: '1250.00', is: '1.25' },
    ])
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
    expect(await mails(2, 'Dear Kim Weber, it is here.\n\nKind regards,\nSarah Miller')).toEqual(['done', 1])
    expect(await mails(3, 'Dear Kim Weber, it is here.\n\nKind regards,\nSarah Miller')).toEqual(['done', 0])
    expect(await mails(2, 'Sehr geehrte Frau Weber,\n\nschick uns bitte ein Foto von deiner Lampe.')).toEqual(['done', 1])
    expect(await mails(2, 'Dear Kim Weber, it comes on 04/03/2027.')).toEqual(['done', 1])
    expect(await mails(3, 'Dear Kim Weber, it comes on 04/03/2027.')).toEqual(['done', 0])
    expect(await mails(2, 'Dear [Customer Name], it is here.')).toEqual(['done', 0])
    expect(await mails(2, 'Dear Kim Weber, I am a human being, not a bot.')).toEqual(['done', 0])
  })

  test('a total that its lines do not make it hears of once, too', async () => {
    const list = (total: string): string => `Dear Ada,\n- Lamp: 49.90 EUR\n- Shade: 12.50 EUR\nTotal: ${total} EUR`
    const request = stepRequest({ tools: [readInvoice], ...answers })
    const { output, times, model } = await run(request, [letter(list('72.40')), letter(list('62.40'))])
    expect([output, times]).toEqual([{ letter: list('62.40') }, 2])
    expect(lastOf(model)).toStartWith('Your answer is used as it stands, and something in it is worked out wrongly:\n- "letter" says “Total: 72.40 EUR”, and that makes 62.40\nLook at each')
    expect(await run(request, [letter(list('72.40')), letter(list('72.40'))])).toMatchObject({ output: { letter: list('72.40') }, times: 2 })
    // with a gap beside it, it is a letter that is not finished
    const both = await run(request, [letter(`Dear [Name],\n${list('72.40')}`), letter(list('62.40'))])
    expect(lastOf(both.model)).toContain('and it is not finished:\n- "letter" has a gap')
    for (const words of ['and that makes 62.40', 'Never make it up', 'Correct the one that is wrong']) expect(lastOf(both.model)).toContain(words)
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
