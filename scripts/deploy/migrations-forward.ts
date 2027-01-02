#!/usr/bin/env bun
/**
 * The deploy's migrations, checked the way a deploy meets them (OPS-03 steps 4.3 and 5): not from an empty database,
 * but from the schema the previous release left.
 *
 *   TEST_DATABASE_URL=<admin url> bun scripts/deploy/migrations-forward.ts --base-ref <previous release sha> [--dir <folder>]
 *
 * 1. A scratch database gets the previous release's migrations (`git archive <ref> packages/db/migrations`), as
 *    staging or production holds them.
 * 2. This release's `migrate up` runs on it, as the migrations Job does: only the new files apply, each under the
 *    advisory lock with lock_timeout 5 s and statement_timeout 15 min, and a second run applies nothing.
 * 3. The previous release against the newer schema, as during a rolling update and after a rollback: every file it
 *    knows is applied and unchanged, nothing of its own is pending, and the newer files are ones its startup check
 *    accepts as a newer release's (`checkMigrations`'s `unknown`).
 * 4. The expand-and-contract rules between the two releases (`migrate verify --base-dir`, which cloud-ci.yml runs
 *    on every pull request) hold.
 *
 * Then it looks whether the pages that are open while the release goes out can go on asking and reading (open-pages.ts), which needs no database.
 *
 * The scratch database is dropped at the end, also on failure. Exit 0 when every step holds, 1 otherwise.
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { SQL } from 'bun'
import { MIGRATIONS_DIR, migrationStatus, readMigrationFiles, runMigrations, verifyMigrations } from '../../packages/db/src/migrate.ts'
import { dropDatabase, testAdminUrl } from '../../packages/db/src/testing.ts'
import { withCredentials } from '../../packages/db/src/url.ts'
import { openPages } from './open-pages.ts'

export const ROOT = resolve(import.meta.dir, '..', '..')

/** The migrations folder of a commit, unpacked into a temporary folder. */
export function migrationsAt(ref: string, root = ROOT): string {
  if (!/^[0-9a-zA-Z._/~^-]+$/.test(ref)) throw new Error(`--base-ref ${JSON.stringify(ref)} is not a git ref`)
  const out = mkdtempSync(join(tmpdir(), 'migrations-base-'))
  const archive = spawnSync('git', ['archive', '--format=tar', ref, 'packages/db/migrations'], { cwd: root, maxBuffer: 256 * 1024 * 1024 })
  if (archive.status !== 0) throw new Error(`git archive ${ref} packages/db/migrations failed: ${archive.stderr.toString().trim()}`)
  const unpack = spawnSync('tar', ['-x', '-C', out], { input: archive.stdout })
  if (unpack.status !== 0) throw new Error(`unpacking the migrations of ${ref} failed: ${unpack.stderr.toString().trim()}`)
  return join(out, 'packages', 'db', 'migrations')
}

export interface ForwardResult {
  ok: boolean
  previous: number
  applied: string[]
  problems: string[]
}

export async function migrateForward(options: { adminUrl: string; baseDir: string; dir?: string; print?: (line: string) => void }): Promise<ForwardResult> {
  const print = options.print ?? (line => console.log(line))
  const dir = options.dir ?? MIGRATIONS_DIR
  const problems: string[] = []
  const previous = readMigrationFiles(options.baseDir)
  const current = readMigrationFiles(dir)
  const name = `nexgile_verify_forward_${process.pid}_${Date.now().toString(36)}`
  const admin = new SQL(withCredentials(options.adminUrl, { database: 'postgres' }), { max: 1 })
  let applied: string[] = []
  try {
    await admin.unsafe(`create database "${name}"`)
    const url = withCredentials(options.adminUrl, { database: name })
    const quiet = { print: () => {}, report: () => {} }

    // 1. The previous release's schema
    const before = await runMigrations({ url, dir: options.baseDir, env: 'test', ...quiet })
    if (before.code !== 0) {
      problems.push(`the previous release's ${previous.length} migrations did not apply (exit ${before.code})`)
      return { ok: false, previous: previous.length, applied, problems }
    }
    print(`previous release: ${previous.length} migrations applied`)

    // 2. This release's migrate up, twice
    const events: string[] = []
    const up = await runMigrations({ url, dir, env: 'production', print: () => {}, report: e => events.push(`${e.level} ${e.msg}`) })
    applied = up.applied
    if (up.code !== 0) problems.push(`migrate up from the previous release failed (exit ${up.code}): ${events.filter(e => e.startsWith('error')).join('; ')}`)
    const expected = current.filter(f => !previous.some(p => p.id === f.id)).map(f => f.file)
    if (up.applied.join() !== expected.join()) problems.push(`migrate up applied ${up.applied.join(', ') || 'nothing'}; the new files are ${expected.join(', ') || 'none'}`)
    print(`this release: ${up.applied.length} new migrations applied${up.applied.length ? ` (${up.applied.join(', ')})` : ''}`)
    const again = await runMigrations({ url, dir, env: 'production', ...quiet })
    if (again.code !== 0 || again.applied.length) problems.push(`a second migrate up was not a no-op (exit ${again.code}, applied ${again.applied.join(', ') || 'nothing'})`)

    // 3. The previous release against the newer schema
    const status = await migrationStatus({ url, dir: options.baseDir, print: () => {} })
    if (status.code !== 0) problems.push(`the previous release reads the newer schema with exit ${status.code} (a file it knows changed)`)
    if (status.pending.length) problems.push(`the previous release would see its own ${status.pending.map(p => p.file).join(', ')} as pending`)
    const unknown = status.applied.filter(a => !previous.some(p => p.id === a.id)).length
    print(`previous release on the newer schema: nothing of its own pending, ${unknown} newer migrations it accepts as a newer release's`)

    // 4. Expand and contract between the two
    const lines: string[] = []
    const verify = await verifyMigrations({ url: options.adminUrl, dir, baseDir: options.baseDir, print: line => lines.push(line) })
    if (verify.code !== 0) problems.push(`migrate verify --base-dir failed (exit ${verify.code}): ${verify.problems.join('; ')}`)
    else print('expand-and-contract rules against the previous release: passed')
  } finally {
    await admin.close().catch(() => {})
    await dropDatabase(options.adminUrl, name).catch(error => problems.push(`dropping ${name} failed: ${(error as Error).message}`))
  }
  return { ok: problems.length === 0, previous: previous.length, applied, problems }
}

export async function main(argv: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  const at = argv.indexOf('--base-ref')
  const ref = at >= 0 ? argv[at + 1] : undefined
  const dirAt = argv.indexOf('--dir')
  const dir = dirAt >= 0 ? argv[dirAt + 1] : undefined
  if (!ref) {
    console.error('usage: TEST_DATABASE_URL=<admin url> bun scripts/deploy/migrations-forward.ts --base-ref <previous release sha> [--dir <folder>]')
    return 2
  }
  let baseDir: string | undefined
  try {
    baseDir = migrationsAt(ref)
    const result = await migrateForward({ adminUrl: testAdminUrl(env), baseDir, dir })
    for (const problem of result.problems) console.error(`problem: ${problem}`)
    console.log(result.ok ? `Migrations forward from ${ref}: passed` : `Migrations forward from ${ref}: ${result.problems.length} problems`)
    const pages = openPages(ref)
    for (const finding of pages) console.error(`problem: ${finding}`)
    console.log(pages.length === 0 ? `Pages that were open before, from ${ref}: passed` : `Pages that were open before, from ${ref}: ${pages.length} problems (scripts/deploy/open-pages.ts says what to do)`)
    return result.ok && pages.length === 0 ? 0 : 1
  } catch (error) {
    console.error(`error: ${(error as Error).message}`)
    return 1
  } finally {
    if (baseDir) rmSync(resolve(baseDir, '..', '..', '..'), { recursive: true, force: true })
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
