/** Pages of files as pictures (FIL-2): which model gets them, how each vendor wants them, and what happens when one does not take them. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { madeUpPicture } from '@nexgile/text-recognition/testing'
import type { ModelMessage, ModelRequest } from '../../contracts/index.ts'
import { mustBeTaken, picturesIn, vendorRefuses } from '../../testing/vendor-rules.ts'
import { startVendors, type MadeUpVendors, type VendorPlan, type VendorShape } from '../../testing/vendors.ts'
import { type ModelSettings, readModelSettings } from '../index.ts'
import type { WritingConnection } from '../settings.ts'
import { mostInputTokens, pictureTokensOf } from '../highest-use.ts'
import { toPi } from '../messages.ts'
import { listedModel } from '../price-list.ts'
import { withoutPictures } from '../repeated.ts'
import { connections, KINDS, type Kind, makeClient, modelAt, PRICES, REFUND_TOOL, request, settingsOf } from './setup.ts'

let vendors: MadeUpVendors
let jpeg: string
beforeAll(async () => {
  vendors = await startVendors()
  jpeg = Buffer.from(await new Bun.Image(await madeUpPicture('table.webp').bytes()).resize(200, 200).jpeg({ quality: 50 }).bytes()).toString('base64')
  expect(jpeg.length).toBeGreaterThan(1_000)
})
afterAll(() => vendors.close())
beforeEach(() => vendors.reset())

function readSettings(connections: Record<string, unknown>): ModelSettings['connections'] {
  const reading = readModelSettings({ connections, areas: {} })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return reading.settings.connections
}

const TEXT = 'Here is the case.'
const ABOUT = ['Page 1 of the file "invoice.pdf":', 'Page 2 of the file "invoice.pdf":']
const shown = (): Extract<ModelMessage, { role: 'user' }> => ({ role: 'user', text: TEXT, pictures: ABOUT.map((about, at) => ({ file: 'f1', page: at + 1, about, jpeg })) })
const withPages = (more: Partial<ModelRequest> = {}) => request({ messages: [shown()], ...more })
const REFUSED: VendorPlan = { kind: 'error', status: 400, message: 'this model does not support image input' }
const SHAPES: Record<Kind, VendorShape> = { chat: 'chat', responses: 'responses', anthropic: 'anthropic', azure: 'responses', 'azure-token': 'responses', 'azure-chat': 'chat', 'azure-claude': 'anthropic', bedrock: 'bedrock', 'bedrock-keys': 'bedrock', vertex: 'vertex', 'vertex-claude': 'anthropic', 'vertex-mistral': 'chat', 'vertex-llama': 'chat' }
const sent = (kind: Kind) => vendors.seen.filter(({ path }) => !path.startsWith('/token')).map(({ body }) => ({ text: JSON.stringify(body), pictures: picturesIn(SHAPES[kind], body) }))

describe.each([...KINDS])('%s', (kind) => {
  const make = (more: Record<string, unknown> = {}) => makeClient(vendors, settingsOf(vendors, { main: { connection: kind, model: modelAt(kind), prices: PRICES, ...more } }))

  test('a model that can see gets the pages in their order, each after its name, and then the text', async () => {
    const answer = await make({ sees: true }).client.call(withPages())
    expect(answer).toMatchObject({ kind: 'answer', hadPictures: true })
    const [{ text, pictures }] = sent(kind) as [ReturnType<typeof sent>[number]]
    expect(pictures).toEqual([{ role: 'user', type: 'image/jpeg', data: jpeg }, { role: 'user', type: 'image/jpeg', data: jpeg }])
    const places = [ABOUT[0]!, jpeg, ABOUT[1]!, TEXT].map((said) => text.indexOf(JSON.stringify(said).slice(1, -1)))
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(places[0]).toBeGreaterThan(-1)
    expect(text.lastIndexOf(jpeg)).toBeLessThan(places[3]!)
    expect(vendors.refused).toEqual([])
  })

  test('a model that cannot see gets the text alone, and nothing says that there are pictures', async () => {
    const { client, notices } = make()
    const answer = await client.call(withPages())
    expect(answer).not.toHaveProperty('hadPictures')
    await make({ sees: true }).client.call(request({ messages: [{ role: 'user', text: TEXT }] }))
    const [blind, plain] = sent(kind)
    expect(blind!.text.replaceAll('made-up-1', '')).toBe(plain!.text.replaceAll('made-up-1', ''))
    expect(notices).toEqual([])
  })

  test('a page that is only named is not told, and a call of a tool after the pages keeps its order', async () => {
    const messages: ModelMessage[] = [
      { ...shown(), pictures: [{ file: 'f1', page: 1, about: ABOUT[0]! }] },
      { role: 'assistant', text: '', toolCalls: [{ callId: 'c1', name: 'get-invoice', input: { invoiceId: 'INV-1' } }], vendor: null },
      { role: 'tool', callId: 'c1', name: 'get-invoice', text: '80.00 EUR', isError: false },
      { ...shown(), text: 'What do you see now?' },
    ]
    expect(await make({ sees: true }).client.call(request({ messages, tools: [REFUND_TOOL] }))).toMatchObject({ kind: 'answer', hadPictures: true })
    const [{ text, pictures }] = sent(kind) as [ReturnType<typeof sent>[number]]
    expect(pictures).toHaveLength(2)
    expect(text.indexOf('80.00 EUR')).toBeLessThan(text.indexOf(jpeg))
    expect(text.split('Page 1 of the file')).toHaveLength(2)
    expect(vendors.refused).toEqual([])
  })

  test('a vendor that refuses the pictures is asked again without them, and the operator hears it once', async () => {
    const { client, notices, clock } = make({ sees: true })
    vendors.plan(REFUSED)
    const answer = await client.call(withPages())
    expect(answer).toMatchObject({ kind: 'answer', tries: [{ failure: 'bad_request' }, { failure: null }] })
    expect(sent(kind).map(({ pictures }) => pictures.length)).toEqual([2, 0])
    expect(notices).toEqual([{ areaId: 'finance', code: 'no_pictures', about: { connection: kind, model: modelAt(kind) }, message: expect.stringContaining('this model does not support image input') }])

    // for an hour it gets the texts alone
    expect(await client.takesPictures!(request())).toBeNull()
    expect(await client.call(withPages())).not.toHaveProperty('hadPictures')
    expect(sent(kind).at(-1)!.pictures).toEqual([])
    await clock.waitUntil(new Date(clock.now().getTime() + 60 * 60_000))
    expect(await client.takesPictures!(request())).toBe(6_500)
    expect(await client.call(withPages())).toMatchObject({ kind: 'answer', hadPictures: true })
    expect(notices).toHaveLength(1)
  })
})

describe('a request with pictures that fails', () => {
  const make = () => makeClient(vendors, settingsOf(vendors, { main: { connection: 'anthropic', model: 'made-up-1', prices: PRICES, sees: true } }))
  const numbers = () => sent('anthropic').map(({ pictures }) => pictures.length)

  test('for another reason: it is the request, and not the pictures, and the next one has them again', async () => {
    const { client, notices } = make()
    vendors.plan(REFUSED, { kind: 'error', status: 400, message: 'the request is wrong' })
    expect(await client.call(withPages())).toMatchObject({ kind: 'failed', code: 'bad_request' })
    expect(numbers()).toEqual([2, 0])
    expect(notices).toEqual([])
    expect(await client.takesPictures!(request())).toBe(6_500)
  })

  test('and without them nobody answers: that says nothing about the pictures', async () => {
    const { client, notices } = make()
    vendors.plan(REFUSED, { kind: 'error', status: 401 })
    expect(await client.call(withPages())).toMatchObject({ kind: 'failed', code: 'not_allowed' })
    expect(notices.map(({ code }) => code)).toEqual(['not_allowed'])
    expect(await client.takesPictures!(request())).toBe(6_500)
  })

  test.each([
    [{ kind: 'error', status: 413, message: 'Request exceeds the maximum size' }],
    [{ kind: 'error', status: 400, code: 'invalid_request_error', message: 'prompt is too long: 213462 tokens > 200000 maximum' }],
  ] as Array<[VendorPlan]>)('is too long with them: it goes out without them, and the next one has them again (%j)', async (plan) => {
    const { client, notices } = make()
    vendors.plan(plan)
    expect(await client.call(withPages())).toMatchObject({ kind: 'answer' })
    expect(numbers()).toEqual([2, 0])
    expect(notices).toEqual([])
    expect(await client.takesPictures!(request())).toBe(6_500)
  })

  test('is not asked again without them where the vendor is only away', async () => {
    vendors.plan({ kind: 'error', status: 503 })
    expect(await make().client.call(withPages())).toMatchObject({ kind: 'answer', hadPictures: true })
    expect(numbers()).toEqual([2, 2])
  })

  test('the vendor sends the picture back: no message holds it', async () => {
    const { client, notices } = make()
    const body = JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: `cannot read data:image/jpeg;base64,${jpeg} as a picture` } })
    vendors.plan({ kind: 'error', status: 400, body }, { kind: 'error', status: 400, body: 'no' }, { kind: 'error', status: 400, body })
    const failed = await client.call(withPages())
    await client.call(withPages())
    const said = JSON.stringify([failed, notices])
    expect(notices).toHaveLength(1)
    expect(notices[0]!.message).toContain('as a picture')
    for (const piece of [jpeg.slice(0, 40), jpeg.slice(-60, -20)]) expect(said).not.toContain(piece)
  })
})

describe('models that stand behind each other', () => {
  const second = { connection: 'chat', model: 'made-up-2', prices: PRICES }

  test('the reserve that cannot see gets the text alone', async () => {
    const { client } = makeClient(vendors, settingsOf(vendors, { main: { connection: 'anthropic', model: 'made-up-1', prices: PRICES, sees: true }, reserve: second }), { reserveTested: async () => true })
    vendors.plan(...Array.from({ length: 3 }, (): VendorPlan => ({ kind: 'error', status: 503 })))
    expect(await client.call(withPages())).toMatchObject({ kind: 'answer', model: { model: 'made-up-2' }, hadPictures: true })
    expect(sent('chat').at(-1)!.pictures).toEqual([])
    expect(sent('chat').at(-1)!.text).not.toContain(jpeg)
  })

  test('the pictures are made when any of them can see, and at the highest number of tokens', async () => {
    const numberOf = (main: Record<string, unknown>, reserve: Record<string, unknown>, more: Partial<ModelRequest> = {}) =>
      makeClient(vendors, settingsOf(vendors, { main: { connection: 'anthropic', model: 'made-up-1', prices: PRICES, ...main }, reserve: { ...second, ...reserve } })).client.takesPictures!(request(more))
    expect(await numberOf({}, {})).toBeNull()
    expect(await numberOf({}, { sees: true })).toBe(6_500)
    expect(await numberOf({ sees: true, pictureTokens: 1_568 }, {})).toBe(1_568)
    expect(await numberOf({ sees: true, pictureTokens: 1_568 }, { sees: true, pictureTokens: 2_000 })).toBe(2_000)
    // the reserve belongs to the main model only
    expect(await numberOf({}, { sees: true }, { role: 'judge' })).toBeNull()
  })

  test('the models of a list count too, and one whose connection lacks a label of the agent does not', async () => {
    const all = connections(vendors)
    const reading = readModelSettings({
      connections: { anthropic: { ...all.anthropic, labels: ['eu'] }, chat: all.chat },
      areas: { finance: { main: { connection: 'anthropic', model: 'made-up-1', prices: PRICES, next: [{ connection: 'chat', model: 'made-up-2', prices: PRICES, sees: true, pictureTokens: 900 }] } } },
    })
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    const { client } = makeClient(vendors, reading.settings)
    expect(await client.takesPictures!(request())).toBe(900)
    expect(await client.takesPictures!(request({ labels: ['eu'] }))).toBeNull()
  })

  test('without a model for the role, nobody sees', async () => {
    expect(await makeClient(vendors, settingsOf(vendors, { main: second })).client.takesPictures!(request({ role: 'nobody' }))).toBeNull()
  })
})

describe('what is known of a model', () => {
  test('the list of the program says who can see, and the settings win', async () => {
    const { chat, anthropic } = readSettings({ chat: { ...connections(vendors).chat, address: 'https://api.deepseek.com/v1' }, anthropic: connections(vendors).anthropic })
    expect(await listedModel(anthropic as WritingConnection, 'claude-sonnet-5-6')).toMatchObject({ sees: true })
    expect(await listedModel(chat as WritingConnection, 'deepseek-v4-pro')).toMatchObject({ sees: false })
    const seeing = async (main: Record<string, unknown>) => makeClient(vendors, settingsOf(vendors, { main })).client.takesPictures!(request())
    expect(await seeing({ connection: 'anthropic', model: 'claude-sonnet-5-6' })).toBe(6_500)
    expect(await seeing({ connection: 'anthropic', model: 'claude-sonnet-5-6', sees: false })).toBeNull()
    expect(await seeing({ connection: 'azure', model: 'house', knownAs: 'gpt-4o' })).toBe(6_500)
    const pi = (sees: boolean) => toPi(withPages(), { connection: 'c', model: 'm', api: 'a', provider: 'p', sees })
    expect(pi(false).messages[0]!.content).toBe(TEXT)
    expect(pi(true).messages[0]!.content).toHaveLength(5)
  })

  test.each([[{ sees: 'yes' }], [{ pictureTokens: 0 }], [{ pictureTokens: 1.5 }], [{ pictureTokens: -1 }]])('a wrong setting is said: %j', (wrong) => {
    const reading = readModelSettings({ connections: { chat: connections(vendors).chat }, areas: { finance: { main: { connection: 'chat', model: 'made-up-1', ...wrong } } } })
    expect(reading).toMatchObject({ ok: false, problems: [expect.objectContaining({ field: `models.areas.finance.main.${Object.keys(wrong)[0]!}` })] })
  })

  test('the most that a picture can count: what the settings say, a dear model, and else the highest number of the vendors', () => {
    expect([{ model: 'gpt-4o-mini' }, { model: 'gpt-4o-mini-2024-07-18' }, { model: 'house', knownAs: 'gpt-4o-mini' }, { model: 'gpt-4o' }, { model: 'gpt-4o-mini', pictureTokens: 5 }].map(pictureTokensOf)).toEqual([48_200, 48_200, 48_200, 6_500, 5])
  })

  test('a budget counts each picture that goes along, and none for a model that gets the text alone', async () => {
    const place = { connection: 'chat', model: 'made-up-1' }
    const plain = mostInputTokens(request({ messages: [{ role: 'user', text: TEXT }] }), place, null)
    expect(mostInputTokens(withPages(), place, null, 0)).toBe(plain)
    const more = mostInputTokens(withPages(), place, null, 6_500) - plain
    expect(more).toBeGreaterThanOrEqual(13_000)
    expect(more).toBeLessThan(13_500)
    // the price of a call follows: at 3.75 for a million of them, written to the cache of the vendor
    const costOf = async (main: Record<string, unknown>) => {
      const cost = await makeClient(vendors, settingsOf(vendors, { main: { connection: 'chat', model: 'made-up-1', prices: PRICES, ...main } })).client.highestCost(withPages())
      return cost.kind === 'cost' ? Number(cost.usd) : NaN
    }
    expect((await costOf({ sees: true })) - (await costOf({}))).toBeCloseTo((more * 3.75) / 1_000_000, 9)
  })

  test('no text of a person is taken for a picture', () => {
    const said = 'The IBAN DE89370400440532013000 and a path /srv/files/2026/12/28 stay.'
    expect(withoutPictures(said)).toBe(said)
    expect(withoutPictures(`a ${jpeg} b`)).toBe('a … b')
  })
})

test('the made-up vendors refuse what the real ones refuse of a picture', () => {
  const body = (over: Record<string, unknown>, count = 1) => ({ max_tokens: 10, messages: [{ role: 'user', content: Array.from({ length: count }, () => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg, ...over } })) }] })
  expect(vendorRefuses('anthropic', body({}))).toEqual([])
  expect(vendorRefuses('anthropic', body({ media_type: 'image/tiff' }))).toHaveLength(1)
  expect(vendorRefuses('anthropic', body({ data: Buffer.from('no picture').toString('base64') }))).toHaveLength(1)
  expect(vendorRefuses('anthropic', body({}, 21))).toHaveLength(1)
  expect(() => mustBeTaken(withPages())).not.toThrow()
})
