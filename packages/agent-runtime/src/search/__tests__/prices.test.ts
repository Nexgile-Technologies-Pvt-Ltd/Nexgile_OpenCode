/** What the two models of a search cost (#2215): today's lists, the customer's own price first, and the numbers that the vendors themselves say. */
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import { systemClock } from '../../clock/index.ts'
import type { Fetch } from '../../http/index.ts'
import type { CountedCall } from '../../models/by-account.ts'
import { type ConnectionSettings, readModelSettings } from '../../models/index.ts'
import { localSecrets } from '../../secrets/local.ts'
import { type EmbeddingVendors, startEmbeddingVendors } from '../../testing/index.ts'
import { createVectorModels } from '../index.ts'
import { costOfSearch, lettersOf, listedSearchPrices, pricesOfSearch, searchesOf } from '../prices.ts'

const bedrock = (region: string) => ({ kind: 'amazon-bedrock', region }) as ConnectionSettings
const openai = { kind: 'openai-compatible', address: 'https://api.openai.com/v1' } as ConnectionSettings
const azure = { kind: 'azure-openai', address: 'https://made-up.openai.azure.com' } as ConnectionSettings
const google = { kind: 'google-vertex', location: 'europe-west4' } as ConnectionSettings

test.each<[string, ConnectionSettings, { model: string; knownAs?: string }, object | null]>([
  ['OpenAI', openai, { model: 'text-embedding-3-large' }, { input: '0.13' }],
  ['a server that only speaks like OpenAI', { ...openai, address: 'https://models.example.test/v1' } as ConnectionSettings, { model: 'text-embedding-3-large' }, null],
  ['Azure, by the name of the model', azure, { model: 'our-vectors', knownAs: 'text-embedding-3-small' }, { input: '0.02' }],
  ['Azure, when nobody has said which model it is', azure, { model: 'our-vectors' }, null],
  ['Google', google, { model: 'gemini-embedding-001' }, { input: '0.15' }],
  ['an older one of Google, by letters', google, { model: 'text-multilingual-embedding-002' }, { input: '0', letters: '0.025' }],
  ['Titan in the US', bedrock('us-east-1'), { model: 'amazon.titan-embed-text-v2:0' }, { input: '0.02' }],
  ['Titan in Frankfurt, ten times as much', bedrock('eu-central-1'), { model: 'amazon.titan-embed-text-v2:0' }, { input: '0.2' }],
  ['Titan where nobody has read its price', bedrock('made-up-1'), { model: 'amazon.titan-embed-text-v2:0' }, null],
  ['Cohere through a profile', bedrock('eu-central-1'), { model: 'eu.cohere.embed-v4:0' }, { input: '0.12' }],
  ['a model that sorts', bedrock('eu-central-1'), { model: 'cohere.rerank-v3-5:0' }, { input: '0', searches: '2' }],
  ['a name that every object has', openai, { model: 'constructor' }, null],
])('the list: %s', (_name, connection, choice, expected) => {
  const listed = listedSearchPrices(connection, choice)
  if (expected === null) expect(listed).toBeNull()
  else expect(listed).toMatchObject({ searches: null, from: 'list', ...expected })
})

test('the price of the customer comes first, and the page says both', () => {
  const choice = { model: 'cohere.rerank-v3-5:0', prices: { input: '0', output: '0', cacheRead: '0', cacheWrite: '0', searches: '1.5' } }
  expect(pricesOfSearch(bedrock('eu-central-1'), choice as never)).toEqual({
    prices: { input: '0', searches: '1.5', from: 'settings' }, listed: { input: '0', searches: '2', from: 'list' }, source: { day: '2027-01-02', page: 'https://aws.amazon.com/bedrock/pricing/' },
  })
})

test('a call costs what it has read, in tokens or in letters, or what its searches cost', () => {
  expect(costOfSearch({ input: '0.13', searches: null, from: 'list' }, { tokens: 1_000_000 })).toBe('0.13')
  expect(costOfSearch({ input: '0.02', searches: null, from: 'list' }, { tokens: 7 })).toBe('0.00000014')
  expect(costOfSearch({ input: '0', letters: '0.025', searches: null, from: 'list' }, { tokens: 300, letters: 1_000_000 })).toBe('0.025')
  expect(costOfSearch({ input: '0', searches: '2', from: 'list' }, { tokens: 9_000, searches: 3 })).toBe('0.006')
  expect(costOfSearch(null, { tokens: 1 })).toBeNull()
  expect(lettersOf(['Grüße an\n Zoë 👋', ''])).toBe(11)
})

test('how many searches a question is when nobody says it', () => {
  expect(searchesOf('Where?', ['short'])).toBe(1)
  expect(searchesOf('Where?', Array(100).fill('short'))).toBe(1)
  expect(searchesOf('Where?', Array(101).fill('short'))).toBe(2)
  // each of them has more than 500 tokens, so it counts as two
  expect(searchesOf('Where?', Array(60).fill('a'.repeat(1_600)))).toBe(2)
})

describe('against made-up vendors', () => {
  let vendors: EmbeddingVendors
  beforeAll(() => {
    vendors = startEmbeddingVendors()
  })
  afterAll(() => vendors.close())
  beforeEach(() => vendors.reset())
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } })
  const never = new AbortController().signal

  function modelsWith(roles: Record<string, Record<string, unknown>>) {
    const { address } = vendors
    const key = { env: 'KEY' }
    const connections = {
      openai: { kind: 'openai-compatible', address: `${address}/v1`, key },
      azure: { kind: 'azure-openai', address, key },
      vertex: { kind: 'google-vertex', project: 'made-up', location: 'europe-west4', address, access: { serviceAccount: { env: 'GOOGLE' } } },
      bedrock: { kind: 'amazon-bedrock', region: 'eu-central-1', address, access: { key } },
    }
    const reading = readModelSettings({ connections, areas: { finance: roles } })
    if (!reading.ok) throw new Error(JSON.stringify(reading.problems))
    const { settings } = reading
    const counted: CountedCall[] = []
    const env = { KEY: 'made-up-key', GOOGLE: JSON.stringify({ client_email: 'runtime@example.test', private_key_id: 'x', private_key: privateKey, token_uri: `${address}/token` }) }
    const models = createVectorModels({
      connectionsOf: () => settings.connections, choiceOf: (area) => settings.areas[area]?.embedding, sortingChoiceOf: (area) => settings.areas[area]?.['search-sorting'], secrets: localSecrets(env),
      network: { fetch: fetch as Fetch } as never, clock: systemClock, counts: (call) => void counted.push(call),
    })
    return { models, counted }
  }

  test.each([
    ['openai', 'text-embedding-3-large', 14, null, false],
    ['azure', 'text-embedding-3-large', 14, '0.00000182', false],
    ['vertex', 'gemini-embedding-001', 12, null, false],
    ['bedrock', 'amazon.titan-embed-text-v2:0', 16, '0.0000032', false],
  ] as const)('%s: the numbers that it says are counted, for texts and for a question', async (connection, model, tokens, costUsd, isEstimated) => {
    const { models, counted } = modelsWith({ embedding: { connection, model } })
    const its = models.of('finance')!.model
    const texts = [{ heading: '', text: 'One' }, { heading: 'Two', text: 'two' }]
    for (let from = 0; from < texts.length; from += its.atOnce) await its.passages(texts.slice(from, from + its.atOnce), never)
    expect(vendors.refused).toEqual([])
    const sum = counted.reduce((all, { usage }) => all + usage!.input, 0)
    if (tokens !== null) expect(sum).toBe(tokens)
    else expect(sum).toBeGreaterThan(0)
    for (const one of counted) expect(one).toMatchObject({ areaId: 'finance', connection, model, usage: { output: 0, cacheRead: 0, cacheWrite: 0 } })
    if (isEstimated !== null) expect(counted.every(({ usage }) => usage!.estimated === isEstimated)).toBe(true)
    if (costUsd !== null) expect(counted.reduce((all, one) => all + Number(one.costUsd), 0)).toBeCloseTo(Number(costUsd), 12)
    const before = counted.length
    await models.of('finance')!.model.question('Where?', never)
    expect(counted.length).toBe(before + 1)
  })

  test('without a price the call counts, and says that nobody knows what it cost', async () => {
    const { models, counted } = modelsWith({ embedding: { connection: 'openai', model: 'text-embedding-3-large' } })
    await models.of('finance')!.model.question('Where?', never)
    expect(counted).toMatchObject([{ costUsd: null, usage: { input: 7 } }])
    const own = modelsWith({ embedding: { connection: 'openai', model: 'text-embedding-3-large', prices: { input: '0.5', output: '0', cacheRead: '0', cacheWrite: '0' } } })
    await own.models.of('finance')!.model.question('Where?', never)
    expect(own.counted).toMatchObject([{ costUsd: '0.0000035' }])
  })

  test('a model that sorts costs its searches, and one that is paid by what it reads its tokens', async () => {
    const bySearch = modelsWith({ 'search-sorting': { connection: 'bedrock', model: 'cohere.rerank-v3-5:0' } })
    await bySearch.models.sorting('finance')!.scores('Where?', ['one', 'two'], never)
    expect(vendors.refused).toEqual([])
    expect(bySearch.counted).toMatchObject([{ searches: 1, costUsd: '0.002', usage: { input: 0, estimated: false } }])
    const byTokens = modelsWith({ 'search-sorting': { connection: 'openai', model: 'made-up-sorter', prices: { input: '1', output: '0', cacheRead: '0', cacheWrite: '0' } } })
    await byTokens.models.sorting('finance')!.scores('Where?', ['one', 'two'], never)
    expect(byTokens.counted).toMatchObject([{ searches: 1, costUsd: '0.000007', usage: { input: 7, estimated: false } }])
  })

  test('a refused call is not counted', async () => {
    const { models, counted } = modelsWith({ embedding: { connection: 'openai', model: 'text-embedding-3-large' } })
    vendors.plan(Response.json({ error: {} }, { status: 429 }))
    await models.of('finance')!.model.question('Where?', never).catch(() => null)
    expect(counted).toEqual([])
  })
})
