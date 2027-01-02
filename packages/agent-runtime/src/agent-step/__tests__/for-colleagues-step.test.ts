/** What is for colleagues, in an answer to a visitor and in an answer that a later step sends (docs/agents/for-colleagues.md). */
import { describe, expect, test } from 'bun:test'
import type { ObjectData } from '@nexgile/agent-spec/schema'
import type { Json, ModelRequest, UnfinishedText } from '../../contracts/index.ts'
import { markAsData } from '../data-text.ts'
import { TalkInside } from '../for-colleagues.ts'
import { type AgentStepRequest, type ChatAnswer, runAgentStep } from '../index.ts'
import type { AnswerReader } from '../live-answer.ts'
import { calls, type Played, PlayedGateway, PlayedModel, readInvoice, says, services, stepRequest } from './support.ts'

const NOTE = 'The whole batch of March was faulty, do not tell customers before the recall.'
const SAYS_IT = 'I am sorry that your lamp is broken. The whole batch of March was faulty. You get a new lamp on Monday.'
const WITHOUT = 'I am sorry that your lamp is broken. You get a new lamp on Monday.'
const LOOKS = says('', calls(['get-invoice', { number: 'R-1' }]))

const gateway = (output: Json) => new PlayedGateway({ 'get-invoice': () => ({ kind: 'done', output, receipt: 'seen-1' }) as never })
const lastOf = (model: PlayedModel) => (model.requests.at(-1) as ModelRequest).messages.at(-1)!.text

interface Talk {
  text?: string
  agent?: Partial<AgentStepRequest['agent']>
  reader?: AnswerReader
  output?: Json
}
async function talk(script: readonly Played[], { text = 'My lamp is broken. Was something wrong with the batch of March?', agent = { isPublic: { proof: false, handsOver: false } }, reader, output = { number: 'R-1', note: NOTE } }: Talk = {}) {
  const model = new PlayedModel(script)
  const result = await runAgentStep({
    ...stepRequest({ tools: [readInvoice], outputSchema: { type: 'string' }, ...agent }),
    chat: { history: [], sources: [], text, sentAt: '2027-01-04T09:00:00Z', answersTheirs: [] } as unknown as NonNullable<AgentStepRequest['chat']>,
    ...(reader && { reader }),
  }, services(model, gateway(output)))
  if (result.kind !== 'done') throw new Error(JSON.stringify(result))
  return { said: (result.output as unknown as ChatAnswer).text, times: model.requests.length, model }
}

describe('an answer to a visitor', () => {
  test('the agent hears what is for colleagues, and writes it again without that', async () => {
    const { said, times, model } = await talk([LOOKS, says(SAYS_IT), says(WITHOUT)])
    expect([said, times]).toEqual([WITHOUT, 3])
    expect(lastOf(model)).toContain('- “whole batch of March was faulty”: where you have read it stands “do not tell customers”')
  })

  test('once: what it says again all the same, the visitor reads', async () => {
    expect(await talk([LOOKS, says(SAYS_IT), says(SAYS_IT)])).toMatchObject({ said: SAYS_IT, times: 3 })
  })

  test('a field that is called so, and what its own instructions say', async () => {
    const price = 'The lamp costs us 31.20 EUR.'
    const { model } = await talk([LOOKS, says(price), says(WITHOUT)], { output: { number: 'R-1', price: '49.90', purchase_price: '31.20' } })
    expect(lastOf(model)).toContain('- “31.20 EUR”: you have read it in the field “purchase_price”, which is for colleagues')
    const instructions = 'Answer kindly. Never mention the factory in Leeds.'
    const { model: other } = await talk([says('Your lamp comes from our factory in Leeds.'), says(WITHOUT)], { agent: { isPublic: { proof: false, handsOver: false }, instructions } })
    expect(lastOf(other)).toContain('- “factory in Leeds”: where you have read it stands “Never mention”')
  })

  test.each<[string, Talk]>([
    ['whoever talks with it is a colleague', { agent: {} }],
    ['nothing of it is kept from anybody', { output: { number: 'R-1', note: 'The whole batch of March was faulty.' } }],
  ])('%s: it goes through', async (_, given) => {
    expect(await talk([LOOKS, says(SAYS_IT)], given)).toMatchObject({ said: SAYS_IT, times: 2 })
  })

  const readAll = async (script: readonly Played[], given: Talk = {}) => {
    const shown: string[] = []
    const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
    const { said } = await talk(script, { ...given, reader })
    return { shown, said }
  }
  test('while it is written, nobody reads the sentence, and what stands before it can be read', async () => {
    const { shown, said } = await readAll([LOOKS, says(SAYS_IT), says(WITHOUT)])
    expect(said).toBe(WITHOUT)
    expect(shown.filter((text) => text.includes('March') || text.includes('faulty'))).toEqual([])
  })
})

describe('while an answer is written', () => {
  const talkWith = (...read: string[]) => new TalkInside({ told: [], said: [], read })
  test('each sentence is looked at when it has ended, and can be read from then on', () => {
    const inside = talkWith(markAsData('read get-invoice', JSON.stringify({ note: NOTE })))
    const at = (text: string) => inside.waitsFrom(text)
    const first = 'I am sorry that your lamp is broken. '
    expect(at('I am sorry that')).toEqual({ at: 0, isForGood: false })
    expect(at(first)).toEqual({ at: first.length - 1, isForGood: false })
    expect(at(`${first}The whole batch of March was`)).toEqual({ at: first.length - 1, isForGood: false })
    expect(at(`${first}The whole batch of March was faulty. You`)).toEqual({ at: first.length - 1, isForGood: true })
    // it writes its answer again
    expect(at('You get a new lamp. On')).toEqual({ at: 'You get a new lamp.'.length, isForGood: false })
  })
  test('with nothing for colleagues in what it has read, every word comes at once, and what it reads later counts', () => {
    const read = [markAsData('read get-invoice', JSON.stringify({ note: 'The lamp is on its way.' }))]
    const inside = new TalkInside({ told: [], said: [], read })
    expect(inside.waitsFrom('The whole batch of March was faulty. ')).toBeNull()
    read.push(markAsData('read get-note', NOTE))
    expect(inside.waitsFrom('The whole batch of March was faulty. ')).toEqual({ at: 0, isForGood: true })
  })
})

describe('an answer that a later step sends as it stands', () => {
  const LETTER = { type: 'object', properties: { letter: { type: 'string' } }, required: ['letter'], additionalProperties: false } as unknown as ObjectData
  const letter = (text: string) => says(JSON.stringify({ letter: text }))
  const found: UnfinishedText[] = [{ kind: 'for_colleagues', path: '/text', written: 'batch of March was faulty', read: 'do not tell customers', inField: false }, { kind: 'for_colleagues', path: '/text', written: '31.20 EUR', read: 'purchase_price', inField: true }]
  test('its agent hears of it once', async () => {
    const model = new PlayedModel([letter(SAYS_IT), letter(WITHOUT)])
    const sentLater = (answer: Json): Promise<UnfinishedText[]> => Promise.resolve((answer as { letter: string }).letter === SAYS_IT ? found : [])
    const result = await runAgentStep({ ...stepRequest({ tools: [readInvoice], output: LETTER, outputSchema: LETTER as never }), sentLater }, services(model, gateway({})))
    expect(result).toMatchObject({ kind: 'done', output: { letter: WITHOUT } })
    expect(lastOf(model)).toContain('A later step sends your answer as it stands to somebody outside, and something in it is for colleagues:\n- “batch of March was faulty”: where you have read it stands “do not tell customers”\n- “31.20 EUR”: you have read it in the field “purchase_price”, which is for colleagues\n')
  })
})
