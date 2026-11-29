/** Shared helpers of the packages/db integration tests (run by `bun run test:platform`). */
import { SQL } from 'bun'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { MIGRATIONS_DIR } from '../src/migrate.ts'
import { createTestDatabase, testAdminUrl, type TestDatabase, type TestDatabaseOptions } from '../src/testing.ts'
import { withCredentials } from '../src/url.ts'

export const PACKAGE_DIR = resolve(import.meta.dir, '..')
export const MIGRATE_CLI = join(PACKAGE_DIR, 'src/migrate.ts')

/** The admin URL (fails the test file with the harness message when TEST_DATABASE_URL is missing). */
export const ADMIN_URL = testAdminUrl()

export async function testDb(options: TestDatabaseOptions = {}): Promise<TestDatabase & { admin: SQL }> {
  const t = await createTestDatabase(options)
  const admin = new SQL(t.url, { max: 2 })
  return {
    ...t,
    admin,
    async drop() {
      await admin.close().catch(() => {})
      await t.drop()
    },
  }
}

/** An empty database (no migrations, no Db client), for the migration runner tests. */
export async function emptyDatabase(): Promise<{ url: string; name: string; admin: SQL; drop(): Promise<void> }> {
  const t = await createTestDatabase({ migrate: false, report: false })
  await t.db.close()
  const admin = new SQL(t.url, { max: 2 })
  return {
    url: t.url,
    name: t.name,
    admin,
    async drop() {
      await admin.close().catch(() => {})
      await t.drop()
    },
  }
}

export interface CliRun {
  code: number
  stdout: string
  stderr: string
  ms: number
}

/** Run `bun packages/db/src/migrate.ts <args>` with DATABASE_URL. */
export async function migrateCli(args: string[], url: string | undefined, extraEnv: Record<string, string> = {}): Promise<CliRun> {
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', NEXGILE_ENV: 'test', ...extraEnv }
  if (url !== undefined) env.DATABASE_URL = url
  const started = performance.now()
  const proc = Bun.spawn([process.execPath, MIGRATE_CLI, ...args], { env, stdout: 'pipe', stderr: 'pipe', cwd: PACKAGE_DIR })
  const [stdout, stderr, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited])
  return { code, stdout, stderr, ms: performance.now() - started }
}

/** A copy of the real migrations folder plus extra files, removed by the returned cleanup. */
export function migrationsWith(extra: Record<string, string>, options: { globalTables?: string } = {}): { dir: string; cleanup(): void } {
  const dir = mkdtempSync(join(tmpdir(), 'nexgile-migrations-'))
  cpSync(MIGRATIONS_DIR, dir, { recursive: true })
  for (const [name, text] of Object.entries(extra)) writeFileSync(join(dir, name), text)
  if (options.globalTables !== undefined) writeFileSync(join(dir, 'GLOBAL_TABLES.md'), options.globalTables)
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) }
}

/** The URL of another database on the test server. */
export function databaseUrl(name: string): string {
  return withCredentials(ADMIN_URL, { database: name })
}

/** p-th percentile (0..100) of a list of numbers. */
export function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? 0
}

/** Wait until `check` is true or `timeoutMs` passes; returns whether it became true. */
export async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs: number, stepMs = 10): Promise<boolean> {
  const end = performance.now() + timeoutMs
  while (performance.now() < end) {
    if (await check()) return true
    await Bun.sleep(stepMs)
  }
  return await check()
}

/** The SQLSTATE of a rejected promise (Bun puts it in `errno`). */
export async function sqlStateOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p
    return undefined
  } catch (err) {
    const e = err as { errno?: string; code?: string }
    return e.errno ?? e.code ?? 'no-state'
  }
}
