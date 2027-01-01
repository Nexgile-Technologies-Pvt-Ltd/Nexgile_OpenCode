/** A read of the documents of a package that asks for the meaning (#1994): what comes out of the index, and what is said when it is not there. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { PackageDocument } from '@nexgile/agent-spec/schema'
import { systemClock } from '../../../clock/index.ts'
import type { Json, JsonObject, ToolCall } from '../../../contracts/index.ts'
import { DocumentSearch, SearchIndexer, VectorProblem, type ReleaseIndex, type VectorModels, type WithoutMeaning } from '../../../search/index.ts'
import { createTestStore, type TestStore } from '../../../store/testing/index.ts'
import { madeUpModels, madeUpVectorModel } from '../../../testing/index.ts'
import { createOwnDocuments, shelvedDocuments } from '../index.ts'

const doc = (id: string, body: string, more: Partial<PackageDocument> = {}): PackageDocument => ({ id, title: id, body, ...more })
const all = (...documents: PackageDocument[]) => Object.fromEntries(documents.map((one) => [one.id, one]))
const source = (documents: Record<string, PackageDocument>) => ({ documents, facts: {}, links: {}, objects: {} })
const DOCUMENTS = all(
  doc('money', '# Money\n\n## Erstattung\n\nDie Erstattung kommt nach 14 Tagen.\n\n## Parts\n\nThe pump P-20 costs 80 euros.\n', { title: 'Geld zurück', source: 'https://docs.shop.test/geld', date: '2027-01-02' }),
  doc('money-copy', '# Money\n\n## Erstattung\n\nDie Erstattung kommt nach 14 Tagen.\n\n## Parts\n\nThe pump P-20 costs 80 euros.\n', { title: 'Money, a copy' }),
  doc('leave', '# Leave\n\nEverybody has 30 days of vacation.\n', { title: 'Leave' }),
  doc('empty', '\n', { title: 'Nothing' }),
)
const FIELDS: JsonObject = { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, address: { type: 'string' }, version: { type: 'string' }, changed_at: { type: 'string', format: 'date-time', nullable: true }, place: { type: 'string' }, text: { type: 'string' }, is_read: { type: 'boolean' }, also_at: { type: 'array', items: { type: 'string' } } } } }
const call = (question: string, by?: string, more: Partial<ToolCall> = {}): ToolCall => ({
  areaId: 'finance', connection: 'papers', operation: { search: '${input.question}', limit: 3, ...(by && { by }) }, input: { question }, outputSchema: FIELDS, forPerson: null, attemptId: null, key: null, expectVersion: null, timeoutMs: 30_000, ...more,
})
const NOW = () => new Date('2027-02-03T10:00:00Z')

let t: TestStore
let model = madeUpVectorModel()
let models: VectorModels
let search: DocumentSearch
beforeAll(async () => {
  t = await createTestStore()
  models = madeUpModels(model)
  const base = { store: t.store, clock: systemClock, models, forVendor: async <T extends Json>(_area: string, what: T) => what }
  search = new DocumentSearch(base)
  const indexer = new SearchIndexer({
    ...base, areas: () => ['finance'], isStopped: async () => false, hasPgvector: (area) => search.hasPgvector(area), log: { info() {}, warn() {} },
    releases: async () => [{ digest: 'one', name: 'shop 1.0.0', documents: async () => shelvedDocuments(DOCUMENTS) }],
  })
  await indexer.round('finance', new AbortController().signal)
})
afterAll(() => t?.drop())

const INDEX: ReleaseIndex = { ask: ({ release, ...question }) => search.ask({ ...question, shelf: { kind: 'release', owner: release } }) }
const shop = (index: ReleaseIndex = INDEX, release = 'one') => createOwnDocuments(source(DOCUMENTS), { now: NOW, searched: { index, release } })
async function read(connector: ReturnType<typeof shop>, ...asked: Parameters<typeof call>) {
  const outcome = await connector.read(call(...asked))
  if (outcome.kind !== 'done') throw new Error(JSON.stringify(outcome))
  return { ...outcome, output: outcome.output as Array<Record<string, unknown>> }
}

describe('a read that asks for the meaning', () => {
  test('finds what says the same in other words and in another language, and names it as every search does', async () => {
    for (const by of ['meaning', 'both']) {
      const { output, documents, notes } = await read(shop(), 'When do I get my money, the refund?', by)
      const version = output[0]!.version
      expect(output[0]).toEqual({ title: 'Geld zurück', address: 'https://docs.shop.test/geld', version: expect.stringMatching(/^[0-9a-f]{12}$/), changed_at: '2027-01-02T00:00:00Z', place: 'Money > Erstattung', text: 'Die Erstattung kommt nach 14 Tagen.', is_read: true, also_at: ['documents/money-copy.md'] })
      expect(documents!.slice(0, 2)).toEqual([
        { page: 'documents/money', title: 'Geld zurück', address: 'https://docs.shop.test/geld', version: version as string, changedAt: '2027-01-02T00:00:00Z', why: null, parts: [], places: ['Money > Erstattung', 'Money > Parts'] },
        { page: 'documents/money-copy', title: 'Money, a copy', address: 'documents/money-copy.md', version: expect.any(String), changedAt: null, why: null, parts: [], places: ['Money > Erstattung', 'Money > Parts'] },
      ])
      expect(notes).toEqual([])
    }
    // the document names the same version as when it is looked at alone, so whoever rests on it later finds it again
    const one = await shop().document!({ areaId: 'finance', connection: 'papers', forPerson: null, timeoutMs: 1000, page: 'documents/money', withText: false })
    expect(one).toMatchObject({ document: { version: (await read(shop(), 'refund', 'meaning')).output[0]!.version } })
  })
  test('without the field, and with "words", nobody asks the index, and the answer is the same as without one', async () => {
    const index: ReleaseIndex = { ask: () => Promise.reject(new Error('nobody asks')) }
    for (const question of ['Erstattung', 'P-20', 'vacation days', 'refund', 'helicopter']) {
      const before = await createOwnDocuments(source(DOCUMENTS), { now: NOW }).read(call(question))
      for (const by of [undefined, 'words']) expect(await shop(index).read(call(question, by))).toEqual(before)
    }
  })
  test('the number of a part is found as it is written, although it means nothing', async () => {
    for (const by of ['meaning', 'both']) {
      const { output, notes } = await read(shop(), 'P-20', by)
      expect(output[0]).toMatchObject({ place: 'Money > Parts' })
      expect(notes).toEqual([])
    }
  })
  test('a list of texts names each document, as before', async () => {
    const { output } = await read(shop(), 'refund', 'both', { outputSchema: { type: 'array', items: { type: 'string' } } })
    expect(output[0] as unknown).toMatch(/^Geld zurück, Money > Erstattung\nhttps:\/\/docs\.shop\.test\/geld, version [0-9a-f]{12}, changed 2027-01-02T00:00:00Z, the same text is at documents\/money-copy\.md\n\nDie Erstattung kommt nach 14 Tagen\.$/)
  })
  test('nothing found says what was tried', async () => {
    const { output, documents, notes } = await read(shop(), 'helicopter insurance', 'both')
    expect([output, documents]).toEqual([[], []])
    expect(notes).toEqual([expect.stringMatching(/^Nothing was found in the documents of this package\. Neither its words nor what it means are in there\..* say that you do not know\.$/)])
  })
  test('still nothing can be decided by it, and a question without a word is none', async () => {
    expect(await shop().read(call('refund', 'both', { onlyPages: [] }))).toMatchObject({ kind: 'refused', code: 'only_explains' })
    expect(await shop().read(call('?!', 'both'))).toMatchObject({ kind: 'refused', code: 'bad_input' })
  })
})

describe('when the meaning cannot be compared', () => {
  const words = async (question: string) => (await createOwnDocuments(source(DOCUMENTS), { now: NOW }).read(call(question))) as { output: unknown }
  test('an index that has nothing of this release: the words are compared as always, and the note says it', async () => {
    const { output, notes } = await read(shop(INDEX, 'another'), 'Erstattung', 'both')
    expect(output as unknown).toEqual((await words('Erstattung')).output)
    expect(notes).toEqual(['Only words were compared this time, not meanings, because these documents are not read for that here. What says the same in other words can be missing.'])
    // the tests of a package have no index at all
    expect((await read(createOwnDocuments(source(DOCUMENTS), { now: NOW }), 'Erstattung', 'both')).notes).toEqual(notes)
    expect((await read(shop(INDEX, 'another'), 'helicopter', 'both')).notes).toEqual([expect.stringMatching(/^Nothing was found in the documents of this package\. Only words were compared this time, not meanings, because these documents are not read for that here\. Search once more with other words .* say that you do not know\.$/)])
  })
  test('each reason has its words, and none of them has a word of the question or of a vendor', async () => {
    const reasons: Record<WithoutMeaning, RegExp | null> = { no_model: /no model is set up for that/, not_ready: /the documents are still being read for that/, away: /the model that does it did not answer\./, stopped: /somebody has stopped the model that does it\./, late: /did not answer in time/, kept: /the rules of this area keep this question from the model/, no_vector: /gave nothing for this question/, no_vectors: /no vectors that fit/, too_slow: /the database did not compare so many parts in its time/, only_codes: null }
    for (const [without, says] of Object.entries(reasons)) {
      const index: ReleaseIndex = { ask: async (question) => ({ ...(await INDEX.ask({ ...question, by: 'words' }))!, without: without as WithoutMeaning }) }
      const { notes } = await read(shop(index), 'Erstattung', 'both')
      expect([without, notes]).toEqual([without, says === null ? [] : [expect.stringMatching(says)]])
      expect(notes.join()).not.toContain('Erstattung')
    }
  })
  test('a model that does not answer leaves what the words find', async () => {
    model = madeUpVectorModel({ before: (kind) => { if (kind === 'question') throw new VectorProblem('away', 'Its address does not answer.') } })
    const broken = new DocumentSearch({ store: t.store, clock: systemClock, models: madeUpModels(model), forVendor: async (_area, text) => text })
    const index: ReleaseIndex = { ask: ({ release, ...question }) => broken.ask({ ...question, shelf: { kind: 'release', owner: release } }) }
    const { output, notes } = await read(shop(index), 'Erstattung', 'both')
    expect(output[0]).toMatchObject({ place: 'Money > Erstattung', also_at: ['documents/money-copy.md'] })
    expect(notes).toEqual([expect.stringContaining('the model that does it did not answer.')])
  })
})
