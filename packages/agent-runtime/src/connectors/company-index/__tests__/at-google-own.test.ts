/**
 * An index of our own in Vertex AI Search (KNW-1): what it takes, how it is found with texts and without, and what goes wrong there. What every index of
 * our own does is in `made-up.test.ts`. Against the made-up service.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { PROJECT, startVertexAiSearch, type VertexFake } from '../../../../../../infra/dev/fake-indexes/index.ts'
import { systemClock } from '../../../clock/index.ts'
import { tryOwnIndex } from '../../../search/index.ts'
import type { OwnWork } from '../../../search/own-index.ts'
import { EVERYBODY, IndexAway, type OwnPart, StoreProblem } from '../../../search/stores/index.ts'
import { type Around, CompanyIndexLines, type CompanyIndexSettings } from '../index.ts'

const STORE = 'vertex-ai-search'
const signal = AbortSignal.timeout(60_000)
const caught = (work: Promise<unknown>): Promise<unknown> => work.then(() => 'it went well', (error: unknown) => error)

const linesWith = (secret: string) => new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { base: 'help', use: 'write', store: STORE, sign_in: 'key', url: fake.url, project: PROJECT, region: 'eu' } as CompanyIndexSettings, secret }) })
let fake: VertexFake
let lines: CompanyIndexLines
beforeAll(async () => {
  fake = await startVertexAiSearch()
  lines = linesWith(fake.keyFile())
})
afterEach(() => {
  fake.settle()
  fake.delayMs = 0
  fake.quota = {}
})
afterAll(() => fake.close())

const run = <T>({ timeoutMs, mayWrite }: { timeoutMs: number; signal?: AbortSignal; mayWrite?: true }, work: OwnWork<T>, by = lines): Promise<T> => by.with(STORE, { areaId: 'support', connection: 'index-help', timeoutMs, ...(mayWrite && { mayWrite }) } satisfies Around, (one, line, ends) => work(one.own!, line, ends))
const writes = <T>(work: OwnWork<T>) => run({ timeoutMs: 20_000, mayWrite: true }, work)
/** A vector that says nothing but which one it is. */
const vector = (size: number, at: number) => Float32Array.from({ length: size }, (_, n) => (n === at ? 1 : 0))
const part = (number: number, size: number, more: Partial<OwnPart> = {}): OwnPart => ({ id: `0194b0c0-0000-8000-8000-00000000000${number}`, document: '0194b0c0-0000-7000-8000-000000000001', number, vector: vector(size, number), since: 1, until: 9, readers: [EVERYBODY], ...more })
const near = (index: string, size: number, at: number, question?: string) => run({ timeoutMs: 10_000 }, (own, line, ends) => own.near(line, index, { vector: vector(size, at), ...(question !== undefined && { question }), most: 5, version: 1, readers: [], documents: null, signal: ends }))
const numbersOf = async (found: ReturnType<typeof near>) => (await found).map(({ number }) => number)

describe('the vectors', () => {
  test('with 768 numbers go there, and with one more only beside the texts', async () => {
    expect(await writes((own, line, ends) => own.make(line, 'nexgile-as-long', 768, ends))).toBe('made')
    await writes((own, line, ends) => own.put(line, 'nexgile-as-long', [part(1, 768), part(2, 768)], ends))
    expect(await numbersOf(near('nexgile-as-long', 768, 2))).toEqual([2, 1])
    const no = (await caught(writes((own, line, ends) => own.make(line, 'nexgile-too-long', 769, ends)))) as StoreProblem
    expect([no instanceof StoreProblem, no.message]).toEqual([true, expect.stringMatching(/768 numbers at most, and the model of this area makes 769\. .* allow that the texts lie there, too/)])
    expect(() => fake.documentsOf('nexgile-too-long')).toThrow()
  })
  test('that are too long stay here: the parts are found by the words, and nobody hears more than 768 numbers', async () => {
    const before = fake.calls.length
    await writes((own, line, ends) => own.make(line, 'nexgile-words', 1_536, ends, false, true))
    await writes((own, line, ends) => own.put(line, 'nexgile-words', [part(1, 1_536, { text: 'The refund is 80 euros.', title: 'Refunds' }), part(2, 1_536, { text: 'Everyone has 25 days of leave.', title: 'Leave' })], ends))
    expect(await numbersOf(near('nexgile-words', 1_536, 2, 'How much is the refund?'))).toEqual([1])
    expect(fake.calls.slice(before).some(({ body }) => body.includes('embedding') || body.includes('"vector"'))).toBe(false)
    expect(fake.documentsOf('nexgile-words')[0]!.data).toMatchObject({ title: 'Refunds', text: 'The refund is 80 euros.' })
  })
})

describe('what goes wrong', () => {
  test('a part that it does not take ends with a sentence, and no other one is begun after it', async () => {
    await writes((own, line, ends) => own.make(line, 'nexgile-refused', 4, ends))
    const parts = Array.from({ length: 40 }, (_, n) => part(n, n === 2 ? 5 : 4, { id: `part-${n}` }))
    const no = (await caught(writes((own, line, ends) => own.put(line, 'nexgile-refused', parts, ends)))) as StoreProblem
    expect([no instanceof StoreProblem, no.message]).toEqual([true, 'Vertex AI Search did not take a part that the Runtime wrote (HTTP 400).'])
    const there = fake.documentsOf('nexgile-refused').length
    expect(there).toBeLessThan(20)
    await Bun.sleep(100)
    expect(fake.documentsOf('nexgile-refused')).toHaveLength(there)
  })
  test('more rows than a project may write in a minute: it is away for a while, and nothing is taken for written', async () => {
    await writes((own, line, ends) => own.make(line, 'nexgile-many', 4, ends))
    await writes((own, line, ends) => own.put(line, 'nexgile-many', [part(1, 4)], ends))
    fake.quota = { write: 0 }
    const away = (await caught(run({ timeoutMs: 800, mayWrite: true }, (own, line, ends) => own.put(line, 'nexgile-many', [part(2, 4)], ends)))) as IndexAway
    expect([away instanceof IndexAway, away.mayPass]).toEqual([true, true])
    expect(fake.documentsOf('nexgile-many')).toHaveLength(1)
  })
  test('an account that only reads cannot make one, and hears which role it needs', async () => {
    const no = (await caught(run({ timeoutMs: 5_000, mayWrite: true }, (own, line, ends) => own.make(line, 'nexgile-no', 4, ends), linesWith(fake.keyFile('reads@example.test', 'viewer'))))) as Error
    expect(no.message).toContain('"Discovery Engine Editor"')
  })
})

describe('the test before a base may keep its vectors there', () => {
  const tried = (texts: boolean, size = 384) => tryOwnIndex({ title: 'Vertex AI Search', names: { begins: 'nexgile', between: '-' }, texts, run }, { area: 'support', size, model: 'made-up', clock: systemClock, signal })
  test('brings texts only when they may lie there', async () => {
    const before = fake.calls.length
    expect((await tried(false)).foundAfterMs).toBeGreaterThanOrEqual(0)
    const cameTexts = () => fake.calls.slice(before).some(({ body }) => body.includes('The first part of the test of the index.'))
    expect(cameTexts()).toBe(false)
    expect((await tried(true, 1_024)).foundAfterMs).toBeGreaterThanOrEqual(0)
    expect(cameTexts()).toBe(true)
  })
  test('goes well when it finds nothing yet, because Google needs hours for that now and then, and leaves nothing', async () => {
    fake.delayMs = 3_600_000
    const { name, foundAfterMs } = await tried(false)
    expect(foundAfterMs).toBeNull()
    expect(() => fake.documentsOf(name)).toThrow()
  }, 45_000)
})
