/**
 * Right after many rows were written PostgreSQL does not know yet how many there are, and takes each condition for one that finds a row or two. Work that goes over all of them stays quick in that minute,
 * and takes no more than it was asked for: it makes its choice once, and not again for each row (docs/cloud/database.md).
 */
import { LATE_STATISTICS, lateStatistics } from '@nexgile/db/src/testing.ts'
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { addAreaEvent } from '../../record/area-record.ts'
import * as store from '../index.ts'
import { sqlOf } from '../internal.ts'
import { addTestRun, createTestStore, type TestStore } from '../testing/index.ts'

let t: TestStore
let owner: SQL
const at = new Date('2026-12-05T09:00:00Z')
const later = new Date(Date.now() + 3_600_000)
beforeAll(async () => {
  t = await createTestStore({ connections: 2 })
  owner = new SQL(t.ownerUrl, { max: 1 })
  await addTestRun(t.store, 'finance', { id: 'run-1', at })
})
afterAll(async () => {
  await owner?.close()
  await t?.drop()
})

const inFinance = <T>(work: (tx: store.AreaTx) => Promise<T>): Promise<T> => t.store.inArea('finance', work)
const tookMs = async (work: () => Promise<unknown>): Promise<number> => {
  const began = performance.now()
  await work()
  return performance.now() - began
}

for (const [turn, known] of LATE_STATISTICS.entries()) {
  describe(`what PostgreSQL knows: ${known}`, () => {
    test('the vectors of the model before go', async () => {
      const shelf = `01a2d000-0000-7000-8000-0000000000a${turn}`
      await lateStatistics(owner, known, ['search_documents', 'search_parts', 'search_models', 'search_vectors'])
      await inFinance(async (tx) => {
        await store.takeShelf(tx, 'release', `digest-${turn}`, { id: shelf, at })
        for (const model of ['old', 'new']) await store.addShelfModel(tx, shelf, { model, uses: {} }, at)
      })
      await owner`update search_models set ready_at = ${at}`
      const document = (n: number) => `01a2d000-0000-7000-800${turn}-${String(n).padStart(12, '0')}`
      await owner`insert into search_documents (area_id, id, shelf_id, name, title, digest, parts, words)
        select 'finance', x::uuid, ${shelf}::uuid, x, 'Handbook', x, 10, 10 from jsonb_array_elements_text(${JSON.stringify(Array.from({ length: 1_000 }, (_, n) => document(n)))}::text::jsonb) x`
      await owner`insert into search_parts (area_id, document_id, number, shelf_id, length, place, text, words) select 'finance', id, n, shelf_id, 1, 'Page', 'Part', '' from search_documents, generate_series(1, 10) n where shelf_id = ${shelf}::uuid`
      await owner`insert into search_vectors (area_id, document_id, model, number, shelf_id, embedding) select 'finance', document_id, m, number, ${shelf}::uuid, '{1,0,0}' from search_parts join search_documents d on d.id = document_id, unnest('{old,new}'::text[]) m where d.shelf_id = ${shelf}::uuid`
      const gone: number[] = []
      const ms = await tookMs(async () => {
        do gone.push(await inFinance((tx) => store.deleteOldVectors(tx, 'new', 5_000)))
        while (gone.at(-1)! > 0)
      })
      expect([...(await owner`select model, count(*)::int as count from search_vectors where shelf_id = ${shelf}::uuid group by model`)]).toEqual([{ model: 'new', count: 10_000 }])
      expect(gone.reduce((sum, one) => sum + one, 0)).toBe(10_001)
      expect(ms).toBeLessThan(5_000)
    }, 60_000)
  })
}

/** Work that takes some of what is due takes only so many, also when PostgreSQL takes the table for an empty one: then it could make the choice again for each row, and each time without those that were taken already. */
describe('no more is taken than asked for', () => {
  const ROWS = 20
  const due = (from: string) => owner.unsafe(`insert into ${from} from generate_series(1, ${ROWS}) n`)
  const taken: Array<[name: string, table: string, from: string, take: () => Promise<ArrayLike<unknown> | number>]> = [
    ['notices', 'knowledge_source_watches', `knowledge_source_watches (area_id, id, system, connection, place, since, next_at) select 'finance', gen_random_uuid(), 'made-up', 'docs', 'place ' || n, now(), now() - make_interval(mins => ${ROWS} - n)`, () => inFinance((tx) => store.takeDueWatches(tx, new Date(), later, 5))],
    ['maps', 'guard_maps', `guard_maps (area_id, id, by_whom, ciphertext, key_id, made_at, until) select 'finance', 'map_' || md5(n::text), 'ann', '', 'key', now(), now() - make_interval(mins => ${ROWS} - n)`, () => inFinance((tx) => store.endGuardMaps(tx, new Date(), 5))],
    ['sessions', 'outside_sessions', `outside_sessions (area_id, id, place, settings, began_at, held_until, ends_at) select 'finance', gen_random_uuid(), 'made-up', '{}', now(), now() - make_interval(mins => ${ROWS} - n, secs => 1), now() + interval '1 day'`, () => t.store.asAdministrator((tx) => store.takeLeftOutsideSessions(tx, { holdSeconds: 60, limit: 5 }))],
    ['waits', 'connection_waits', `connection_waits (area_id, id, connection, kind, is_missing, run_id, request_key, since) select 'finance', 'wait-' || n, 'docs', 'person', true, 'run-1', 'request-' || n, now() - make_interval(mins => ${ROWS} - n)`, () => inFinance((tx) => store.takeConnectionWaits(tx, { connection: 'docs', kind: 'person' }, { at: new Date(), tellAgain: at, limit: 5 }))],
  ]
  for (const known of LATE_STATISTICS) {
    for (const [name, table, from, take] of taken) {
      test(`${name} (${known})`, async () => {
        await owner.unsafe(`delete from ${table}`)
        await lateStatistics(owner, known, [table])
        await due(from)
        const got = await take()
        expect(typeof got === 'number' ? got : got.length).toBe(5)
      })
    }
  }
})

/** A secret's events can have a word where a change of the settings has its number. Among many settings PostgreSQL reads that place of all events before it looks which of them is a change. */
test('the history of a secret, in whichever order PostgreSQL reads it', async () => {
  const actor = { kind: 'person', id: 'ann' } as const
  const types = ['secret.saved', 'secret.old_key_given']
  const clock = { now: () => at }
  await inFinance(async (tx) => {
    for (const type of types) await addAreaEvent(tx, clock, { type, v: 1, actor, details: { named: 'shop-key', number: 'older' } })
  })
  const seen = await inFinance(async (tx) => {
    await sqlOf(tx)`set local enable_nestloop = off`
    return store.listSecretEvents(tx, 'shop-key')
  })
  expect(seen.map(({ type }) => type)).toEqual(types.toReversed())
})
