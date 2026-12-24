/**
 * The template that every test database is a copy of: it has its name only once every migration ran, so that a run
 * stopped halfway (Ctrl+C, a time limit) leaves nothing that the next run takes for a whole one.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestDatabase, templateName, templateOnServer, testAdminUrl } from '../src/testing.ts'

let admin: SQL
const folders: string[] = []
beforeAll(() => {
  admin = new SQL(testAdminUrl(), { max: 1 })
})
afterAll(async () => {
  for (const dir of folders) {
    for (const { datname } of await named(templateName(dir))) await admin.unsafe(`drop database "${datname}" with (force)`)
    rmSync(dir, { recursive: true, force: true })
  }
  await admin.close()
})

const named = async (start: string) => (await admin`select datname from pg_database where starts_with(datname, ${start}) order by datname`) as Array<{ datname: string }>

/** A folder of migrations of its own: its table has a name no other run uses, so the template is not there yet. */
function migrations(second: string): { dir: string; table: string } {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-template-'))
  folders.push(dir)
  const table = `t_${randomBytes(6).toString('hex')}`
  writeFileSync(join(dir, '0001_first.sql'), `create table ${table} (id int);\n`)
  writeFileSync(join(dir, '0002_second.sql'), `${second.replaceAll('TABLE', table)}\n`)
  return { dir, table }
}

test('what a stopped run left is made again, whole', async () => {
  const { dir, table } = migrations('alter table TABLE add column second int;')
  // as a run leaves it that is stopped after the first file
  const template = await templateOnServer(admin, dir)
  const making = `${template}_making`
  await admin.unsafe(`create database "${making}"`)
  const half = new SQL(Object.assign(new URL(testAdminUrl()), { pathname: `/${making}` }).href, { max: 1 })
  await half.unsafe(`create table ${table} (id int)`)
  await half.close()

  const t = await createTestDatabase({ migrationsDir: dir, report: false })
  try {
    const sql = new SQL(t.url, { max: 1 })
    const columns = (await sql`select column_name as name from information_schema.columns where table_name = ${table} order by ordinal_position`) as Array<{ name: string }>
    await sql.close()
    expect(columns.map((c) => c.name)).toEqual(['id', 'second'])
    expect((await named(templateName(dir))).map((d) => d.datname)).toEqual([template])
  } finally {
    await t.drop()
  }
})

test('a migration that fails says so, each time, and leaves no template', async () => {
  const { dir } = migrations('alter table no_such_table add column second int;')
  for (let i = 0; i < 2; i++) {
    await expect(createTestDatabase({ migrationsDir: dir, report: false })).rejects.toThrow('could not migrate the test template')
    expect(await named(templateName(dir))).toEqual([])
  }
})
