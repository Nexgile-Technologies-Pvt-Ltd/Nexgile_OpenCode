/** The list of models that a maker gives to whoever has a key (BLD-1), in the form of each maker. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { MAKER_IDS, type MakerId } from '@nexgile/agent-spec/model-makers'
import { type MadeUpMakers, madeUpModelsOf, pageOf, startMakers } from '../../testing/made-up-makers.ts'
import { localSecrets } from '../../secrets/local.ts'
import { askMaker, type MakerAnswer, type ModelAtMaker } from '../maker-list.ts'
import { readModelSettings } from '../index.ts'

let makers: MadeUpMakers
beforeAll(async () => {
  makers = await startMakers()
})
afterAll(() => makers.close())
beforeEach(() => {
  makers.onList = undefined
  makers.askedForList.length = 0
  makers.refused.length = 0
})

type Fetch = typeof makers.fetch
function ask(maker: MakerId, { connection, key, fetch = makers.fetch, signal = new AbortController().signal }: { connection?: object; key?: string; fetch?: Fetch; signal?: AbortSignal } = {}): Promise<MakerAnswer> {
  const reading = readModelSettings({ connections: { its: { ...(maker === 'google-gemini' ? { kind: maker } : { kind: 'openai-compatible', maker }), key: { env: 'KEY' }, ...connection } }, areas: {} })
  if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
  return askMaker({ name: 'its', connection: reading.settings.connections.its!, secrets: localSecrets({ KEY: key ?? makers.keyOf(maker) }), fetch, signal, today: '2026-12-31' })
}
const listOf = (answer: MakerAnswer): Extract<MakerAnswer, { kind: 'list' }> => {
  if (answer.kind !== 'list') throw new Error(`${answer.kind}: ${answer.message}`)
  return answer
}
const says = (body: unknown, status = 200) => (makers.onList = () => ({ status, body }))
const inOpenAiForm = (...ids: string[]) => ({ object: 'list', data: ids.map((id) => ({ id, object: 'model', created: 0, owned_by: 'somebody' })) })
const named = ({ models }: { models: ModelAtMaker[] }, name: string): ModelAtMaker | undefined => models.find(({ model }) => model === name)

test.each([...MAKER_IDS])('%s: its list has each of its models once, with the sizes of our own list, and nothing goes beside the key', async (maker) => {
  const { models, isWhole, provesKey } = listOf(await ask(maker))
  const names = models.map(({ model }) => model)
  expect(new Set(names).size).toBe(names.length)
  // Hugging Face names a model once, whoever answers for it
  expect(names.toSorted()).toEqual([...new Set(madeUpModelsOf(maker).map((one) => (maker === 'hugging-face' ? one.split(':')[0]! : one)))].toSorted())
  expect(isWhole).toBe(true)
  expect(provesKey).toBe(!['openrouter', 'hugging-face', 'nvidia-nim'].includes(maker))
  for (const one of models) {
    expect([one.model, one.isKnown]).toEqual([one.model, true])
    if (one.prices !== null) expect(one.source?.day).toMatch(/^2026-/)
  }
  expect(makers.refused).toEqual([])
  expect(makers.askedForList).toEqual([{ maker, key: makers.keyOf(maker) }])
})

test('models that write no texts are counted and not shown, and one that our list knows stays whatever it is called', async () => {
  says(inOpenAiForm('openai/gpt-oss-120b', 'whisper-large-v3', 'text-embedding-9', 'canopylabs/orpheus-v1-english', 'playai-tts', 'rerank-v4', 'something-new'))
  const { models, others } = listOf(await ask('groq'))
  expect(models.map(({ model }) => model)).toEqual(['openai/gpt-oss-120b', 'something-new'])
  expect(others).toBe(5)
  const embeds = listOf(await (makers.onList = undefined, ask('google-gemini')))
  expect(embeds.others).toBe(1)
})

test('a model that nobody knows here has the sizes of its maker, and its price is not known, or the one of the maker', async () => {
  says({ object: 'list', data: [{ id: 'new-since-yesterday', created: 1_798_675_200, context_window: 8192, max_completion_tokens: 4096, active: true }, { id: 'taken-away', active: false }] })
  expect(listOf(await ask('groq')).models).toEqual([
    { model: 'new-since-yesterday', title: null, contextTokens: 8192, maxOutputTokens: 4096, sees: null, tools: null, shape: null, prices: null, source: null, now: null, ends: null, isKnown: false, onlyTries: false },
  ])
  // cents for a hundred million tokens
  says({ data: [{ id: 'grok-9', context_length: 500_000, prompt_text_token_price: 12_500, completion_text_token_price: 25_000, cached_prompt_text_token_price: 2_000 }] })
  expect(named(listOf(await ask('xai')), 'grok-9')).toMatchObject({ prices: null, now: { input: '1.25', output: '2.5', cacheRead: '0.2', cacheWrite: '1.25', above: [] }, contextTokens: 500_000 })
  // for one token
  says({ data: [{ id: 'somebody/new:free', name: 'New (free)', context_length: 1000, architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] }, pricing: { prompt: '0.00000045', completion: '0.0000018' }, supported_parameters: ['tools'], expiration_date: '2027-01-07' }] })
  expect(named(listOf(await ask('openrouter')), 'somebody/new:free')).toMatchObject({ title: 'New (free)', now: { input: '0.45', output: '1.8' }, sees: true, tools: true, shape: false, ends: '2027-01-07', onlyTries: true })
  // for a million
  says([{ id: 'somebody/new', type: 'chat', display_name: 'New', context_length: 1000, pricing: { input: 0.1, output: 0.4 } }, { id: 'its-pictures', type: 'image' }])
  expect(named(listOf(await ask('together')), 'somebody/new')).toMatchObject({ title: 'New', now: { input: '0.1', output: '0.4' } })
})

describe('a price that the maker has changed', () => {
  const grok = (price: number) => ({ data: [{ id: 'grok-4.7', context_length: 500_000, prompt_text_token_price: price, completion_text_token_price: 60_000, cached_prompt_text_token_price: 5_000 }] })
  test('stands beside the one with which this program counts', async () => {
    says(grok(20_000))
    expect(named(listOf(await ask('xai')), 'grok-4.7')).toMatchObject({ prices: { input: '2', output: '6' }, now: null })
    says(grok(30_000))
    expect(named(listOf(await ask('xai')), 'grok-4.7')).toMatchObject({ prices: { input: '2', output: '6' }, now: { input: '3', output: '6' } })
  })
  test('is no change where every model costs more at an address, which no list says', async () => {
    says(grok(20_000))
    expect(named(listOf(await ask('xai', { connection: { address: 'https://us.api.grok.com/v1' } })), 'grok-4.7')).toMatchObject({ prices: { input: '2.2' }, now: null })
  })
})

test('a model that its maker turns off next week says the day, and stands behind those that stay', async () => {
  says({ data: [
    { id: 'mistral-large-latest', name: 'mistral-large-latest', max_context_length: 256_000, capabilities: { completion_chat: true, function_calling: true, vision: true }, deprecation: '2027-01-07T12:00:00Z' },
    { id: 'mistral-small-latest', name: 'mistral-small-latest', max_context_length: 256_000, capabilities: { completion_chat: true, function_calling: true, vision: true }, deprecation: null },
    { id: 'mistral-ocr-latest', name: 'mistral-ocr-latest', capabilities: { completion_chat: false } },
  ] })
  const { models } = listOf(await ask('mistral'))
  expect(models.map(({ model, ends }) => [model, ends])).toEqual([['mistral-small-latest', null], ['mistral-large-latest', '2027-01-07']])
})

test('every page of a long list is read, and one with too many models says that it was cut', async () => {
  const gemini = (many: number) => ({ models: Array.from({ length: many }, (_, at) => ({ name: `models/made-up-${at}`, displayName: `Made up ${at}`, inputTokenLimit: 1000, outputTokenLimit: 100, supportedGenerationMethods: ['generateContent'] })) })
  const inPages = (many: number): Fetch => async (input) => Response.json(pageOf('google-gemini', gemini(many), new URL(String(input)).searchParams))
  const { models, isWhole } = listOf(await ask('google-gemini', { fetch: inPages(2_300) }))
  expect([models.length, isWhole]).toEqual([2_300, true])
  // the newest version stands first
  expect(models[0]!.model).toBe('made-up-2299')
  const cut = listOf(await ask('google-gemini', { fetch: inPages(7_000) }))
  expect([cut.models.length, cut.isWhole]).toEqual([5_000, false])
})

describe('without a list', () => {
  test.each([[404, 'not found'], [405, { error: 'method not allowed' }]] as const)('an answer %d leads to the models that this program knows', async (status, body) => {
    says(body, status)
    const answer = await ask('groq')
    expect(answer).toMatchObject({ kind: 'no_list', message: expect.stringContaining('Groq gives no list of its models at this address.') })
    expect((answer as { models: ModelAtMaker[] }).models.map(({ model }) => model)).toContain('openai/gpt-oss-120b')
  })
  test('neither does a page that is no list, or a kind that has none', async () => {
    const pageOfHotel: Fetch = async () => new Response('<html>Welcome to the hotel</html>', { headers: { 'content-type': 'text/html' } })
    expect(await ask('groq', { fetch: pageOfHotel })).toMatchObject({ kind: 'no_list' })
    says({ hello: 'you' })
    expect(await ask('groq')).toMatchObject({ kind: 'no_list' })
    const reading = readModelSettings({ connections: { its: { kind: 'anthropic', key: { env: 'KEY' } } }, areas: {} })
    if (!reading.ok) throw new Error('wrong')
    const answer = await askMaker({ name: 'its', connection: reading.settings.connections.its!, secrets: localSecrets({ KEY: 'x' }), fetch: makers.fetch, signal: AbortSignal.timeout(1000), today: '2026-12-31' })
    expect(answer).toMatchObject({ kind: 'no_list', message: 'A connection of the kind "anthropic" gives no list of its models here.' })
  })
  test('an empty list is a list', async () => {
    says({ object: 'list', data: [] })
    expect(await ask('groq')).toMatchObject({ kind: 'list', models: [], others: 0 })
  })
})

describe('what goes wrong', () => {
  const wrongKey = 'gsk_somebody-elses-long-key'
  test.each(MAKER_IDS.filter((maker) => !['openrouter', 'hugging-face', 'nvidia-nim'].includes(maker)))('%s does not take the key, and no answer repeats it', async (maker) => {
    const answer = await ask(maker, { key: wrongKey })
    expect(answer).toMatchObject({ kind: 'failed', code: 'not_allowed' })
    expect(JSON.stringify(answer)).not.toContain(wrongKey.slice(4))
  })
  test('its answer is cleaned of the key, also of one that it repeats', async () => {
    says({ error: { message: `The key ${makers.keyOf('groq')} has no right to do this.` } }, 403)
    const answer = await ask('groq')
    expect(answer).toMatchObject({ kind: 'failed', code: 'not_allowed', message: 'Groq does not take the key of the connection "its". The answer was: 403, The key [secret] has no right to do this.' })
  })
  test('a limit, a maker that is away, a broken line and no connection each say so', async () => {
    says({ error: { message: 'Too many requests' } }, 429)
    expect(await ask('groq')).toMatchObject({ kind: 'failed', code: 'rate_limited' })
    says('down', 503)
    expect(await ask('groq')).toMatchObject({ kind: 'failed', code: 'server_error', message: expect.stringContaining('Groq does not answer now.') })
    expect(await ask('groq', { fetch: async () => { throw new Error('ECONNREFUSED http://user:password@proxy') } })).toEqual({ kind: 'failed', code: 'no_connection', message: 'There is no connection to Groq at this address.' })
    const breaks: Fetch = async () => new Response(new ReadableStream({ start: (to) => (to.enqueue(new TextEncoder().encode('{"data":[')), to.error(new Error('reset'))) }))
    expect(await ask('groq', { fetch: breaks })).toMatchObject({ kind: 'failed', code: 'broken_answer' })
    expect(await ask('groq', { signal: AbortSignal.abort() })).toMatchObject({ kind: 'failed', code: 'server_error', message: 'Groq does not answer now. The answer was: none in time' })
  })
  test('the key goes to no other address that the answer names', async () => {
    const asked: string[] = []
    const leadsAway: Fetch = async (input, init) => {
      asked.push(String(input))
      expect(init?.redirect).toBe('manual')
      return new Response(null, { status: 302, headers: { location: 'https://somewhere.example/models' } })
    }
    expect(await ask('groq', { fetch: leadsAway })).toMatchObject({ kind: 'failed', code: 'bad_request', message: expect.stringContaining('302, another address: https://somewhere.example/models') })
    expect(asked).toEqual(['https://api.groq.com/openai/v1/models'])
  })
  test('a list with strange parts has the ones that can be read', async () => {
    says({ data: [null, 'text', 7, {}, { id: '' }, { id: 5 }, { id: 'good', context_window: '8192', created: 'yesterday' }, { id: 'good' }, { id: 'x'.repeat(3000) }, { id: '<b>größer 🙂</b>', context_window: -4 }] })
    const { models } = listOf(await ask('groq'))
    expect(models.map(({ model, contextTokens }) => [model, contextTokens])).toEqual([['good', null], ['5', null], ['<b>größer 🙂</b>', null]])
    says({ data: [{ id: 'a/b', pricing: null }, { id: 'c/d', pricing: { prompt: 'free', completion: {} }, architecture: 'none', supported_parameters: 'all' }, { id: 'e|f g', pricing: { prompt: '1', completion: '1' } }] })
    expect((await ask('openrouter')).kind).toBe('list')
  })
})

test('a server of ones own needs no key and no maker, and says its sizes in its own words', async () => {
  const asked: Array<string | null> = []
  const own: Fetch = async (input, init) => {
    asked.push(`${String(input)} ${new Headers(init?.headers).get('authorization')}`)
    return Response.json({ object: 'list', data: [{ id: 'our-model', object: 'model', max_model_len: 32_768 }] })
  }
  const reading = readModelSettings({ connections: { its: { kind: 'openai-compatible', address: 'http://models.internal:8000/v1/', key: 'none' } }, areas: {} })
  if (!reading.ok) throw new Error('wrong')
  const answer = await askMaker({ name: 'its', connection: reading.settings.connections.its!, secrets: localSecrets({}), fetch: own, signal: AbortSignal.timeout(1000), today: '2026-12-31' })
  expect(answer).toMatchObject({ kind: 'list', provesKey: false, models: [{ model: 'our-model', contextTokens: 32_768 }] })
  expect(asked).toEqual(['http://models.internal:8000/v1/models null'])
})
