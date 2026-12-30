/** The indexes over vectors that are there already (#2103): they are left by an update, built beside the work, and survive whoever breaks them off. */
import { SQL } from 'bun'
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { buildSearchIndexes, type IndexProgress, memoryFor, sharesOf } from '../build-indexes.ts'
import { migrateStore } from '../open.ts'
import { missingIndexOf } from '../search.ts'
import { createTestStore, type TestStore } from '../testing/index.ts'
import { makeSearchIndexes } from '../vector-indexes.ts'

const NEAR = 'search_vectors_near_384'
const SHELF = '00000000-0000-4000-8000-000000000001'
const GB = 1024 ** 3
const hasVector = await serverHasVector()

describe('what a build takes of the server', () => {
  const limits = { own: 64 * 1024 ** 2, shared: 4 * GB, helpers: 2, workers: 8 }
  test('a million vectors of 384 numbers take about two gigabytes, and those of 1,536 more than twice as much', () => {
    expect(memoryFor(1_000_000, 384) / GB).toBeCloseTo(2.1, 1)
    expect(memoryFor(1_000_000, 1536) / GB).toBeCloseTo(4.5, 1)
  })
  test('it takes what it needs, never more than the server holds for everybody or the login may have, and never less than PostgreSQL gives anyway', () => {
    expect(sharesOf(limits, 2 * GB, 1_000_000)).toEqual({ memory: 2 * GB, helpers: 4 })
    expect(sharesOf(limits, 40 * GB, 20_000_000).memory).toBe(4 * GB)
    expect(sharesOf({ ...limits, own: 8 * GB }, 40 * GB, 20_000_000).memory).toBe(8 * GB)
    expect(sharesOf({ ...limits, shared: 1024 }, 2 * GB, 1_000_000).memory).toBe(64 * 1024 ** 2)
    expect(sharesOf(limits, memoryFor(0, 384), 0)).toEqual({ memory: 64 * 1024 ** 2, helpers: 0 })
  })
  test('it takes half of the helpers of the server, or all that its settings give one work', () => {
    expect(sharesOf({ ...limits, helpers: 6 }, GB, 1_000_000).helpers).toBe(6)
    expect(sharesOf({ ...limits, helpers: 0, workers: 0 }, GB, 1_000_000).helpers).toBe(0)
  })
})

describe.skipIf(!hasVector)('over a table that is filled already', () => {
  let t: TestStore
  let owner: SQL
  const VECTORS = 12_000

  beforeAll(async () => {
    t = await createTestStore()
    owner = new SQL(t.ownerUrl, { max: 3 })
    await owner`create extension vector`
    // the documents of these vectors do not matter here
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`
      await tx`insert into search_shelves (area_id, id, kind, owner, made_at) values ('finance', ${SHELF}::uuid, 'base', 'large', now())`
      await tx`insert into search_models (area_id, shelf_id, model, uses, made_at, ready_at) values ('finance', ${SHELF}::uuid, 'made-up', '{}', now(), now())`
      await tx`
        insert into search_vectors (area_id, document_id, model, number, shelf_id, embedding)
        select 'finance', gen_random_uuid(), 'made-up', 1, ${SHELF}::uuid, (select array_agg((random() - 0.5)::real) from generate_series(1, 384) where n > 0) from generate_series(1, ${VECTORS}::int) n`
    })
    await owner`vacuum search_vectors`
  }, 60_000)
  afterAll(async () => {
    await owner?.close()
    await t?.drop()
  })
  beforeEach(async () => {
    await owner.unsafe(`drop index if exists ${NEAR}`)
  })

  const indexes = async (): Promise<Array<{ name: string; valid: boolean }>> =>
    [...(await owner`select c.relname::text as name, i.indisvalid as valid from pg_index i join pg_class c on c.oid = i.indexrelid where i.indrelid = 'search_vectors'::regclass and c.relname ~ 'near' order by 1`)] as Array<{ name: string; valid: boolean }>
  const ready = async (): Promise<boolean> => (await indexes()).some(({ name, valid }) => name === NEAR && valid)
  const atWork = async (): Promise<boolean> => (await owner`select 1 from pg_stat_progress_create_index where phase = 'building index: loading tuples' and datname = current_database()`).length > 0
  /** What the programs see of it, with their own login. */
  const lacking = () => t.store.inArea('finance', (tx) => missingIndexOf(tx, SHELF))
  const until = async (isSo: () => Promise<boolean>): Promise<void> => {
    for (let i = 0; !(await isSo()); i++) {
      if (i > 3000) throw new Error('it did not come to that')
      await Bun.sleep(10)
    }
  }

  test('an update leaves it and says so, the build makes it and says how far it is, and the next update has nothing to do', async () => {
    expect(await lacking()).toEqual({ index: NEAR, isBuilding: false, percent: null })
    const lines: string[] = []
    const report = (e: { event: string; msg: string }): void => void (e.event.startsWith('vector_') && lines.push(e.msg))
    expect((await makeSearchIndexes(t.ownerUrl)).left).toEqual(['search_vectors_near_384', 'search_vectors_near_768', 'search_vectors_near_1024', 'search_vectors_near_1536', 'search_vectors_near_3072'])
    const begun = performance.now()
    await migrateStore({ url: t.ownerUrl, version: '1.0.0', report })
    expect(performance.now() - begun).toBeLessThan(5000)
    expect(lines).toEqual([expect.stringContaining('the indexes search_vectors_near_384, ')])
    expect(lines[0]).toContain('"migrate --indexes" does it')
    expect(await ready()).toBe(false)

    const begins: unknown[] = []
    const heard: IndexProgress[] = []
    const answer = await buildSearchIndexes(t.ownerUrl, { onBegin: ({ index, vectors, helpers }) => begins.push([index, vectors, helpers > 0]), onProgress: (one) => heard.push(one), everyMs: 50 })
    expect(answer).toMatchObject({ made: ['search_vectors_near_384', expect.any(String), expect.any(String), expect.any(String), expect.any(String)], left: [], problem: null })
    expect(begins[0]).toEqual([NEAR, VECTORS, true])
    const reading = heard.filter(({ index, percent }) => index === NEAR && percent !== null).map(({ percent }) => percent!)
    expect(reading.length).toBeGreaterThan(3)
    expect(reading).toEqual(reading.toSorted((a, b) => a - b))
    expect(reading.at(-1)! > reading[0]!).toBe(true)
    expect(heard.every(({ byAnother, waits }) => !byAnother && !waits)).toBe(true)
    expect((await indexes()).every(({ valid }) => valid)).toBe(true)
    expect(await lacking()).toBeNull()

    lines.length = 0
    await migrateStore({ url: t.ownerUrl, version: '1.0.0', report })
    expect(lines).toEqual([])
    expect(await buildSearchIndexes(t.ownerUrl)).toMatchObject({ made: [], left: [], problem: null })
  }, 120_000)

  test('it takes longer than the database lets other work take', async () => {
    const [{ name }] = (await owner`select current_database() as name`) as [{ name: string }]
    await owner.unsafe(`alter database "${name}" set statement_timeout = '700ms'`)
    try {
      expect(await buildSearchIndexes(t.ownerUrl)).toMatchObject({ made: [NEAR], problem: null })
      expect(await ready()).toBe(true)
    } finally {
      await owner.unsafe(`alter database "${name}" reset statement_timeout`)
    }
  }, 120_000)

  test('when the program is gone, PostgreSQL goes on, and the next one waits for it and makes nothing twice', async () => {
    const program = Bun.spawn([process.execPath, '-e', `const { buildSearchIndexes } = await import(${JSON.stringify(`${import.meta.dir}/../build-indexes.ts`)}); await buildSearchIndexes(process.env.OWNER_URL)`], { env: { ...process.env, OWNER_URL: t.ownerUrl }, stdout: 'inherit', stderr: 'inherit' })
    await until(atWork)
    program.kill('SIGKILL')
    await program.exited
    expect(await atWork()).toBe(true)
    // in the first moment PostgreSQL has read none yet, and says no number
    await until(async () => (await lacking())?.percent !== null)
    const index = await lacking()
    expect(index).toEqual({ index: NEAR, isBuilding: true, percent: expect.any(Number) })
    expect(index!.percent).toBeWithin(0, 100)
    // an update meanwhile leaves it to the one that is at it
    expect(await makeSearchIndexes(t.ownerUrl)).toMatchObject({ made: [], left: [NEAR], problem: null })
    const heard: IndexProgress[] = []
    expect(await buildSearchIndexes(t.ownerUrl, { onProgress: (one) => heard.push(one), everyMs: 50 })).toMatchObject({ made: [], left: [], problem: null })
    expect(heard.some(({ byAnother, index }) => byAnother && index === NEAR)).toBe(true)
    expect(await ready()).toBe(true)
  }, 120_000)

  test('whoever stops waiting has an answer at once, and the index gets ready all the same', async () => {
    const stop = new AbortController()
    const answer = buildSearchIndexes(t.ownerUrl, { signal: stop.signal })
    await until(atWork)
    stop.abort()
    const begun = performance.now()
    expect(await answer).toMatchObject({ made: [], left: [NEAR], problem: null })
    expect(performance.now() - begun).toBeLessThan(1000)
    // also one that waits for another program
    const second = new AbortController()
    const waiting = buildSearchIndexes(t.ownerUrl, { signal: second.signal })
    await Bun.sleep(200)
    second.abort()
    expect(await waiting).toMatchObject({ made: [], left: [NEAR], problem: null })
    await until(ready)
  }, 120_000)

  test('when PostgreSQL ends the build in the middle, the caller hears that, and the next run leaves no broken index', async () => {
    const answer = buildSearchIndexes(t.ownerUrl).then(() => null, (err: unknown) => err)
    await until(atWork)
    await owner`select pg_terminate_backend(pid) from pg_stat_progress_create_index where datname = current_database()`
    expect(await answer).toMatchObject({ code: 'unreachable' })
    expect((await indexes()).find(({ name }) => name === NEAR)).toEqual({ name: NEAR, valid: false })
    expect(await buildSearchIndexes(t.ownerUrl)).toMatchObject({ made: [NEAR], left: [], problem: null })
    expect((await indexes()).every(({ valid }) => valid)).toBe(true)
  }, 120_000)

  test('it waits for a transaction that began before it, says so, and does not take that for a stand-still', async () => {
    const other = await owner.reserve()
    await other`begin isolation level repeatable read`
    await other`select count(*) from search_vectors`
    await other`lock table search_vectors in row exclusive mode`
    const heard: IndexProgress[] = []
    const answer = buildSearchIndexes(t.ownerUrl, { onProgress: (one) => heard.push(one), everyMs: 50, stillMs: 300 })
    await until(async () => heard.filter(({ waits }) => waits).length > 15)
    await other`commit`
    other.release()
    expect(await answer).toMatchObject({ made: [NEAR], problem: null })
  }, 120_000)

  test('one that does not go forward is ended after some time, and nothing of it keeps going', async () => {
    const other = await owner.reserve()
    await other`begin`
    await other`lock table search_vectors in share update exclusive mode`
    expect(await buildSearchIndexes(t.ownerUrl, { everyMs: 50, stillMs: 400 })).toMatchObject({ made: [], left: [NEAR], problem: 'it did not go forward any more' })
    await other`commit`
    other.release()
    await until(async () => (await owner`select 1 from pg_stat_activity where datname = current_database() and query like 'create index concurrently%' and state = 'active'`).length === 0)
    expect(await ready()).toBe(false)
  }, 60_000)

  test('people write and search while it is built', async () => {
    const answer = buildSearchIndexes(t.ownerUrl)
    await until(atWork)
    const begun = performance.now()
    await owner.begin(async (tx) => {
      await tx`set local session_replication_role = replica`
      await tx`insert into search_vectors (area_id, document_id, model, number, shelf_id, embedding) select 'finance', gen_random_uuid(), 'made-up', 1, gen_random_uuid(), array_fill(0.25::real, array[384])`
    })
    await owner`delete from search_vectors where embedding = array_fill(0.25::real, array[384])`
    expect(performance.now() - begun).toBeLessThan(3000)
    expect(await atWork()).toBe(true)
    expect(await answer).toMatchObject({ made: [NEAR], problem: null })
  }, 120_000)
})
