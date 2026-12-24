/**
 * OPS-03's migrations-forward check against PostgreSQL 16 (`bun run test:platform`): the previous release's
 * schema, then this release's `migrate up`, then the previous release reading the newer schema.
 */
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MIGRATIONS_DIR, readMigrationFiles } from '../../../packages/db/src/migrate.ts'
import { testAdminUrl } from '../../../packages/db/src/testing.ts'
import { migrateForward, migrationsAt } from '../migrations-forward.ts'

// every migration runs, and there are more of them each week
setDefaultTimeout(60_000)

const ADMIN_URL = testAdminUrl()
const folders: string[] = []
afterAll(() => {
  for (const dir of folders) rmSync(dir, { recursive: true, force: true })
})

/** A copy of the real migrations folder without its last `drop` files, as an earlier release had it. */
function earlierRelease(drop: number): string {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-migrations-earlier-'))
  folders.push(dir)
  cpSync(MIGRATIONS_DIR, dir, { recursive: true })
  for (const file of readdirSync(dir).filter(f => f.endsWith('.sql')).sort().slice(-drop)) rmSync(join(dir, file))
  return dir
}

async function databasesNamed(prefix: string): Promise<string[]> {
  const { SQL } = await import('bun')
  const admin = new SQL(ADMIN_URL, { max: 1 })
  try {
    const rows = await admin`select datname from pg_database where datname like ${`${prefix}%`}`
    return rows.map((r: { datname: string }) => r.datname)
  } finally {
    await admin.close()
  }
}

describe('migrations-forward.ts', () => {
  const files = readMigrationFiles()

  test('from an earlier release: only the new files apply, the earlier release sees nothing of its own pending, and the scratch database is dropped', async () => {
    const lines: string[] = []
    const result = await migrateForward({ adminUrl: ADMIN_URL, baseDir: earlierRelease(3), print: line => lines.push(line) })
    expect(result.problems).toEqual([])
    expect(result.ok).toBe(true)
    expect(result.previous).toBe(files.length - 3)
    expect(result.applied).toEqual(files.slice(-3).map(f => f.file))
    expect(lines).toContain(`previous release: ${files.length - 3} migrations applied`)
    expect(lines).toContain('previous release on the newer schema: nothing of its own pending, 3 newer migrations it accepts as a newer release\'s')
    expect(lines).toContain('expand-and-contract rules against the previous release: passed')
    expect(await databasesNamed('nexgile_verify_forward_')).toEqual([])
  })

  test('a file the earlier release applied and this release changed fails the check', async () => {
    const base = earlierRelease(1)
    const changed = mkdtempSync(join(tmpdir(), 'nexgile-migrations-changed-'))
    folders.push(changed)
    cpSync(MIGRATIONS_DIR, changed, { recursive: true })
    const first = files[0]!
    writeFileSync(join(changed, first.file), `${first.sql}\n-- edited after it shipped\n`)
    const result = await migrateForward({ adminUrl: ADMIN_URL, baseDir: base, dir: changed, print: () => {} })
    expect(result.ok).toBe(false)
    expect(result.problems.join('\n')).toContain('migrate up from the previous release failed (exit 2)')
    expect(await databasesNamed('nexgile_verify_forward_')).toEqual([])
  })

  test('the previous release\'s folder comes from git', () => {
    const dir = migrationsAt('HEAD')
    folders.push(join(dir, '..', '..', '..'))
    expect(existsSync(join(dir, files[0]!.file))).toBe(true)
    expect(readMigrationFiles(dir).map(f => f.file)).toEqual(readMigrationFiles(MIGRATIONS_DIR).map(f => f.file).filter(f => existsSync(join(dir, f))))
    expect(() => migrationsAt('HEAD; rm -rf /')).toThrow('is not a git ref')
  })
})
