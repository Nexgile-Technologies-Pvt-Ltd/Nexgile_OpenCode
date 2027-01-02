/** "You have paid 84.03 euros", and that is without the tax: in an answer to a person, and in one that a later step goes on with (docs/agents/right-amounts.md). */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, ModelRequest, UnfinishedText } from '../../contracts/index.ts'
import { markAsData } from '../data-text.ts'
import { type AgentStepRequest, type ChatAnswer, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import { TalkAmounts } from '../right-amounts.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const ORDER = { number: 'R-1', net_amount: '84.03', tax_amount: '15.97', gross_amount: '100.00', currency: 'EUR' }
const NET = 'I have found your order. You have paid 84.03 euros. Is there anything else?'
const GROSS = 'I have found your order. You have paid 100.00 euros. Is there anything else?'
const LOOKS = says('', calls(['get-invoice', { number: 'R-1' }]))

const gateway = (output: Json) => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output, receipt: 'seen-1' }) as never })
const lastOf = (model: PlayedModel) => (model.requests.at(-1) as ModelRequest).messages.at(-1)!.text

interface Talk { text?: string; agent?: Partial<AgentStepRequest['agent']>; reader?: AnswerReader; output?: Json }
async function talk(script: readonly Played[], { text = 'How much did I pay?', agent = {}, reader, output = ORDER }: Talk = {}) {
  const model = new PlayedModel(script)
  const result = await runAgentStep({
    ...stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' }, ...agent }),
    chat: { history: [], sources: [], text, sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']>,
    ...(reader && { reader }),
  }, services(model, gateway(output)))
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { said: (result.output as unknown as ChatAnswer).text, times: model.requests.length, model }
}

describe('an answer to a person', () => {
  test.each<[string, Talk['agent']]>([['a colleague', {}], ['a visitor', { isPublic: { proof: false, handsOver: false } } as never]])('%s: the agent hears that it is without the tax, and writes it again', async (_, agent) => {
    const { said, times, model } = await talk([LOOKS, says(NET), says(GROSS)], { agent })
    expect([said, times]).toEqual([GROSS, 3])
    expect(lastOf(model)).toContain('- “84.03 euros”: you have read it in the field “net_amount”, and there the tax is not in it. With the tax it is 100.00 EUR')
  })

  test('once: what it says again all the same can be read', async () => {
    expect(await talk([LOOKS, says(NET), says(NET)])).toMatchObject({ said: NET, times: 3 })
  })

  test('cents and another currency: it hears nothing of a tax then', async () => {
    const { model } = await talk([LOOKS, says('You have paid 8,403 euros.'), says(GROSS)], { output: { number: 'R-1', amount_cents: 8403, currency: 'EUR' } })
    expect(lastOf(model)).toContain('- “8,403 euros”: you have read it in the field “amount_cents”, and there it is counted in cents, so it is 84.03 EUR\nWrite it as it is. Write the whole answer again.')
    const { model: other } = await talk([LOOKS, says('You have paid 120 euros.'), says('You have paid 120 francs.')], { output: { number: 'R-1', total: '120.00', currency: 'CHF' } })
    expect(lastOf(other)).toContain('and there it has another currency: 120.00 CHF')
  })

  test.each<[string, string, Talk]>([
    ['whoever asks wants it without the tax', NET, { text: 'How much was it net?' }],
    ['the answer says so itself', 'You have paid 84.03 euros plus VAT.', {}],
    ['the amount with the tax', GROSS, {}],
    ['nothing that it has read says so', NET, { output: { number: 'R-1', total: '84.03' } }],
  ])('%s: it goes through', async (_, answer, given) => {
    expect(await talk([LOOKS, says(answer)], given)).toMatchObject({ said: answer, times: 2 })
  })

  test('while it is written, nobody reads the amount, and what stands before it can be read', async () => {
    const shown: string[] = []
    const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
    const { said } = await talk([LOOKS, says(NET), says(GROSS)], { reader })
    expect(said).toBe(GROSS)
    expect(shown.filter((text) => text.includes('84'))).toEqual([])
  })
})

describe('while an answer is written', () => {
  const at = (begun: string, ...read: string[]) => new TalkAmounts({ told: [], said: [], read: [markAsData('read get-invoice', JSON.stringify(ORDER)), ...read] }).waitsFrom(begun)
  const first = 'I have found your order. You have paid '
  test('an amount waits until its paragraph is over, because "plus VAT" can come behind it', () => {
    expect(at('I have found your order. You')).toBeNull()
    // it is not whole yet
    expect(at(`${first}84`)).toEqual({ at: first.length, isForGood: false })
    expect(at(`${first}84.03 eur`)).toEqual({ at: first.length, isForGood: false })
    expect(at(`${first}84.03 euros. Is there`)).toEqual({ at: first.length, isForGood: false })
    expect(at(`${first}84.03 euros.\n\nIs there`)).toEqual({ at: first.length, isForGood: true })
    expect(at(`${first}84.03 euros plus VAT. Is there`)).toBeNull()
    expect(at(`${first}100.00 euros. Is there`)).toBeNull()
  })
  test('with nothing read there is nothing to wait for, and what it reads later counts', () => {
    const read: string[] = []
    const amounts = new TalkAmounts({ told: [], said: [], read })
    expect(amounts.waitsFrom(`${first}84.03 euros. Is`)).toBeNull()
    read.push(markAsData('read get-invoice', JSON.stringify(ORDER)))
    expect(amounts.waitsFrom(`${first}84.03 euros. Is`)).toEqual({ at: first.length, isForGood: false })
  })
})

describe('an answer that a later step goes on with', () => {
  const LETTER = { type: 'object', properties: { letter: { type: 'string' } }, required: ['letter'], additionalProperties: false } as unknown as ObjectData
  const letter = (text: string) => says(JSON.stringify({ letter: text }))
  const found: UnfinishedText[] = [{ kind: 'wrong_amount', path: '/text', written: '84.03 euros', amountIs: 'without_tax', read: 'net_amount', is: '100.00 EUR' }, { kind: 'wrong_amount', path: '/amount', written: '84.03 EUR', amountIs: 'without_tax', is: null }]
  test('its agent hears of it once', async () => {
    const model = new PlayedModel([letter(NET), letter(GROSS)])
    const sentLater = (answer: Json): Promise<UnfinishedText[]> => Promise.resolve((answer as { letter: string }).letter === NET ? found : [])
    const result = await runAgentStep({ ...stepRequest({ tools: [readInvoice], output: LETTER, outputSchema: LETTER as never }), sentLater }, services(model, gateway({})))
    expect(result).toMatchObject({ kind: 'done', output: { letter: GROSS } })
    expect(lastOf(model)).toContain('- “84.03 euros”: you have read it in the field “net_amount”, and there the tax is not in it. With the tax it is 100.00 EUR\n- “84.03 EUR”: where you have read it the tax is not in it\nWrite the amount as whoever reads it has it on their bill.')
  })
})
