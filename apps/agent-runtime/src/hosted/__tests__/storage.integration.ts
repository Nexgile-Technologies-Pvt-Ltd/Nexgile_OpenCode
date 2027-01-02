/** How much the storage of a hosted Runtime takes (RDY-8), on a real PostgreSQL. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SQL } from 'bun'
import { until } from '@nexgile/agent-runtime/testing'
import { dropDatabase, prepareDatabase } from '../../trial/database.ts'
import { inFolder } from '../export.ts'
import { bytesOf, databaseMeter } from '../storage.ts'

const adminUrl = process.env.TEST_DATABASE_URL!
const name = `hosted_test_${randomBytes(6).toString('hex')}`
const MB = 1_000_000
let ownerUrl: string
let owner: SQL
beforeAll(async () => {
  ;({ ownerUrl } = await prepareDatabase(adminUrl, name, { admin: '', owner: 'a'.repeat(40), program: 'b'.repeat(40) }))
  owner = new SQL(ownerUrl, { max: 1 })
})
afterAll(async () => {
  await owner?.close()
  await dropDatabase(adminUrl, name)
})

test('the free room of the tables that all databases of the server share is not taken off', async () => {
  const admin = new SQL(adminUrl, { max: 1 })
  try {
    // the words about a database stand in such a table: each new text leaves the room of the one before
    await admin.unsafe(`do $$ begin for n in 1..3000 loop execute format('comment on database %I is %L', '${name}', (select string_agg(md5(n::text || m::text), '') from generate_series(1, 60) m)); end loop; end $$`)
    await admin.unsafe('vacuum pg_shdescription')
    const [{ shared, size }] = (await admin`select pg_relation_size('pg_shdescription')::float8 as shared, pg_database_size(${name})::float8 as size`) as [{ shared: number; size: number }]
    expect(shared).toBeGreaterThan(5 * MB)
    // nothing was deleted here yet
    expect(await databaseMeter(adminUrl, name)()).toBeGreaterThan(0.8 * size)
  } finally {
    await admin.unsafe(`comment on database "${name}" is null`)
    await admin.unsafe('vacuum pg_shdescription')
    await admin.close()
  }
})

test('what was deleted counts no more as soon as its room can be used again, also of long texts, and nothing of the look stays', async () => {
  const measure = () => databaseMeter(adminUrl, name)()
  const empty = await measure()
  // PostgreSQL's own look at a new table would keep what is deleted meanwhile, for as long as it takes
  await owner`create table letters (id int primary key, words text) with (autovacuum_enabled = false, toast.autovacuum_enabled = false)`
  // long ones lie beside the table, and this one cannot be made shorter
  await owner`insert into letters select n, case when n % 100 = 0 then (select string_agg(md5(m::text || random()::text), '') from generate_series(1, 2000) m) else repeat(md5(n::text), 10) end from generate_series(1, 20000) n`
  await owner`vacuum letters`
  const full = await measure()
  expect(full - empty).toBeGreaterThan(15 * MB)
  await owner`delete from letters where id < 19000`
  await owner`vacuum (truncate false) letters`
  const [{ size }] = (await owner`select pg_database_size(current_database())::float8 as size`) as [{ size: number }]
  expect(size).toBeGreaterThan(full - MB)
  const less = await measure()
  expect(less - empty).toBeLessThan((full - empty) / 5)
  await until('the connection of the look is over', async () => ((await owner`select count(*)::int as n from pg_proc where proname = 'free_room'`) as [{ n: number }])[0].n === 0)
})

test('without the right to ask for the room, the files count as they are, and it is said', async () => {
  const problems: unknown[] = []
  const measure = databaseMeter(ownerUrl, name, (err) => problems.push(err))
  const [{ size }] = (await owner`select pg_database_size(current_database())::float8 as size`) as [{ size: number }]
  expect(Math.abs((await measure()) - size)).toBeLessThan(MB)
  expect(problems).toHaveLength(1)
})

test('the pages of a large database are looked through seldom, and its size is always new', async () => {
  const measure = databaseMeter(adminUrl, name)
  const before = await measure()
  await owner`create table more as select md5(n::text) as words from generate_series(1, 100000) n`
  expect((await measure()) - before).toBeGreaterThan(5 * MB)
})

test('files are counted in a folder with all below it but those that are being written, and a folder that is not there has none', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'nexgile-storage-'))
  await Promise.all([mkdir(join(folder, 'a/b'), { recursive: true }), mkdir(join(folder, '.making'))])
  await Promise.all([writeFile(join(folder, 'one'), 'x'.repeat(10)), writeFile(join(folder, 'a/b/two'), 'x'.repeat(5)), writeFile(join(folder, '.making/half'), 'x'.repeat(100))])
  expect([await bytesOf(inFolder(folder)), await bytesOf(inFolder(join(folder, 'none')))]).toEqual([15, 0])
  await rm(folder, { recursive: true })
})
