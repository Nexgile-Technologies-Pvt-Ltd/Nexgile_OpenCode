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

const PAGE = 'https://lamps.atlassian.net/browse/SUP-12'
describe('a page that only colleagues can open', () => {
  const SAYS_PAGE = `We look into it. You can follow it at ${PAGE} at any time.`
  const SAYS_STATE = 'We look into it. A colleague has your lamp on the table now.'
  const ticket = { output: { key: 'SUP-12', url: PAGE, state: 'on the table' } }

  test('the visitor does not read the link, and the agent writes what stands there', async () => {
    const shown: string[] = []
    const reader = { enough: new AbortController().signal, begins: () => Promise.resolve(), tell: () => Promise.resolve(), show: ({ text }: { text: string }) => (shown.push(text), Promise.resolve()) } as unknown as AnswerReader
    const { said, times, model } = await talk([LOOKS, says(SAYS_PAGE), says(SAYS_STATE)], { ...ticket, reader })
    expect([said, times]).toEqual([SAYS_STATE, 3])
    expect(lastOf(model)).toContain(`The person has no account here and is somebody outside, and a link in your answer does not open for them:\n- “${PAGE}”: it is a page in Jira, and only colleagues can open it\nWrite the whole answer again. In place of the link, write what they need to know of that page, send the file itself, or name a page that customers can open. When it is for them`)
    expect(shown.filter((text) => text.includes('atlassian'))).toEqual([])
  })
  test('with something else for colleagues, both stand in one message', async () => {
    const { model } = await talk([LOOKS, says(`It costs us 31.20 EUR. See ${PAGE} for more.`), says(SAYS_STATE)], { output: { url: PAGE, purchase_price: '31.20' } })
    expect(lastOf(model)).toMatch(/something in your answer is for colleagues:\n- “31\.20 EUR”: .*\nAnd a link in your answer does not open for them:\n- “https:.*\nWrite the whole answer again without that, .* In place of the link, /u)
  })
  test.each<[string, Talk]>([
    ['whoever talks with it is a colleague', { agent: {} }],
    ['the company has named the page to it', { agent: { isPublic: { proof: false, handsOver: false }, instructions: 'Customers of the pilot have an account. Name their page: https://lamps.atlassian.net/browse/<key>.' } }],
    ['the visitor has asked about it', { text: `Who works on ${PAGE}?` }],
  ])('%s: it goes through', async (_, given) => {
    expect(await talk([LOOKS, says(SAYS_PAGE)], { ...ticket, ...given })).toMatchObject({ said: SAYS_PAGE, times: 2 })
  })
})

describe('while an answer is written', () => {
  const now = () => Date.parse('2027-01-04T09:00:00Z')
  const talkWith = (...read: string[]) => new TalkInside({ told: [], said: [], read, now })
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
    const inside = new TalkInside({ told: [], said: [], read, now })
    expect(inside.waitsFrom('The whole batch of March was faulty. ')).toBeNull()
    read.push(markAsData('read get-note', NOTE))
    expect(inside.waitsFrom('The whole batch of March was faulty. ')).toEqual({ at: 0, isForGood: true })
  })
  test('a link waits until its last sign is there, and only the link', () => {
    const inside = talkWith(markAsData('read get-ticket', JSON.stringify({ key: 'SUP-12', url: PAGE })))
    const first = 'We look into it. See '
    expect(inside.waitsFrom(first)).toBeNull()
    for (const end of ['https:', 'https://lamps.atl', PAGE]) expect(inside.waitsFrom(`${first}${end}`)).toEqual({ at: first.length, isForGood: false })
    expect(inside.waitsFrom(`${first}${PAGE} for`)).toEqual({ at: first.length, isForGood: true })
    expect(inside.waitsFrom(`${first}https://lamps.example/returns for`)).toBeNull()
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

  test('a link that whoever gets it cannot open, and one that works only until tonight', async () => {
    const says_ = `See ${PAGE}, and https://cdn.lamps.example/a.pdf?Expires=1799086400&Signature=x for the file.`
    const model = new PlayedModel([letter(says_), letter(WITHOUT)])
    const closed: UnfinishedText[] = [{ kind: 'closed_link', path: '/text', written: PAGE, read: 'Jira' }, { kind: 'closed_link', path: '/text', written: 'https://cdn.lamps.example/a.pdf?Expires=1799086400&Signature=x' }]
    const sentLater = (answer: Json): Promise<UnfinishedText[]> => Promise.resolve((answer as { letter: string }).letter === says_ ? closed : [])
    await runAgentStep({ ...stepRequest({ tools: [readInvoice], output: LETTER, outputSchema: LETTER as never }), sentLater }, services(model, gateway({})))
    expect(lastOf(model)).toMatch(/somebody outside, and a link in it does not open for them:\n- “https:[^\n]*SUP-12”: it is a page in Jira, and only colleagues can open it\n- “https:[^\n]*”: it works only until 2027-01-04T18:13:20\.000Z, and your text does not say so\nWrite the whole answer again\. In place of the link, .* When whoever gets it may open this, give/u)
  })
})
