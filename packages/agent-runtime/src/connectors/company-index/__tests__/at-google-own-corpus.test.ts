/** A corpus of our own in the RAG Engine (KNW-1): what goes there, what comes back, and what happens when Google says no in the middle of it. Against the made-up service. */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { PROJECT, type RagFake, startRagEngine } from '../../../../../../infra/dev/fake-indexes/index.ts'
import { systemClock } from '../../../clock/index.ts'
import { type FilesWork, tryOwnIndex } from '../../../search/index.ts'
import { modelFor } from '../../../search/stores/rag-engine-own.ts'
import { StoreProblem } from '../../../search/stores/index.ts'
import { CompanyIndexLines, type CompanyIndexSettings, IndexAway } from '../index.ts'

const STORE = 'rag-engine'
const signal = new AbortController().signal
const caught = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'it went well', (error: unknown) => error)
let fake: RagFake
let lines: CompanyIndexLines
const linesWith = (secret: string) => new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'write', store: STORE, sign_in: 'key', url: fake.url, project: PROJECT, region: 'europe-west3' } as CompanyIndexSettings, secret }) })
const files = <T>({ timeoutMs, mayWrite }: { timeoutMs: number; signal?: AbortSignal; mayWrite?: true }, work: FilesWork<T>, by = lines): Promise<T> => by.with(STORE, { areaId: 'support', connection: 'index-help', timeoutMs, ...(mayWrite && { mayWrite }) }, (one, line, ends) => work(one.ownFiles!, line, ends))
const writes = <T>(work: FilesWork<T>) => files({ timeoutMs: 10_000, mayWrite: true }, work)
const sent = (from: number) => fake.calls.slice(from).map(({ method, path }) => `${method} ${path.replace(/\d{10,}/g, 'n').replace(/^.*locations\/europe-west3\//, '').split('?')[0]!}`)

beforeAll(async () => {
  fake = await startRagEngine()
  lines = linesWith(fake.keyFile())
})
afterEach(() => fake.settle())
afterAll(async () => {
  lines.close()
  await fake.close()
})

describe('a corpus of ours', () => {
  test('is made with a model of Google, takes a file as it is, finds a piece of it with the name of the file, and goes with all that is in it', async () => {
    const id = await writes((own, line, ends) => own.make(line, 'nexgile-support-help-1', 'google-vertex/text-embedding-005@768', ends))
    expect(id).toMatch(/^\d+$/)
    const about = (await (await fetch(`${fake.url}/v1beta1/projects/${PROJECT}/locations/europe-west3/ragCorpora/${id}`, { headers: fake.signedIn() })).json()) as { vectorDbConfig: { ragEmbeddingModelConfig: { vertexPredictionEndpoint: { endpoint: string } } } }
    expect(about.vectorDbConfig.ragEmbeddingModelConfig.vertexPredictionEndpoint.endpoint).toEndWith('/publishers/google/models/text-embedding-005')
    const text = 'Reisen\n\n[#1] Der Hund "Minka" fährt für 5 € mit.\r\n--nexgile\r\n\n[#2] 猫は三日で来る。'
    const file = await writes((own, line, ends) => own.put(line, id, { name: 'document-1', text }, ends))
    const other = await writes((own, line, ends) => own.put(line, id, { name: 'document-2', text: 'Another one' }, ends))
    expect(fake.filesOf(id)).toEqual([{ id: file!, title: 'document-1', text: text.trimEnd() }, { id: other!, title: 'document-2', text: 'Another one' }])
    expect(await files({ timeoutMs: 5_000 }, (own, line, ends) => own.near(line, id, { question: 'Hund', most: 1, signal: ends }))).toEqual([{ name: 'document-1', text: text.trimEnd() }])
    expect(await files({ timeoutMs: 5_000 }, (own, line, ends) => own.count(line, id, ends))).toBe(2)
    expect(await files({ timeoutMs: 5_000 }, (own, line, ends) => own.some(line, id, null, ends))).toEqual({ files: [file!, other!], after: null })
    for (let twice = 0; twice < 2; twice++) await writes((own, line, ends) => own.remove(line, id, file!, ends))
    // Google does it in a moment, and nobody waits for that
    await Bun.sleep(100)
    expect(fake.filesOf(id).map(({ title }) => title)).toEqual(['document-2'])
    for (let twice = 0; twice < 2; twice++) await writes((own, line, ends) => own.drop(line, 'nexgile-support-help-1', ends))
    expect(fake.corpora()).toEqual([])
  })

  test('with the model of the base where Google has it for a corpus, and else one that knows other languages', () => {
    expect(['google-vertex/text-embedding-004@768', 'vectors:text-embedding-005', 'gemini-embedding-001', 'text-embedding-0055', ''].map(modelFor)).toEqual(['text-embedding-004', 'text-embedding-005', 'text-multilingual-embedding-002', 'text-multilingual-embedding-002', 'text-multilingual-embedding-002'])
  })

  test('that was begun before a stop is found by its name, and two with one name are never made', async () => {
    const id = await writes((own, line, ends) => own.make(line, 'nexgile-again', '', ends))
    expect(await writes((own, line, ends) => own.make(line, 'nexgile-again', '', ends, true))).toBe(id)
    expect(fake.corpora()).toHaveLength(1)
    // the line breaks after Google has made it: nothing asks for a second one by itself
    fake.order({ fault: 'lost_answer', times: 1 })
    const before = fake.calls.length
    const error = await caught(writes((own, line, ends) => own.make(line, 'nexgile-broken', '', ends)))
    expect(error).toBeInstanceOf(IndexAway)
    expect(sent(before).filter((one) => one === 'POST ragCorpora')).toHaveLength(1)
    for (const name of ['nexgile-again', 'nexgile-broken']) await writes((own, line, ends) => own.drop(line, name, ends))
    expect(fake.corpora()).toEqual([])
  })

  test('gets a file once, also when nobody hears whether it came through', async () => {
    const id = await writes((own, line, ends) => own.make(line, 'nexgile-once', '', ends))
    for (const fault of ['lost_answer', 'unavailable'] as const) {
      const before = fake.calls.length
      fake.order({ fault, times: 5 })
      const error = await caught(writes((own, line, ends) => own.put(line, id, { name: 'document-1', text: 'One' }, ends)))
      fake.settle()
      expect([fault, error instanceof IndexAway && error.mayPass, sent(before).filter((one) => one.includes('upload')).length]).toEqual([fault, true, 1])
    }
    await writes((own, line, ends) => own.drop(line, 'nexgile-once', ends))
  })

  test('says of a file that Google could not take whether another try makes sense', async () => {
    const id = await writes((own, line, ends) => own.make(line, 'nexgile-not-taken', '', ends))
    fake.cannotRead = 1
    const error = (await caught(writes((own, line, ends) => own.put(line, id, { name: 'document-1', text: 'One' }, ends)))) as IndexAway
    expect([error.code, error.mayPass, error.message]).toEqual(['not_taken', true, 'RAG Engine could not take a document. It gets it once more.'])
    expect(await writes((own, line, ends) => own.put(line, id, { name: 'document-1', text: 'One' }, ends))).toMatch(/^\d+$/)
    await writes((own, line, ends) => own.drop(line, 'nexgile-not-taken', ends))
  })

  test('is never touched on a line that only reads, and an account that only reads hears which role it needs', async () => {
    const id = await writes((own, line, ends) => own.make(line, 'nexgile-rights', '', ends))
    const file = await writes((own, line, ends) => own.put(line, id, { name: 'document-1', text: 'One' }, ends))
    const asked: Array<FilesWork<unknown>> = [(own, line, ends) => own.make(line, 'nexgile-no', '', ends), (own, line, ends) => own.put(line, id, { name: 'x', text: 'x' }, ends), (own, line, ends) => own.remove(line, id, file!, ends), (own, line, ends) => own.drop(line, 'nexgile-rights', ends)]
    for (const work of asked) {
      const error = await caught(files({ timeoutMs: 5_000 }, work))
      expect(error instanceof StoreProblem && error.code).toBe('read_only')
      const viewer = linesWith(fake.keyFile('reads@example.test', 'viewer'))
      expect(((await caught(files({ timeoutMs: 5_000, mayWrite: true }, work, viewer))) as Error).message).toContain('"Agent Platform User"')
      viewer.close()
    }
    expect([fake.corpora().length, fake.filesOf(id).length]).toEqual([1, 1])
    await writes((own, line, ends) => own.drop(line, 'nexgile-rights', ends))
  })
})

describe('the test before a base may keep its documents there', () => {
  const tried = () => tryOwnIndex({ title: 'RAG Engine', names: { begins: 'nexgile', between: '-' }, texts: true, run: () => Promise.reject(new Error('It keeps whole files.')), files }, { area: 'support', size: 384, model: 'made-up', clock: systemClock, signal })
  test('makes a small corpus, finds each of its texts, takes one out, and leaves nothing', async () => {
    const { name, foundAfterMs } = await tried()
    expect(name).toMatch(/^nexgile-support-test-[a-z0-9]{10}$/)
    expect(foundAfterMs).toBeGreaterThanOrEqual(0)
    expect(fake.corpora()).toEqual([])
  })
  test('says what went wrong, and leaves nothing then either', async () => {
    fake.cannotRead = 1
    expect(((await caught(tried())) as IndexAway).code).toBe('not_taken')
    expect(fake.corpora()).toEqual([])
  })
})
