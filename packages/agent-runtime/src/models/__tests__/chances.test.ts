/** How likely a model found each word of a choice (FLW-6): asked for where a vendor says it, read from its stream, and left out where it does not. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import type { ModelAnswer, ModelRequest } from '../../contracts/index.ts'
import { likelyLetter, sayingHowLikely } from '../../testing/made-up-chances.ts'
import { type MadeUpVendors, startVendors, type VendorPlan } from '../../testing/vendors.ts'
import { type LikelyPiece, readerOf } from '../chances.ts'
import { connections, KINDS, makeClient, modelAt, PRICES, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
beforeAll(async () => void (vendors = await startVendors()))
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

type Answer = Extract<ModelAnswer, { kind: 'answer' }>
const CHOICE = { field: 'class', of: ['A', 'B', 'C'] }
const SAID = likelyLetter('B', { A: 0.2, B: 0.6, C: 0.2 })
const clientOf = (connection: string, more: Record<string, unknown> = {}) => makeClient(vendors, settingsOf(vendors, { main: { connection, model: modelAt(connection), prices: PRICES, ...more } }))
const asking = (more: Partial<ModelRequest> = {}) => request({ chances: CHOICE, ...more })
const rounded = (chances: Record<string, number> | null | undefined) => chances && Object.fromEntries(Object.entries(chances).map(([word, one]) => [word, Number(one.toFixed(4))]))

/** Those whose vendor has such numbers. */
const SAYS = ['chat', 'responses', 'azure', 'azure-token', 'azure-chat', 'vertex', 'vertex-mistral', 'vertex-llama']

describe.each(KINDS.map((kind) => [kind]))('%s', (kind) => {
  test(SAYS.includes(kind) ? 'says how likely each letter was' : 'has no such numbers, and answers', async () => {
    const { client, notices } = clientOf(kind)
    vendors.otherwise = sayingHowLikely(SAID)
    const answer = (await client.call(asking())) as Answer
    expect(answer.kind).toBe('answer')
    expect(JSON.parse(answer.message.text)).toEqual({ class: 'B', percent: { A: 0, B: 100, C: 0 }, reason: 'It asks for 200 pieces.' })
    expect(rounded(answer.chances)).toEqual(SAYS.includes(kind) ? { A: 0.2, B: 0.6, C: 0.2 } : undefined)
    expect(vendors.refused).toEqual([])
    expect(notices).toEqual([])
  })

  test('is not asked for it when nobody wants to know', async () => {
    const { client } = clientOf(kind)
    vendors.otherwise = sayingHowLikely(SAID)
    const answer = (await client.call(request())) as Answer
    expect(answer.chances).toBeUndefined()
    expect(JSON.stringify(vendors.seen.map(({ body }) => body))).not.toMatch(/logprobs/i)
  })
})

describe('what is asked', () => {
  test('as many other words as there are letters and three more, and never more than a vendor gives', async () => {
    const asked = async (count: number) => {
      vendors.reset()
      await clientOf('chat').client.call(asking({ chances: { field: 'class', of: Array.from({ length: count }, (_, at) => String.fromCharCode(65 + at)) } }))
      return vendors.seen.at(-1)!.body.top_logprobs
    }
    expect([await asked(2), await asked(5), await asked(17), await asked(26)]).toEqual([5, 8, 20, 20])
  })

  test('beside what the call says already', async () => {
    await clientOf('responses', { temperature: 0.2, topP: 0.9 }).client.call(asking())
    expect(vendors.seen.at(-1)!.body).toMatchObject({ temperature: 0.2, top_p: 0.9, top_logprobs: 6 })
    vendors.reset()
    await clientOf('vertex', { model: 'made-up-1', topP: 0.9 }).client.call(asking())
    expect(vendors.seen.at(-1)!.body.generationConfig).toMatchObject({ topP: 0.9, responseLogprobs: true, logprobs: 6 })
  })

  test('not of a model that thinks: it has chosen before it writes the letter', async () => {
    vendors.otherwise = sayingHowLikely(SAID)
    const answer = (await clientOf('chat', { thinking: 'low' }).client.call(asking())) as Answer
    expect(answer.chances).toBeUndefined()
    expect(vendors.seen.at(-1)!.body).not.toHaveProperty('logprobs')
  })
})

describe('a vendor that does not want to say it', () => {
  const refuses = (error: Partial<Extract<VendorPlan, { kind: 'error' }>>) => (): void => {
    vendors.otherwise = (seen) => (seen.body.logprobs === true ? { kind: 'error', status: 400, ...error } : { kind: 'text', text: ['Hello.'] })
  }

  test.each([
    ['400', { status: 400, message: "'logprobs' is not supported with this model." }],
    ['403', { status: 403, message: 'You are not allowed to request logprobs from this model.' }],
  ])('with %s: it is asked at once without, nobody is told, and it is known from then on', async (_, error) => {
    const { client, notices, clock } = clientOf('chat')
    refuses(error)()
    const answer = (await client.call(asking())) as Answer
    expect([answer.kind, answer.chances, vendors.seen.length]).toEqual(['answer', undefined, 2])
    await client.call(asking())
    expect(vendors.seen).toHaveLength(3)
    expect(vendors.seen.at(-1)!.body).not.toHaveProperty('logprobs')
    expect([notices, clock.waits]).toEqual([[], []])
  })

  test('with 500: it is asked three times, because it may only have a bad day', async () => {
    const { client, clock } = clientOf('chat')
    refuses({ status: 500, message: 'The server had an error.' })()
    const asked: number[] = []
    for (let call = 0; call < 5; call++) {
      const before = vendors.seen.length
      expect((await client.call(asking())).kind).toBe('answer')
      asked.push(vendors.seen.length - before)
    }
    expect(asked).toEqual([2, 2, 2, 1, 1])
    expect(clock.waits).toEqual([])
  })

  test('a bad day that is over does not count', async () => {
    const { client } = clientOf('chat')
    for (let call = 0; call < 4; call++) {
      vendors.plan({ kind: 'error', status: 500 }, sayingHowLikely(SAID), sayingHowLikely(SAID))
      expect(((await client.call(asking())) as Answer).chances).toBeUndefined()
      expect(rounded(((await client.call(asking())) as Answer).chances)).toEqual({ A: 0.2, B: 0.6, C: 0.2 })
    }
  })

  test('a key that is not allowed at all is told, and once', async () => {
    const { client, notices } = clientOf('chat')
    vendors.otherwise = () => ({ kind: 'error', status: 403, message: 'This key may not use this model.' })
    expect(await client.call(asking())).toMatchObject({ kind: 'failed', code: 'not_allowed' })
    expect(notices.map(({ code }) => code)).toEqual(['not_allowed'])
  })

  test('a value that a model does not take is left out first, and it says how likely its words are', async () => {
    const { client } = clientOf('chat', { temperature: 0.2 })
    vendors.otherwise = (seen) => ('temperature' in seen.body ? { kind: 'error', status: 400, message: "Unsupported parameter: 'temperature'" } : sayingHowLikely(SAID)(seen))
    const answer = (await client.call(asking())) as Answer
    expect([answer.leftOut, rounded(answer.chances)]).toEqual([['temperature'], { A: 0.2, B: 0.6, C: 0.2 }])
  })

  test('silence: a vendor that says nothing is not asked a second time for minutes', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main: { connection: 'chat', model: 'made-up-1', prices: PRICES } }, { chat: { ...connections(vendors).chat, firstAnswerWithin: 1 } }))
    vendors.otherwise = () => ({ kind: 'silent' })
    expect(await client.call(asking())).toMatchObject({ kind: 'failed', code: 'server_error' })
    expect(vendors.seen).toHaveLength(1)
  })

  test('too many requests: it waits, and asks for the same', async () => {
    const { client, clock } = clientOf('chat')
    vendors.plan({ kind: 'error', status: 429 }, sayingHowLikely(SAID))
    expect(rounded(((await client.call(asking())) as Answer).chances)).toEqual({ A: 0.2, B: 0.6, C: 0.2 })
    expect(clock.waits).toHaveLength(1)
  })
})

describe('what is read', () => {
  const ln = Math.log
  const read = (...pieces: Array<string | LikelyPiece>) => {
    const reader = readerOf(CHOICE)
    for (const one of pieces) reader.take([typeof one === 'string' ? { text: one, log: 0, others: [] } : one])
    return rounded(reader.result())
  }
  const piece = (text: string, chance: number, others: Record<string, number> = {}): LikelyPiece => ({ text, log: ln(chance), others: Object.entries({ [text]: chance, ...others }).map(([one, share]) => ({ text: one, log: ln(share) })) })

  test.each([
    ['a letter alone', ['{"class": "', piece('A', 0.7, { B: 0.3 })]],
    ['with the mark before it', ['{"class":', piece(' "A', 0.7, { ' "B': 0.3 })]],
    ['with the mark behind it', ['{"class": "', piece('A",', 0.4, { A: 0.3, 'B"': 0.3 })]],
    ['all in one piece', [piece('{"class": "A"}', 0.7, { '{"class": "B"}': 0.3 })]],
    ['in several lines and behind other words', ['```json\n{\n  "class"', ' : ', '"', piece('A', 0.7, { B: 0.3 })]],
    ['behind a reason that names the field', ['{"reason": "a \\"class\\": \\"C\\" stands there", ', '"class": "', piece('A', 0.7, { B: 0.3 })]],
  ] as Array<[string, Array<string | LikelyPiece>]>)('%s', (_, pieces) => expect(read(...pieces)).toEqual({ A: 0.7, B: 0.3, C: 0 }))

  test('only the first place counts', () => expect(read('{"class": "', piece('A', 1), '", "reason": "\\"class\\": ', '"class": "', piece('B', 1))).toEqual({ A: 1, B: 0, C: 0 }))
  test('other words at the place are left out of the sum', () => expect(read('{"class": "', piece('A', 0.6, { a: 0.1, Apple: 0.1, D: 0.05, B: 0.15 }))).toEqual({ A: 0.8, B: 0.2, C: 0 }))
  test('a piece that begins in another way is no word of the choice', () => expect(read('{"class":', piece(' "A', 0.6, { ' "B': 0.2, '\n\nB': 0.2 }))).toEqual({ A: 0.75, B: 0.25, C: 0 }))
  test('the word that was written counts also when it is not among the others', () => {
    expect(read('{"class": "', { text: 'C', log: ln(0.1), others: [{ text: 'A', log: ln(0.8) }, { text: 'B', log: ln(0.1) }] })).toEqual({ A: 0.8, B: 0.1, C: 0.1 })
  })
  test('a vendor that writes -9999 for "impossible"', () => {
    expect(read('{"class": "', { text: 'A', log: 0, others: [{ text: 'A', log: 0 }, { text: 'B', log: -9999 }] })).toEqual({ A: 1, B: 0, C: 0 })
  })
  test.each([
    ['nothing came', []],
    ['the field is not there', ['{"letter": "', piece('A', 1)]],
    ['no word of the choice stands there', ['{"class": "', piece('Order', 0.9, { A: 0.1 })]],
    ['the answer ends before the word', ['{"class": "']],
  ] as Array<[string, Array<string | LikelyPiece>]>)('says nothing when %s', (_, pieces) => expect(read(...pieces)).toBeNull())

  test.each([
    ['no list', { content: 'much' }],
    ['no numbers', { content: [{ token: 'A', logprob: 'high', top_logprobs: null }, null, 7] }],
    ['nothing', null],
  ])('a stream with %s in its place gives an answer without them', async (_, logprobs) => {
    const { client } = clientOf('chat')
    vendors.plan({ kind: 'said', text: ['{"class": "', 'A', '"}'], calls: [], ended: 'stop', change: (value) => ('choices' in value && (value as { choices: object[] }).choices[0] ? { ...value, choices: [{ ...(value as { choices: object[] }).choices[0], logprobs }] } : value) })
    const answer = (await client.call(asking())) as Answer
    expect([answer.message.text, answer.chances]).toEqual(['{"class": "A"}', undefined])
  })
})
