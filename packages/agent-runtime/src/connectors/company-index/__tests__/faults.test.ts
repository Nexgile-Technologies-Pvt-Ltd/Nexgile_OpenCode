/** What a store does wrong on its line, and what whoever asked hears of it: a sentence without a value, in time, and the next question works again. */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { type IndexFake, PROJECT, startArango, startAzure, startLucene, startMilvus, startMongo, startNeptune, startPinecone, startQdrant, startRagEngine, startVertexAiSearch, startWeaviate } from '../../../../../../infra/dev/fake-indexes/index.ts'
import { type IndexPlace, StoreProblem } from '../../../search/stores/index.ts'
import { type Around, CompanyIndexLines, type CompanyIndexSettings, IndexAway, type StoreName } from '../index.ts'
import { handbook, question } from './handbook.ts'
import { mongodb, type Owner, OWNERS } from './owners.ts'

const SIZE = 8
const parts = handbook(12, SIZE)
const WORD = 'marzipan'
const around = (more: Partial<Around> = {}): Around => ({ areaId: 'support', connection: 'index-handbook', timeoutMs: 5_000, ...more })
const caught = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'it went well', (error: unknown) => error)
const linesTo = (settings: Partial<CompanyIndexSettings>, secret: () => string | null, more: Partial<ConstructorParameters<typeof CompanyIndexLines>[0]> = {}): CompanyIndexLines =>
  new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'handbook', use: 'read', ...settings } as CompanyIndexSettings, secret: secret() }), ...more })
const look = async (lines: CompanyIndexLines, store: StoreName, { index, fields }: Pick<IndexPlace, 'index' | 'fields'>): Promise<IndexPlace> => ({ index, fields, also: [], look: await lines.with(store, around(), (one, line, signal) => one.look(line, index, signal)) })
const near = (lines: CompanyIndexLines, store: StoreName, place: IndexPlace, more: Partial<Around> = {}) => lines.with(store, around(more), (one, line, signal) => (place.fields.vector === undefined ? one.byQuestion!(line, place, { question: WORD, most: 3, filter: null, signal }) : one.byMeaning(line, place, { vector: question(SIZE), most: 3, filter: null, signal })))

const KEY = 'made-up-key-for-faults'
type Fake = Pick<IndexFake, 'url' | 'order' | 'settle' | 'close'>
const HTTP: Array<{ store: StoreName; start(): Promise<Fake & { /** Takes this from now on. */ signIn?: IndexFake['signIn']; /** For a sign-in with more than one word. */ given?: { secret: string; headers: Owner['headers'] }; /** Where not a request but the service itself puts it there. */ fill?(): Pick<IndexPlace, 'index' | 'fields'> }>; settings: Partial<CompanyIndexSettings>; secret: string; headers: Owner['headers'] }> = [
  { store: 'azure-ai-search', start: () => startAzure({ key: KEY }), settings: { sign_in: 'key' }, secret: KEY, headers: { 'api-key': KEY } },
  { store: 'qdrant', start: () => startQdrant({ key: KEY }), settings: { sign_in: 'key' }, secret: KEY, headers: { 'api-key': KEY } },
  { store: 'opensearch', start: () => startLucene('opensearch', { authorization: `Basic ${btoa(`reader:${KEY}`)}` }), settings: { sign_in: 'password', user: 'reader' }, secret: KEY, headers: { authorization: `Basic ${btoa(`reader:${KEY}`)}` } },
  { store: 'elasticsearch', start: () => startLucene('elasticsearch', { authorization: `ApiKey ${KEY}` }), settings: { sign_in: 'key' }, secret: KEY, headers: { authorization: `ApiKey ${KEY}` } },
  { store: 'weaviate', start: () => startWeaviate({ key: KEY }), settings: { sign_in: 'key' }, secret: KEY, headers: { authorization: `Bearer ${KEY}` } },
  { store: 'milvus', start: () => startMilvus({ password: KEY }), settings: { sign_in: 'password', user: 'reader' }, secret: KEY, headers: { authorization: `Bearer reader:${KEY}` } },
  { store: 'pinecone', start: () => startPinecone({ key: KEY, size: SIZE }), settings: { sign_in: 'key' }, secret: KEY, headers: { 'api-key': KEY } },
  { store: 'arangodb', start: () => startArango({ authorization: `Basic ${btoa(`reader:${KEY}`)}` }), settings: { sign_in: 'password', user: 'reader', database: 'handbooks' }, secret: KEY, headers: { authorization: `Basic ${btoa(`reader:${KEY}`)}` } },
  {
    store: 'vertex-ai-search', settings: { sign_in: 'key', project: PROJECT, region: 'eu' }, secret: '', headers: {},
    async start() {
      const fake = await startVertexAiSearch()
      return { ...fake, given: { secret: fake.keyFile(), headers: fake.signedIn() } }
    },
  },
  {
    store: 'rag-engine', settings: { sign_in: 'key', project: PROJECT, region: 'europe-west3' }, secret: '', headers: {},
    async start() {
      const fake = await startRagEngine()
      const fill = () => {
        const index = fake.corpus({ displayName: 'faults' })
        for (const { title, address, text } of parts) fake.bring(index, { title, uri: address, pages: [text] })
        return { index, fields: { text: '(text)', title: '(title)' } }
      }
      return { ...fake, given: { secret: fake.keyFile(), headers: {} }, fill }
    },
  },
  {
    store: 'neptune-analytics', start: () => startNeptune('neptune-analytics'), settings: { sign_in: { aws: { service: 'neptune-graph', region: 'eu-central-1' } } },
    secret: JSON.stringify({ access_key_id: 'MADEUPACCESSKEYID001', secret_access_key: KEY }), headers: {},
  },
]

for (const { store, start, settings, ...usual } of HTTP) {
  describe(`${store}: faults`, async () => {
    const fake = await start()
    const { secret, headers } = fake.given ?? usual
    let given = secret
    const lines = linesTo({ store, url: fake.url, ...settings }, () => given)
    const place = await look(lines, store, fake.fill?.() ?? await OWNERS[store]!({ url: fake.url, headers }, { name: 'faults', parts, size: SIZE, element: 'float32' }))
    afterEach(() => fake.settle())
    afterAll(() => fake.close())
    const isClean = (error: unknown): IndexAway => {
      expect(error).toBeInstanceOf(IndexAway)
      const { message } = error as IndexAway
      for (const never of [KEY, WORD, 'ordered', 'index-handbook', '127.0.0.1', 'undefined']) expect(message).not.toContain(never)
      expect(message).toMatch(/^[A-Z].*\.$/s)
      return error as IndexAway
    }

    test('too many questions, away, and broken: each passes, and the next question works', async () => {
      for (const [fault, codes] of [['too_many', ['too_many_calls', 'timeout']], ['unavailable', ['system_away']], ['broken', ['server_error']]] as const) {
        fake.order({ fault, times: 50 })
        const error = isClean(await caught(near(lines, store, place, { timeoutMs: 1_500 })))
        // where it says for how long it wants to be left alone, that can be longer than the question may take
        expect(codes as readonly string[]).toContain(error.code)
        expect(error.mayPass).toBe(true)
        fake.settle()
        expect(await near(lines, store, place)).toHaveLength(3)
      }
    }, 30_000)

    test('half of an answer, a line that breaks, and no answer at all', async () => {
      fake.order({ fault: 'lost_page', times: 50 })
      expect(isClean(await caught(near(lines, store, place))).message).toContain('no JSON')
      fake.settle()
      fake.order({ fault: 'lost_answer', times: 50 })
      expect(isClean(await caught(near(lines, store, place, { timeoutMs: 1_000 }))).mayPass).toBe(true)
      fake.settle()
      fake.order({ fault: 'no_answer', times: 50 })
      const from = performance.now()
      const late = isClean(await caught(near(lines, store, place, { timeoutMs: 400 })))
      expect(late.code).toBe('timeout')
      expect(performance.now() - from).toBeLessThan(1_500)
      const stop = new AbortController()
      setTimeout(() => stop.abort(), 50)
      const stopped = await caught(near(lines, store, place, { signal: stop.signal }))
      expect(stopped).toBeInstanceOf(Error)
      fake.settle()
      expect(await near(lines, store, place)).toHaveLength(3)
    }, 30_000)

    test('a key that somebody has changed there: a sentence, and with the new one in the vault the next question works', async () => {
      if (!fake.signIn || store === 'neptune-analytics') return
      const other = 'another-made-up-key'
      fake.signIn(Object.values(headers)[0]!.startsWith('Basic ') ? `Basic ${btoa(`reader:${other}`)}` : Object.values(headers)[0]!.replace(KEY, other))
      const error = isClean(await caught(near(lines, store, place)))
      expect([error.code, error.mayPass]).toEqual(['sign_in_needed', false])
      given = other
      expect(await near(lines, store, place)).toHaveLength(3)
    })

    test('the index has gone', async () => {
      const error = await caught(near(lines, store, { ...place, index: 'Gone' }))
      // two of them do not know the difference between "not there" and "nothing in it"
      if (store === 'pinecone' || store === 'neptune-analytics') return expect(error).toBe('it went well')
      expect(error instanceof StoreProblem && error.code).toBe('no_index')
    })
  })
}

/** These two make an index themselves as soon as something is written: under its name, but not for vectors. */
describe.each(['opensearch', 'elasticsearch'] as const)('%s: an index that it made by itself', (store) => {
  test('gets no part of a base', async () => {
    const authorization = `Basic ${btoa(`reader:${KEY}`)}`
    const fake = await startLucene(store, { authorization })
    try {
      const headers = { authorization, 'content-type': 'application/x-ndjson' }
      const theirs = await fetch(`${fake.url}/nexgile_handbook/_bulk`, { method: 'POST', headers, body: `${JSON.stringify({ index: { _id: 'a' } })}\n${JSON.stringify({ title: 'written after the index had gone' })}\n` })
      expect(theirs.ok).toBe(true)
      const lines = linesTo({ store, url: fake.url, sign_in: 'password', user: 'reader', use: 'write' }, () => KEY)
      const put = lines.with(store, around({ mayWrite: true }), (one, line, signal) => one.own!.put(line, 'nexgile_handbook', [{ id: 'b', document: 'b', number: 0, vector: question(SIZE), since: 1, until: 2, readers: ['*'] }], signal))
      expect(await caught(put)).toMatchObject({ code: 'no_index', message: expect.stringContaining('for vectors any more') })
      lines.close()
    } finally {
      await fake.close()
    }
  })
})

describe('mongodb-atlas: faults', async () => {
  const fake = await startMongo({ password: KEY })
  let given = KEY
  const settings: Partial<CompanyIndexSettings> = { store: 'mongodb-atlas', sign_in: 'password', host: '127.0.0.1', port: fake.port, user: 'reader', database: 'handbooks', tls: 'off' }
  const lines = linesTo(settings, () => given)
  const filled = await mongodb(`mongodb://reader:${KEY}@127.0.0.1:${fake.port}/?directConnection=true`, { name: 'faults', parts, size: SIZE, element: 'float32' })
  const place = await look(lines, 'mongodb-atlas', filled)
  afterAll(async () => {
    lines.close()
    await fake.close()
  })
  const away = async (more?: Partial<Around>): Promise<[string, boolean]> => {
    const error = await caught(near(lines, 'mongodb-atlas', place, more))
    expect(error).toBeInstanceOf(IndexAway)
    for (const never of [KEY, 'ordered', '127.0.0.1']) expect((error as IndexAway).message).not.toContain(never)
    return [(error as IndexAway).code, (error as IndexAway).mayPass]
  }

  test('it ends a question that took too long, breaks the line, or says nothing', async () => {
    fake.fail({ code: 50, codeName: 'MaxTimeMSExpired' })
    expect(await away()).toEqual(['timeout', true])
    // the program that searches starts again, and the server has no line to it yet. Another one stops
    for (const [code, codeName] of [[90, 'CallbackCanceled'], [91, 'ShutdownInProgress']] as const) {
      fake.fail({ code, codeName })
      expect(await away()).toEqual(['not_reachable', true])
    }
    fake.fail('cut')
    expect(await away()).toEqual(['not_reachable', true])
    // the next question waits until the driver has looked whether it is there again
    expect(await near(lines, 'mongodb-atlas', place)).toHaveLength(3)
    fake.fail('silent')
    expect(await away({ timeoutMs: 300 })).toEqual(['timeout', true])
    expect(await near(lines, 'mongodb-atlas', place)).toHaveLength(3)
  })
  test('an index of ours that is still being made finds nothing yet, and what is wrong with a question is said', async () => {
    fake.makingMs = 400
    const own = linesTo({ ...settings, use: 'write' }, () => given)
    try {
      const vector = Float32Array.from({ length: SIZE }, (_, at) => (at === 0 ? 1 : 0))
      const asks = (index: string, one = vector) => own.with('mongodb-atlas', around({ mayWrite: true }), (store, line, signal) => store.own!.near(line, index, { vector: one, most: 5, version: 1, readers: null, documents: null, signal }))
      await own.with('mongodb-atlas', around({ mayWrite: true }), async (store, line, signal) => {
        await store.own!.make(line, 'nexgile_new', SIZE, signal)
        await store.own!.put(line, 'nexgile_new', [{ id: '00000000-0000-5000-8000-000000000001', document: 'one', number: 0, since: 1, until: 9, readers: [], vector }], signal)
      })
      expect(await asks('nexgile_new')).toEqual([])
      await Bun.sleep(450)
      expect(await asks('nexgile_new')).toEqual([expect.objectContaining({ document: 'one' })])
      expect(await caught(asks('nexgile_new', new Float32Array(SIZE + 1)))).toMatchObject({ code: 'strange' })
      expect(await caught(asks('nexgile_nobody'))).toMatchObject({ code: 'no_index' })
    } finally {
      fake.makingMs = 0
      own.close()
    }
  })
  test('another password', async () => {
    given = 'not-the-password'
    expect(await away()).toEqual(['sign_in_needed', false])
    given = KEY
    expect(await near(lines, 'mongodb-atlas', place)).toHaveLength(3)
  })
  test('nobody is there', async () => {
    const nobody = linesTo({ ...settings, port: 9 }, () => KEY)
    const error = await caught(near(nobody, 'mongodb-atlas', place, { timeoutMs: 600 }))
    expect(error instanceof IndexAway && error.mayPass).toBe(true)
    nobody.close()
  })
})

describe('the identity of the machine', () => {
  test('its token is asked for once, and again when the store does not take it any more', async () => {
    let made = 0
    const asked: URL[] = []
    const machine = createServer((request, response) => {
      asked.push(new URL(request.url!, 'http://machine'))
      response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ access_token: `made-up-token-${++made}`, expires_in: '86399', token_type: 'Bearer' }))
    })
    await new Promise<void>((resolve) => machine.listen(0, '127.0.0.1', resolve))
    const fake = await startAzure({ bearer: 'made-up-token-1' })
    const lines = linesTo({ store: 'azure-ai-search', url: fake.url, sign_in: { machine: { identity: 'the-client-id' } } }, () => null, { machineAddress: `http://127.0.0.1:${(machine.address() as AddressInfo).port}` })
    try {
      const filled = await OWNERS['azure-ai-search']!({ url: fake.url, headers: { authorization: 'Bearer made-up-token-1' } }, { name: 'machine', parts, size: SIZE, element: 'float32' })
      const place = await look(lines, 'azure-ai-search', filled)
      await Promise.all([1, 2, 3].map(() => near(lines, 'azure-ai-search', place)))
      expect(made).toBe(1)
      expect(asked[0]!.searchParams.get('resource')).toBe('https://search.azure.com')
      expect(asked[0]!.searchParams.get('client_id')).toBe('the-client-id')
      fake.signIn('Bearer made-up-token-2')
      expect(await near(lines, 'azure-ai-search', place)).toHaveLength(3)
      expect(made).toBe(2)
      // the third one is refused, too: then it is said, and not asked for ever
      fake.signIn('Bearer nobody-has-this')
      const error = await caught(near(lines, 'azure-ai-search', place))
      expect(error instanceof IndexAway && error.code).toBe('sign_in_needed')
      expect(made).toBeLessThanOrEqual(4)
    } finally {
      machine.close()
      await fake.close()
    }
  })
})
