/**
 * LNG-1.1 (#945): migrations on a database with pgvector and on one without it. Without it every migration still runs
 * and the runner ends with a note of what to do; staging's and production's migrating role is no superuser and may not
 * create the extension, so that is the state of each such database until its admin has done so.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { randomBytes } from 'node:crypto'
import { readMigrationFiles, runMigrations, type MigrationEvent } from '../src/migrate.ts'
import { createTestDatabase, type TestDatabase } from '../src/testing.ts'
import { withCredentials } from '../src/url.ts'
import { readVectorSupport, vectorAdvice, vectorSupportOf } from '../src/vector.ts'
import { emptyDatabase, migrateCli } from './helpers.ts'

const cleanups: Array<() => Promise<void> | void> = []
afterAll(async () => {
  for (const c of cleanups.reverse()) await c()
})

const files = readMigrationFiles()
/** Migrated by the server's superuser, which also makes the four roles on a new server. */
let migrated: TestDatabase
beforeAll(async () => {
  migrated = await createTestDatabase({ report: false })
  cleanups.push(migrated.drop)
}, 60_000)

/** An empty database owned by a role that is no superuser, as the migrating role of staging and production is none. */
async function ownedByMigrator() {
  const e = await emptyDatabase()
  const role = `nexgile_test_migrator_${randomBytes(4).toString('hex')}`
  const password = randomBytes(12).toString('hex')
  await e.admin.unsafe(`create role ${role} login createrole password '${password}'`)
  await e.admin.unsafe(`grant nexgile_app, nexgile_system, nexgile_backup, nexgile_migrator to ${role} with admin option`)
  await e.admin.unsafe(`alter schema public owner to ${role}`)
  await e.admin.unsafe(`grant create on database "${new URL(e.url).pathname.slice(1)}" to ${role}`)
  cleanups.push(async () => {
    // the database goes first: "drop owned by" locks every table and index it has at once, more than a server allows
    await e.drop()
    const admin = new SQL(migrated.url, { max: 1 })
    await admin.unsafe(`drop role ${role}`).finally(() => admin.close())
  })
  return { ...e, migratorUrl: withCredentials(e.url, { user: role, password }) }
}

const up = async (url: string, env: string) => {
  const events: MigrationEvent[] = []
  const result = await runMigrations({ url, env, report: (e) => events.push(e) })
  return { ...result, events, about: (event: string) => events.filter((e) => e.event === event) }
}

describe('pgvector and the migrations', () => {
  test('a migrating role that may not create it: every migration runs, and the last line says what to do', async () => {
    const db = await ownedByMigrator()
    const before = await readVectorSupport(db.admin)
    expect(before.created).toBeNull()
    const run = await up(db.migratorUrl, 'staging')
    expect(run.events.filter((e) => e.level === 'error').map((e) => e.msg)).toEqual([])
    expect({ code: run.code, applied: run.applied.length }).toEqual({ code: 0, applied: files.length })
    expect(run.about('vector_created')).toEqual([])
    expect(run.events.at(-1)).toEqual({ level: 'warn', event: 'vector_missing', msg: `note: ${vectorAdvice(before)!}` })

    if (before.state !== 'not_created') return // this server has no pgvector to create
    // the admin does the step the note names, and the next run is silent about it
    await db.admin`create extension vector`
    const again = await up(db.migratorUrl, 'staging')
    expect({ code: again.code, applied: again.applied, missing: again.about('vector_missing') }).toEqual({ code: 0, applied: [], missing: [] })
    expect(again.about('vector_index_created')).toHaveLength(1)
  }, 60_000)

  test('in development and test the runner creates it when the server has it, in a database from before as well', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    const offered = (await readVectorSupport(e.admin)).offered
    const has = vectorSupportOf({ created: null, offered }).state === 'not_created'
    const first = await up(e.url, 'test')
    expect({ code: first.code, created: first.about('vector_created').length, missing: first.about('vector_missing').length }).toEqual({ code: 0, created: has ? 1 : 0, missing: has ? 0 : 1 })
    if (!has) return
    expect(first.about('vector_index_created').map((x) => x.msg)).toEqual(['created the index knowledge_chunk_vectors_near_384'])
    // the index goes with the extension, the vectors stay
    await e.admin`drop extension vector cascade`
    const again = await up(e.url, 'development')
    expect({ code: again.code, applied: again.applied, created: again.about('vector_created').map((x) => x.msg) }).toEqual({ code: 0, applied: [], created: [`created the extension vector ${offered}`] })
    expect(again.about('vector_index_created')).toHaveLength(1)
    // an index a stopped run left unfinished is made again, and a whole one is left alone
    await e.admin`update pg_index set indisvalid = false where indexrelid = 'knowledge_chunk_vectors_near_384'::regclass`
    expect((await up(e.url, 'test')).about('vector_index_created')).toHaveLength(1)
    expect((await up(e.url, 'test')).about('vector_index_created')).toEqual([])
  }, 60_000)

  test('an index that cannot be made is a note, and the run is a success', async () => {
    const e = await emptyDatabase()
    cleanups.push(e.drop)
    const first = await up(e.url, 'test')
    if (first.about('vector_missing').length > 0) return // no pgvector here, so no index either
    // a table in the way of the name
    await e.admin`drop index knowledge_chunk_vectors_near_384`
    await e.admin`create table knowledge_chunk_vectors_near_384 ()`
    const again = await up(e.url, 'test')
    expect(again.code).toBe(0)
    expect(again.events.at(-1)).toMatchObject({ level: 'warn', event: 'vector_index_failed' })
    expect(again.events.at(-1)!.msg).toStartWith('note: the index of search by meaning could not be made, the next run tries again: ')
  }, 60_000)

  test("the command prints the note as a line of its own, and staging's log gets it as JSON", async () => {
    const db = await ownedByMigrator()
    const text = await migrateCli(['up', '--text'], db.migratorUrl, { NEXGILE_ENV: 'staging' })
    expect(text.code).toBe(0)
    expect(text.stdout.trim().split('\n').at(-1)).toStartWith('note: search by meaning stays off and Knowledge is searched by words: ')
    const json = await migrateCli(['up'], db.migratorUrl, { NEXGILE_ENV: 'staging' })
    expect(JSON.parse(json.stdout.trim().split('\n').at(-1)!)).toMatchObject({ level: 'warn', service: 'nexgile-migrate', event: 'vector_missing' })
  }, 60_000)

  test('a test database has it whenever the server does', async () => {
    const support = await migrated.db.system('migrations', (tx) => readVectorSupport(tx.sql))
    expect(['ready', 'not_installed']).toContain(support.state)
    // CI's servers must have it, so that no test of search by meaning is left out there
    if (process.env.CI === 'true') expect(support.state).toBe('ready')
  })
})
