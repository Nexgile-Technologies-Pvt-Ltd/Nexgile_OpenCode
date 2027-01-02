/**
 * The database is moved, or brought back from a copy, with the two commands of docs/agents/restore.md and the login of its owner, who is no superuser:
 * so it is on Amazon RDS and on Azure. PostgreSQL shows such a login only the rows of the area that it names, and a copy that lacks the others ends well too.
 */
import { SQL } from 'bun'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { verifyArea } from '@nexgile/agent-runtime/record'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { dropDatabase, prepareDatabase, type TrialDatabase } from '../trial/database.ts'
import { addPerson, call } from './callers.ts'
import { recordedRun } from './recorded-run.ts'
import { serverOfPrograms, type ServerOfPrograms } from './server-of-programs.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const GUIDE = readFileSync(resolve(import.meta.dir, '../../../../docs/agents/restore.md'), 'utf8')
/** The command as the guide has it. */
const inGuide = (program: string): string => new RegExp(`^(?:PGOPTIONS=\\S+ \\S+ )?${program} .+$`, 'm').exec(GUIDE)![0]
const passwords = { admin: '', owner: randomBytes(16).toString('hex'), program: randomBytes(16).toString('hex') }
const names = ['before', 'after'].map((one) => `nexgile_test_${one}_${randomBytes(4).toString('hex')}`) as [string, string]

let server: ServerOfPrograms
let admin: SQL
let t: TestInstallation
beforeAll(async () => {
  server = await serverOfPrograms()
  admin = new SQL(server.adminUrl, { max: 1 })
  t = await createInstallation()
}, 60_000)
afterAll(async () => {
  await t.drop()
  await admin.unsafe(`drop database if exists ${names[1]} with (force)`)
  await dropDatabase(server.adminUrl, names[0])
  await admin.close()
  await server.stop()
}, 60_000)

/** An empty database with these letters, for the two logins of the guide to the installation. */
async function database(name: string, letters: string): Promise<TrialDatabase> {
  await admin.unsafe(`create database ${name} template template0 encoding 'UTF8' ${letters}`)
  const made = await prepareDatabase(server.adminUrl, names[0], passwords)
  await admin.unsafe(`alter database ${name} owner to ${names[0]}_owner`)
  // as docs/agents/search.md says it, where the server has it: only an administrator may
  const [vector] = await admin`select 1 from pg_available_extensions where name = 'vector'`
  if (vector) {
    const there = new SQL(Object.assign(new URL(server.adminUrl), { pathname: `/${name}` }).href, { max: 1 })
    await there`create extension vector`
    await there.close()
  }
  const [url, ownerUrl] = [made.url, made.ownerUrl].map((one) => Object.assign(new URL(one), { pathname: `/${name}` }).href) as [string, string]
  return { url, ownerUrl }
}
const startOn = ({ url, ownerUrl }: TrialDatabase) => {
  Object.assign(t.env, { DB_URL: url, DB_OWNER_URL: ownerUrl })
  t.lines.length = 0
  return t.start({}, t.settings())
}
const events = (): string[] => t.lines.map(({ event }) => event)
const run = (command: string, env: Record<string, string>) => spawnSync('sh', ['-c', command], { cwd: t.folder, encoding: 'utf8', env: { PATH: server.PATH, ...env } })

/** How many rows each table has, for whoever may see all. */
async function countRows(name: string): Promise<Record<string, number>> {
  const sql = new SQL(Object.assign(new URL(server.adminUrl), { pathname: `/${name}` }).href, { max: 1 })
  try {
    const tables = (await sql`select n.nspname || '.' || quote_ident(c.relname) as name from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind = 'r' and n.nspname !~ '^(pg_|information_schema)' order by 1`) as Array<{ name: string }>
    return Object.fromEntries(await Promise.all(tables.map(async ({ name: table }) => [table, (await sql.unsafe(`select count(*)::int as n from ${table}`))[0].n])))
  } finally {
    await sql.close()
  }
}

test('a company moves away from a Turkish database: every row goes along, and the work goes on', async () => {
  const [before, after] = names
  const turkish = await database(before, `locale 'C' locale_provider icu icu_locale 'tr-TR'`)
  // it was made before the Runtime looked at the letters: an empty one would be refused now
  const own = new SQL(turkish.ownerUrl, { max: 1 })
  await own`create table schema_migrations (id int primary key, name text not null, sha256 text not null, applied_at timestamptz not null default now(), duration_ms int not null)`
  await own.close()

  const first = await startOn(turkish)
  expect(t.lines.filter(({ event }) => event === 'database_letters')).toEqual([expect.objectContaining({ level: 'warn', problem: expect.stringContaining('It was made for the language tr-TR') })])
  for (const [area, caseKey] of [['finance', 'INVOICE-1'], ['finance', 'INVOICE-2'], ['sales', 'ISTANBUL-1']] as const) await recordedRun(first, { area, caseKey })
  await first.runtime.installation.beat()
  await first.stop()

  const good = await database(after, `locale_provider libc locale 'C'`)
  // as the guide warns: without the one it fails, and without the other it ends well with a copy that lacks the cases
  const withoutAreas = inGuide('pg_dump').replace(/^PGOPTIONS=\S+ \S+ /, '')
  expect(run(withoutAreas.replace('--enable-row-security ', ''), { OWNER_URL: turkish.ownerUrl })).toMatchObject({ status: 1, stderr: expect.stringContaining('row-level security') })
  expect(run(withoutAreas, { OWNER_URL: turkish.ownerUrl })).toMatchObject({ status: 0, stderr: '' })
  expect(run('pg_restore --data-only --table cases --file - agents.dump', {}).stdout).not.toContain('INVOICE-1')
  expect(run(inGuide('pg_dump'), { OWNER_URL: turkish.ownerUrl })).toMatchObject({ status: 0, stderr: '' })
  expect(run(inGuide('pg_restore'), { NEW_OWNER_URL: good.ownerUrl })).toMatchObject({ status: 0, stderr: '' })

  const rows = await countRows(before)
  expect(rows['public.run_events'] ?? 0).toBeGreaterThan(20)
  expect(await countRows(after)).toEqual(rows)

  const second = await startOn(good)
  // nothing is older than it was, so no area waits for an operator
  expect(events()).not.toContain('database_came_back')
  expect(events()).not.toContain('database_letters')
  expect(events()).not.toContain('database_migrated')
  for (const area of ['finance', 'sales']) expect(await verifyArea({ store: second.runtime.store }, area)).toMatchObject({ problems: [] })
  const anna = await addPerson(second, 'Anna', { finance: ['auditor', 'operator'] })
  const { status, body } = await call(second, anna, 'GET', '/api/v1/areas/finance/runs?search=invoice')
  expect(status).toBe(200)
  expect((body as { runs: unknown[] }).runs).toHaveLength(2)
  await second.stop()
}, 120_000)
