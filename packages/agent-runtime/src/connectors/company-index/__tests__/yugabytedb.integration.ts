/**
 * An index in a YugabyteDB (KBS-7), made of the PostgreSQL of the tests where it has pgvector: the list of tests that every store passes, and what is
 * different from PostgreSQL. The program itself: `programs.integration.ts`.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import pg from 'pg'
import { serverHasVector } from '@nexgile/db/src/testing.ts'
import { startYugabyte, type YugabyteFake } from '../../../../../../infra/dev/fake-indexes/index.ts'
import type { Filter, IndexPlace, IndexStore, SqlLine } from '../../../search/stores/index.ts'
import { CompanyIndexLines, type CompanyIndexSettings, connectionOfBase } from '../index.ts'
import { everyStore } from './every-store.ts'
import { pgvector } from './owners.ts'

const hasVector = await serverHasVector()
const admin = new URL(process.env.TEST_DATABASE_URL ?? 'postgres://127.0.0.1/postgres')
const database = `nexgile_test_index_${crypto.randomUUID().slice(0, 8)}`
const word = 'made-up-password'
const inside = `postgres://${database}:${word}@${admin.host}/${database}`
const settingsOf = (port: number) => ({ base: 'handbook', use: 'write', store: 'yugabytedb', sign_in: 'password', host: '127.0.0.1', port, user: database, database, tls: 'off' }) as unknown as CompanyIndexSettings

async function ask(url: string, ...texts: string[]): Promise<void> {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  try {
    for (const text of texts) await client.query(text)
  } finally {
    await client.end()
  }
}

describe.skipIf(!hasVector)('YugabyteDB', () => {
  let fake: YugabyteFake
  beforeAll(async () => {
    await ask(admin.href, `create role ${database} login password '${word}'`, `create database ${database} owner ${database}`)
    await ask(Object.assign(new URL(admin), { pathname: `/${database}` }).href, 'create extension vector')
    fake = await startYugabyte({ database: inside })
  }, 60_000)
  afterAll(async () => {
    await fake?.close()
    await ask(admin.href, `drop database if exists ${database} with (force)`, `drop role if exists ${database}`)
  }, 60_000)

  everyStore({ store: 'yugabytedb', language: 'sql', what: 'made of a PostgreSQL', open: async () => ({ settings: { ...settingsOf(fake.port), use: 'read' }, secret: word, fill: (fill) => pgvector(fake.url, fill, true) }) })

  describe('what is different from PostgreSQL', () => {
    const around = { areaId: 'support', connection: connectionOfBase('handbook'), timeoutMs: 20_000, mayWrite: true as const }
    async function at<T>(port: number, work: (store: IndexStore<SqlLine>, line: SqlLine, signal: AbortSignal) => Promise<T>): Promise<T> {
      const lines = new CompanyIndexLines({ connectionOf: () => Promise.resolve({ settings: settingsOf(port), secret: word }) })
      try {
        return await lines.with('yugabytedb', around, (store, line, signal) => work(store as unknown as IndexStore<SqlLine>, line as unknown as SqlLine, signal))
      } finally {
        lines.close()
      }
    }
    const COLUMNS = 'content text not null, groups text[] not null, embedding vector(3) not null'
    beforeAll(() => ask(fake.url,
      `create table no_key (${COLUMNS})`,
      `insert into no_key select 'Part ' || n || case when n % 2 = 0 then ' about holidays' else ' about laptops' end, array[case when n % 10 = 0 then 'board' when n % 10 = 1 then 'finance' else 'staff' end], array[n % 97 + 1, 1, 1]::real[]::vector(3) from generate_series(1, 200) n`,
      'create view shown as select * from no_key',
      `create table by_year (year int, ${COLUMNS}) partition by range (year)`, 'create table early partition of by_year for values from (2020) to (2025)', 'create table late partition of by_year for values from (2025) to (2030)',
      'insert into by_year select 2020 + (row_number() over ())::int % 10, * from no_key',
    ), 60_000)
    const placeOf = async (store: IndexStore<SqlLine>, line: SqlLine, index: string, signal: AbortSignal): Promise<IndexPlace> => ({ index, fields: { text: 'content', vector: 'embedding', rights: 'groups' }, also: [], look: await store.look(line, index, signal) })
    const isIn = (values: string[]): Filter => ({ field: { name: 'groups', kind: 'texts', type: '_text', filters: true, words: false, shows: true }, in: values })

    test.each(['no_key', 'by_year', 'shown'])('a part of "%s", which has no key, is found again by its id', async (index) => {
      await at(fake.port, async (store, line, signal) => {
        const place = await placeOf(store, line, index, signal)
        const found = await store.byMeaning(line, place, { vector: Float32Array.of(5, 1, 1), most: 5, filter: isIn(['board', 'finance']), signal })
        expect(found).toHaveLength(5)
        for (const { id, values } of found) expect((await store.one(line, place, id, signal))?.values).toEqual(values)
        for (const wrong of ['', '(', '()', '(0,1)', '(zz)', "(00)' or true --", '1', '16400(00)x']) expect(await store.one(line, place, wrong, signal)).toBeNull()
      })
    })
    test('its index over words or lists takes one of them at a time, so several are several conditions', async () => {
      fake.questions.length = 0
      const found = await at(fake.port, async (store, line, signal) => {
        const place = await placeOf(store, line, 'no_key', signal)
        return store.byWords(line, place, { words: ['holidays', 'laptops'], most: 50, filter: isIn(['board', 'finance']), signal })
      })
      expect(found).toHaveLength(40)
      const asked = fake.questions.find((one) => one.includes('ts_rank_cd'))!
      expect(asked.match(/@@/g)).toHaveLength(2)
      expect(asked.match(/&&/g)).toHaveLength(2)
    })
    test('with few parts that fit, one question finds and compares them', async () => {
      fake.questions.length = 0
      await at(fake.port, async (store, line, signal) => {
        const place = await placeOf(store, line, 'no_key', signal)
        fake.questions.length = 0
        expect(await store.byMeaning(line, place, { vector: Float32Array.of(5, 1, 1), most: 5, filter: isIn(['nobody']), signal })).toEqual([])
        expect(await store.byMeaning(line, place, { vector: Float32Array.of(5, 1, 1), most: 50, filter: isIn(['board']), signal })).toHaveLength(20)
      })
      expect(fake.questions).toHaveLength(2)
    })
    test('an index of our own has its own kind of index over the vectors, also above 2,000 numbers', async () => {
      const name = 'nexgile_support_large'
      fake.questions.length = 0
      await at(fake.port, async ({ own }, line, signal) => {
        expect(own!.longest).toBe(16_000)
        expect(await own!.make(line, name, 1_999, signal)).toBe('made')
        expect(await own!.make(line, name, 1_999, signal)).toBe('there')
        await own!.drop(line, name, signal)
      })
      const made = fake.questions.filter((one) => one.startsWith('create'))
      expect(made).toEqual([expect.stringContaining('vector vector(1999)'), expect.stringMatching(/nonconcurrently .* using ybhnsw \(vector vector_cosine_ops\)/), expect.stringMatching(/nonconcurrently .*\(document\)/)])
    })
    test.each([
      ['2024.2.12.0', 'This is YugabyteDB 2024.2, which has no index over vectors. The version 2025.1 or a later one is needed.'],
      ['2.25.1.0', 'This is YugabyteDB 2.25, which has no index over vectors. The version 2025.1 or a later one is needed.'],
    ])('the version %s is refused before anything is asked of it', async (version, message) => {
      const old = await startYugabyte({ database: inside, version })
      try {
        expect(await at(old.port, (store, line, signal) => store.look(line, 'no_key', signal)).catch((error: unknown) => error)).toMatchObject({ code: 'cannot', message })
        expect(await at(old.port, ({ own }, line, signal) => own!.make(line, 'nexgile_support_old', 3, signal)).catch((error: unknown) => error)).toMatchObject({ code: 'cannot', message })
        expect(old.questions).toEqual(['select version() as version', 'select version() as version'])
      } finally {
        await old.close()
      }
    })
    test('a PostgreSQL that somebody took for one says so', async () => {
      expect(await at(Number(admin.port || 5432), (store, line, signal) => store.look(line, 'no_key', signal)).catch((error: unknown) => error)).toMatchObject({ code: 'cannot', message: 'This is a PostgreSQL and not a YugabyteDB. Choose "PostgreSQL with pgvector" for it.' })
    })
    test('while a machine of the cluster is away the answer says that it can work in a moment, and then it does', async () => {
      const look = () => at(fake.port, (store, line, signal) => store.look(line, 'no_key', signal))
      fake.answers(false)
      expect(await look().catch((error: unknown) => error)).toMatchObject({ name: 'IndexAway', mayPass: true })
      fake.answers(true)
      expect((await look()).parts).toBe(200)
    })
  })
})
