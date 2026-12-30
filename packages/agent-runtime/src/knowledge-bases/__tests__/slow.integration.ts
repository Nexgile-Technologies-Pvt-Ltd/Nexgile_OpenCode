/** A large base whose index the database lacks, or is still building (#2103): its page says that the search by meaning is slow, and since when. */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { SearchIndexer } from '../../search/index.ts'
import { makeSearchIndexes } from '../../store/vector-indexes.ts'
import { madeUpModels, madeUpVectorModel } from '../../testing/index.ts'
import { systemClock } from '../../clock/index.ts'
import { KnowledgeBases } from '../index.ts'
import { ADA, AREA, basesWorld, type BasesWorld, EDDIE, OLGA, RULES, SVEN } from './world.ts'

const hasVector = await serverHasVector()
setDefaultTimeout(60_000)
const NEAR = 'search_vectors_near_384'

let w: BasesWorld
beforeAll(async () => {
  w = await basesWorld()
  for (const id of ['large', 'small']) {
    await w.bases.make(AREA, ADA, { id, ...RULES })
    await w.bases.change(AREA, EDDIE, id, { put: [{ key: 'refund', text: '# Refund\n\nWe reimburse at most 80 euros a night.' }, { key: 'parts', text: '# Parts\n\nThe pump has a warranty of two years.' }] })
  }
  await w.read()
  await w.indexer.round(AREA, new AbortController().signal)
  // as if it had many more: what counts them reads only these numbers
  await w.sql`update search_documents d set parts = 40000 from search_shelves s where s.area_id = d.area_id and s.id = d.shelf_id and s.owner = 'large'`
  await w.sql`update knowledge_versions set parts = 80000 where base_id = 'large'`
})
afterAll(() => w?.drop())

const troubles = async () => [...(await w.sql`select code, about, times, message from troubles where code like 'search.%' order by code`)] as Array<{ code: string; about: Record<string, string>; times: number; message: string }>
const program = (hasPgvector: boolean, more: Partial<ConstructorParameters<typeof SearchIndexer>[0]> = {}) =>
  new SearchIndexer({
    store: w.t.store, clock: systemClock, models: madeUpModels(madeUpVectorModel()), areas: () => [AREA], forVendor: async (_area, one) => one, isStopped: async () => false, hasPgvector: async () => hasPgvector, releases: async () => [], log: { info() {}, warn() {} }, ...more,
  })
const look = (indexer: SearchIndexer): Promise<void> => indexer.round(AREA, new AbortController().signal)

test('without pgvector a large base is slow for whoever sees it, and a small one is not', async () => {
  const before = Date.now()
  expect((await w.bases.get(AREA, SVEN, 'large')).slow).toBeNull()
  const indexer = program(false)
  await look(indexer)
  const { slow } = await w.bases.get(AREA, SVEN, 'large')
  expect(slow).toEqual({ since: expect.any(Date), isBuilding: false, percent: null })
  expect(slow!.since.getTime()).toBeWithin(before - 1000, Date.now() + 1000)
  expect((await w.bases.list(AREA, OLGA)).map(({ id, slow }) => [id, slow !== null])).toEqual([['large', true], ['small', false]])
  // the time stays, however often somebody looks, and one that is new in this program says the same
  await look(program(false))
  expect((await w.bases.get(AREA, OLGA, 'large')).slow).toEqual(slow)
  // a base whose parts are compared in an index of the company is not
  const elsewhere = new KnowledgeBases({ store: w.t.store, clock: w.clock, files: w.files, usersOf: async () => new Map(), ring: () => {}, indexOf: () => ({ use: 'write', store: 'opensearch', title: 'OpenSearch', index: 'rules', texts: false }) })
  expect((await elsewhere.get(AREA, OLGA, 'large')).slow).toBeNull()
})

test.skipIf(!hasVector)('with pgvector it is slow as long as its index is missing or being built, and says which of the two', async () => {
  await w.sql`create extension if not exists vector`
  await makeSearchIndexes(w.t.ownerUrl)
  await look(program(true))
  expect(await troubles()).toEqual([])
  expect((await w.bases.get(AREA, OLGA, 'large')).slow).toBeNull()

  await w.sql.unsafe(`drop index ${NEAR}`)
  await look(program(true, { isElsewhere: () => true }))
  expect(await troubles()).toEqual([])
  const indexer = program(true)
  await look(indexer)
  const said = await troubles()
  expect(said).toEqual([{ code: 'search.no_index', about: { base: 'large' }, times: 1, message: expect.stringContaining('"migrate --indexes"') }])
  const missing = (await w.bases.get(AREA, SVEN, 'large')).slow
  expect(missing).toEqual({ since: expect.any(Date), isBuilding: false, percent: null })
  expect((await w.bases.list(AREA, OLGA)).map(({ id, slow }) => [id, slow !== null])).toEqual([['large', true], ['small', false]])
  // somebody took note of it, and it is still so
  await w.sql`update troubles set noted_by = 'ada', noted_at = now() where code = 'search.no_index'`

  // a build that waits for a transaction that began before it
  const builder = new SQL(w.t.ownerUrl, { max: 1 })
  const holder = await w.sql.reserve()
  await holder`begin`
  await holder`lock table search_vectors in row exclusive mode`
  const building = builder.unsafe(`create index concurrently ${NEAR} on search_vectors using hnsw ((embedding::halfvec(384)) halfvec_cosine_ops) where cardinality(embedding) = 384`).execute()
  for (let i = 0; !(await w.bases.get(AREA, OLGA, 'large')).slow?.isBuilding; i++) {
    if (i > 500) throw new Error('nobody saw the build')
    await Bun.sleep(10)
  }
  await look(program(true))
  expect((await w.bases.get(AREA, OLGA, 'large')).slow).toEqual({ ...missing!, isBuilding: true })
  expect(await troubles()).toEqual(said)
  await holder`rollback`
  holder.release()
  await building
  await builder.close()

  // the page says at once that it is over, and Problems with the next look
  expect((await w.bases.get(AREA, OLGA, 'large')).slow).toBeNull()
  await look(indexer)
  expect(await troubles()).toEqual([])
})
