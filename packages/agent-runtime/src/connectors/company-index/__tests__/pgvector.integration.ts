/**
 * An index in another PostgreSQL (KBS-7), where the server of the tests has pgvector: the list of tests that every store passes, and what only a
 * database has: views, tables in partitions, and tables so large that a word of the question stands in every part.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import pg from 'pg'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { type Filter, type IndexHit, type IndexPlace, readBy } from '../../../search/stores/index.ts'
import { startTransactionPooler } from '../../../testing/transaction-pooler.ts'
import { CompanyIndexLines, type CompanyIndexSettings } from '../index.ts'
import { everyStore } from './every-store.ts'
import { pgvector } from './owners.ts'

const hasVector = await serverHasVector()
const admin = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://127.0.0.1/postgres')
const database = `nexgile_test_index_${crypto.randomUUID().slice(0, 8)}`
const word = 'made-up-password'
const url = `postgres://${database}:${word}@${admin.host}/${database}`
const settings = { base: 'handbook', use: 'read', store: 'pgvector', sign_in: 'password', host: admin.hostname, port: Number(admin.port || 5432), user: database, database, tls: 'off' } as unknown as CompanyIndexSettings

async function asAdmin(work: (client: pg.Client) => Promise<unknown>, to = admin.href): Promise<void> {
  const client = new pg.Client({ connectionString: to })
  await client.connect()
  try {
    await work(client)
  } finally {
    await client.end()
  }
}
const placeOfTests = (() => {
  const to = new URL(admin)
  to.pathname = `/${database}`
  return to.href
})()

if (hasVector) {
  beforeAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`create role ${database} login password '${word}'`)
      await client.query(`create database ${database} owner ${database}`)
    })
    await asAdmin((client) => client.query('create extension vector'), placeOfTests)
  }, 60_000)
  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`drop database if exists ${database} with (force)`)
      await client.query(`drop role if exists ${database}`)
    })
  }, 60_000)

  everyStore({ store: 'pgvector', language: 'sql', what: 'in the server of the tests', open: async () => ({ settings, secret: word, fill: (fill) => pgvector(url, fill) }) })
}

describe.skipIf(!hasVector)('what only a database has', () => {
  const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings, secret: word }) })
  const around = { areaId: 'support', connection: 'index-handbook', timeoutMs: 20_000 }
  const COLUMNS = 'id bigint, content text not null, groups text[] not null, embedding vector(3) not null'
  /** `from`: the rows, each with its number `n`. */
  const filled = (table: string, from: string): string => `insert into ${table} select n, content, groups, array[n % 97 + 1, 1, 1]::real[]::vector(3) from (${from}) as those`
  beforeAll(() => asAdmin(async (client) => {
    for (const text of [
      `create table kept (${COLUMNS})`, filled('kept', `select n, 'Part ' || n || ' of the handbook' as content, array[case when n % 10 = 0 then 'board' else 'staff' end] as groups from generate_series(1, 200) n`),
      'create view shown as select content, groups, embedding from kept where id > 100',
      `create table by_region (${COLUMNS}) partition by range (id)`, 'create table north partition of by_region for values from (0) to (101)', 'create table south partition of by_region for values from (101) to (1000)',
      'insert into by_region select * from kept',
      `create table large (${COLUMNS}, primary key (id))`,
      filled('large', `select n, 'The handbook says what holds for this case' || case when n in (7, 40000, 59999) then ', and for a lantern' when n % 2 = 0 then ', and for every even one' else '' end as content, array[case when n in (7, 59999) then 'board' else 'staff' end] as groups from generate_series(1, 60000) n`),
      "create index on large using gin (to_tsvector('simple', content))", 'create index on large using gin (groups)', 'analyze',
    ]) await client.query(text)
  }, url), 60_000)
  afterAll(() => lines.close())

  const placeOf = async (index: string): Promise<IndexPlace> => ({ index, fields: { text: 'content', vector: 'embedding', rights: 'groups' }, also: [], look: await lines.with('pgvector', around, (one, line, signal) => one.look(line, index, signal)) })
  const near = (place: IndexPlace, most = 50): Promise<IndexHit[]> => lines.with('pgvector', around, (one, line, signal) => one.byMeaning(line, place, { vector: Float32Array.of(5, 1, 1), most, filter: null, signal }))
  const byWords = (place: IndexPlace, words: string[], filter: Filter | null = null): Promise<IndexHit[]> => lines.with('pgvector', around, (one, line, signal) => one.byWords(line, place, { words, most: 50, filter, signal }))
  const one = (place: IndexPlace, id: string): Promise<IndexHit | null> => lines.with('pgvector', around, (store, line, signal) => store.one(line, place, id, signal))
  const textOf = (hit: IndexHit | null): unknown => hit?.values.content

  test.each([['a view', 'shown', 100], ['a table in partitions', 'by_region', 200], ['a table without a key', 'kept', 200], ['a table with one', 'large', 60_000]])('%s: each part is known by a name of its own, and found again by it', async (_, index, parts) => {
    const place = await placeOf(index)
    expect(place.look.parts).toBe(parts)
    const hits = await near(place)
    expect(new Set(hits.map(({ id }) => id)).size).toBe(50)
    for (const hit of [...hits.slice(0, 5), ...hits.slice(-5)]) expect(textOf(await one(place, hit.id))).toBe(textOf(hit)!)
    // the same part has the same name, whichever way it was found and whatever else was asked for
    const [again] = await byWords({ ...place, also: ['groups'] }, ['handbook'])
    expect(textOf(await one(place, again!.id))).toBe(textOf(again!)!)
    for (const strange of ['', "'; drop table kept; --", '(0,0)', '17(0,1)', '0'.repeat(32)]) expect(await one(place, strange)).toBeNull()
  })

  test('of a large table, a word that stands in few parts finds them, and the ones in every part do not hold it up', async () => {
    const place = await placeOf('large')
    const hits = await byWords(place, ['handbook', 'lantern', 'says'])
    expect(hits.map(({ id }) => id).sort()).toEqual(['40000', '59999', '7'])
  })
  test('with nothing but words that stand everywhere, those parts come that have all of them', async () => {
    const place = await placeOf('large')
    const hits = await byWords(place, ['even', 'handbook'])
    expect(hits).toHaveLength(50)
    for (const hit of hits) expect(textOf(hit)).toContain('even one')
    expect(await byWords(place, ['zebra'])).toEqual([])
    expect(await byWords(place, ['zebra', 'handbook'])).toHaveLength(50)
  })
  test('the rights decide which words are rare: whoever may see two parts gets both by a word that stands in all', async () => {
    const place = await placeOf('large')
    const ids = async (groups: string[], words: string[]) => (await byWords(place, words, readBy('groups', groups, place.look))).map(({ id }) => id).sort()
    expect(await ids(['board'], ['handbook'])).toEqual(['59999', '7'])
    expect(await ids(['staff'], ['lantern'])).toEqual(['40000'])
    expect(await ids(['guests'], ['handbook', 'lantern'])).toEqual([])
  })

  describe('of 40,000 parts near the question, a person may see one of a hundred', () => {
    beforeAll(() => asAdmin(async (client) => {
      for (const text of [
        `create table crowded (${COLUMNS}, primary key (id))`,
        `insert into crowded select n, 'Part ' || n, array[case when n % 100 = 0 or n > 40000 then 'board' else 'staff' end],
           case when n <= 40000 then array[5 + (n % 199) / 1000.0, 1 + (n % 211) / 1000.0, 1 + (n % 223) / 1000.0] else array[-5, n % 97, 1] end::real[]::vector(3) from generate_series(1, 52000) n`,
        "set maintenance_work_mem = '256MB'", 'create index on crowded using hnsw (embedding vector_cosine_ops) with (m = 8, ef_construction = 32)', 'analyze crowded',
      ]) await client.query(text)
    }, url), 120_000)

    const found = async (through: CompanyIndexLines): Promise<number> => {
      const place = await placeOf('crowded')
      const hits = await through.with('pgvector', around, (one, line, signal) => one.byMeaning(line, place, { vector: Float32Array.of(5, 1, 1), most: 20, filter: readBy('groups', ['board'], place.look), signal }))
      return hits.filter(({ likeness }) => likeness! > 0.9).length
    }
    test('the search goes on until it has as many as were asked for', async () => {
      expect(await found(lines)).toBe(20)
    })
    test.each(['last', 'first'] as const)('also behind a pooler that gives each transaction another connection, the one that became free %s', async (gives) => {
      const pooler = await startTransactionPooler(url, gives)
      // connections that another program has opened
      const others = await Promise.all(Array.from({ length: 5 }, async () => { const client = new pg.Client({ connectionString: pooler.url }); await client.connect(); return client }))
      const pooled = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: { ...settings, port: Number(new URL(pooler.url).port) }, secret: word }) })
      try {
        for (let round = 0; round < 3; round++) expect(await Promise.all(Array.from({ length: 5 }, () => found(pooled)))).toEqual(Array(5).fill(20))
        // and nothing of it is left there for the others
        const left = await Promise.all(others.map((client) => client.query("select name from pg_settings where name like '%.iterative_scan' and source = 'session'")))
        expect(left.flatMap(({ rows }) => rows)).toEqual([])
      } finally {
        pooled.close()
        await Promise.all(others.map((client) => client.end()))
        pooler.close()
      }
    })
  })
})
