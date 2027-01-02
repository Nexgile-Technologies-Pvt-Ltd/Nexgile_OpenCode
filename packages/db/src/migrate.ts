/**
 * Migration runner. Forward-only SQL files `migrations/NNNN_name.sql`, applied in order, each in its own transaction
 * (with `lock_timeout` 5 s and `statement_timeout` 15 min), under the advisory lock 727001 so two instances never migrate at once. An applied
 * file is recorded with its sha256; a changed applied file or a missing number stops the run (exit 2). A file whose
 * first line is `-- migrate: no-transaction` (concurrent index builds only, OPS-03) runs one statement at a time
 * outside a transaction, and is recorded once all of them succeeded.
 *
 *   bun packages/db/src/migrate.ts up       apply pending files (DATABASE_URL)
 *   bun packages/db/src/migrate.ts status   list applied and pending files
 *   bun packages/db/src/migrate.ts verify   migrate a scratch database from zero and lint it (RLS, grants, global
 *                                           tables), and check the expand-and-contract rules (migration-rules.ts)
 *
 * Options: `--dir <folder>` reads migrations from another folder (tests). `verify` also takes `--base-dir <folder>`
 * (the base commit's migrations: its unchanged files are not checked again, and a changed or missing one is an
 * error) and `--production-releases <file>` (the git SHAs deployed to production, which `-- contract:` lines must
 * name; scripts/deploy/production-releases.ts writes it). Exit codes: 0 done, 1 failed (a file failed, lock
 * timeout, lint problems, no database), 2 the migration files themselves are wrong.
 */
import { SQL } from 'bun'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Db } from './db.ts'
import { addressProblem } from './addresses.ts'
import { DEV_APP_PASSWORD, DEV_APP_ROLE } from './connect.ts'
import { isConnectionError, sqlState } from './errors.ts'
import { namesOf, untilThrough, watchWaiting } from './in-the-way.ts'
import { tellToLetGo } from './let-go.ts'
import { OWN_SETTINGS } from './pool.ts'
import { databaseName, isPostgresUrl, withCredentials } from './url.ts'
import { ensureVectorIndexes, readVectorSupport, vectorAdvice, type VectorSupport } from './vector.ts'
import { checkExpandContract, isNoTransaction, noTransactionProblems, parseProductionReleases, readBaseFiles, splitStatements } from './migration-rules.ts'

export const MIGRATIONS_DIR = resolve(import.meta.dir, '../migrations')
export const MIGRATION_LOCK_ID = 727001
export const MIGRATION_LOCK_TIMEOUT = '5s'
/** OPS-03 step 4.3: a statement that runs longer is cancelled (a long index build goes CONCURRENTLY, in its own file). */
export const MIGRATION_STATEMENT_TIMEOUT = '15min'
/** How often an instance that waits for another's migration asks for the lock again. */
export const MIGRATION_LOCK_POLL_MS = 100

/**
 * Takes the migration lock, asking again every MIGRATION_LOCK_POLL_MS while another instance holds it. Waiting in
 * `pg_advisory_lock` instead would hold a snapshot the whole time, and the holder's `CREATE INDEX CONCURRENTLY` (a
 * no-transaction file) waits for every older snapshot: PostgreSQL ends that as a deadlock (40P01) and the waiting
 * instance exits 1. Between two attempts this session holds no snapshot.
 */
async function takeMigrationLock(conn: SQL): Promise<void> {
  for (;;) {
    const [row] = (await conn`select pg_try_advisory_lock(${MIGRATION_LOCK_ID}) as ok`) as Array<{ ok: boolean }>
    if (row?.ok) return
    await Bun.sleep(MIGRATION_LOCK_POLL_MS)
  }
}
const FILE_NAME = /^(\d{4})_([a-z0-9_]+)\.sql$/

export interface MigrationFile {
  id: number
  name: string
  file: string
  sql: string
  sha256: string
  /** First line `-- migrate: no-transaction`: run statement by statement outside a transaction. */
  noTransaction: boolean
}

export interface AppliedMigration {
  id: number
  name: string
  sha256: string
}

/** The migration files themselves are wrong (exit 2): bad name, duplicate or missing number, changed applied file. */
export class MigrationFileError extends Error {
  override readonly name = 'MigrationFileError'
}

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}

/** Read and check the migration folder: names, order, no duplicate or missing number. */
export function readMigrationFiles(dir = MIGRATIONS_DIR): MigrationFile[] {
  if (!existsSync(dir)) throw new MigrationFileError(`migrations folder not found: ${dir}`)
  const files: MigrationFile[] = []
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.sql')) continue
    const m = FILE_NAME.exec(file)
    if (!m) throw new MigrationFileError(`${file}: migration files are named NNNN_name.sql (four digits, lower case, underscores)`)
    const text = readFileSync(join(dir, file), 'utf8')
    const problems = noTransactionProblems(file, text)
    if (problems.length > 0) throw new MigrationFileError(problems.join('; '))
    files.push({ id: Number(m[1]), name: m[2]!, file, sql: text, sha256: sha256(text), noTransaction: isNoTransaction(text) })
  }
  return checkSequence(files)
}

/** Files sorted by id; throws on a duplicate id or a gap (0001, 0003). */
export function checkSequence(files: MigrationFile[]): MigrationFile[] {
  const sorted = [...files].sort((a, b) => a.id - b.id)
  for (let i = 0; i < sorted.length; i++) {
    const f = sorted[i]!
    if (i > 0 && sorted[i - 1]!.id === f.id) throw new MigrationFileError(`two migration files have number ${pad(f.id)}: ${sorted[i - 1]!.file} and ${f.file}`)
    if (f.id !== i + 1) throw new MigrationFileError(`migration ${pad(i + 1)} is missing (found ${f.file} instead)`)
  }
  return sorted
}

export function pad(id: number): string {
  return String(id).padStart(4, '0')
}

/**
 * The one exception to "an applied file never changes": a migration edited after it merged but before staging or
 * production ran it, by number, with the sha256 of each earlier copy. Only a developer's own database (`--local-db`,
 * the Docker stack, a test database kept between runs) can hold such a copy; `up` records the current copy for it
 * instead of stopping, and a later migration repairs what the earlier copy did differently. Never list a migration
 * that staging or production ran.
 */
export const SUPERSEDED_SHA256: Readonly<Record<number, readonly string[]>> = {
  // AGT-9's first 0140 built its partial index inside the transaction (#800); 0145 drops it and builds it concurrently.
  140: ['e6456a1a8867c294a9d9c1225c637feaab95d4694f3d13fb1dfbd84f52e28cea'],
  // UX-1's first 0142 and SYNC-4's first 0144 built their partial indexes inside the transaction (#803); 0147 drops
  // them and builds them concurrently. A database that ran those copies (a developer's stack, staging) goes on (#817).
  142: ['6a61238296600f95dad45020598a4e8fb4ff3cb57b7a0d59146a5f27ce695842'],
  144: ['b0cc8ed7b3d7e61080334f67b3efc39cb8400fe8c2dd58a9547df4f0cbdb370f'],
  // The first copies of these five built an index on a table in use inside the transaction (#1979); 0568 drops those
  // indexes and builds them concurrently.
  511: ['d088884a591a355896189a201c598baccf729fa5666600f3f31296cb0845bcc8'],
  539: ['6d3256aaff3c624a7fe3aca2e7879a84ca2e80e78e62018911649058478434ff'],
  543: ['f58171762e103d72a59710631c2741be0d629b61f694c61d440e4ae179bfc3f3'],
  544: ['5b27c33422c0abc97e8ac584119282fee9f07f9866ac5e62cdc607318cac256c'],
  565: ['d28810a2b0ab62857fbee2273478fff5a7d4b45887c6ffcf994b4babfb8b1da3'],
}

export interface MigrationPlan {
  pending: MigrationFile[]
  /** Applied rows whose file changed since. */
  changed: MigrationFile[]
  /** Applied rows that hold an earlier copy listed in SUPERSEDED_SHA256: `up` records the current copy. */
  superseded: MigrationFile[]
  /** Applied ids with no file here (a newer release migrated this database). */
  unknown: AppliedMigration[]
}

/** Compare the files with the applied rows. */
export function planMigrations(
  files: MigrationFile[],
  applied: AppliedMigration[],
  supersededSha256: Readonly<Record<number, readonly string[]>> = SUPERSEDED_SHA256,
): MigrationPlan {
  const byId = new Map(applied.map((a) => [a.id, a]))
  const fileIds = new Set(files.map((f) => f.id))
  const differs = files.filter((f) => byId.has(f.id) && byId.get(f.id)!.sha256 !== f.sha256)
  const earlierCopy = (f: MigrationFile) => supersededSha256[f.id]?.includes(byId.get(f.id)!.sha256) ?? false
  return {
    pending: files.filter((f) => !byId.has(f.id)),
    changed: differs.filter((f) => !earlierCopy(f)),
    superseded: differs.filter(earlierCopy),
    unknown: applied.filter((a) => !fileIds.has(a.id)).sort((a, b) => a.id - b.id),
  }
}

export interface RunOptions {
  url: string
  dir?: string
  /** NEXGILE_ENV: development and test may create a missing database and set the dev password of nexgile_app. */
  env?: string
  /** Output lines (default: console.log). */
  print?(line: string): void
  /**
   * How often a file begins again when other work was in its way (a deadlock, or a lock that it did not get in time). Nothing of it is there then, and
   * whoever waited behind it goes first. Default 1: the first time ends the run, and whoever started it decides.
   */
  tries?: number
  /** Before it begins again: how long it leaves the tables alone at most, while those who were in its way (a copy, a long report) are still at it. Default ASIDE_MS. */
  asideMs?: number
  /** Settings of PostgreSQL for the connection that runs the files, beside our own. */
  settings?: Record<string, string>
  /** Structured output, one call per line (default: prints `msg` through `print`). The CLI's JSON mode uses it. */
  report?(event: MigrationEvent): void
}

/** One line of `up`: `msg` is the text line; `event` and the other fields are for log search. */
export interface MigrationEvent {
  level: 'info' | 'warn' | 'error'
  event:
    | 'migration_applied'
    | 'migration_failed'
    | 'migration_waits'
    | 'migration_changed'
    | 'migration_unknown'
    | 'migration_superseded'
    | 'migrations_up_to_date'
    | 'database_created'
    | 'vector_created'
    | 'vector_index_created'
    | 'vector_index_failed'
    | 'vector_index_left'
    // from the Runtime alone, whose database a company makes itself
    | 'database_letters'
    | 'vector_missing'
    | 'migrate_error'
  msg: string
  migration?: string
  duration_ms?: number
  database?: string
}

export interface RunResult {
  code: 0 | 1 | 2
  applied: string[]
}

/** deadlock_detected, lock_not_available, serialization_failure: other work was in the way, and PostgreSQL took back what the file had done. */
const LOCK_NOT_AVAILABLE = '55P03'
const IN_THE_WAY = new Set(['40P01', LOCK_NOT_AVAILABLE, '40001'])
/** The tables that a file changes with `alter table`, each once, in the order of the file. Those that it makes itself are among them. */
export const alteredTables = (sql: string): string[] => [...new Set([...sql.replace(/--.*$/gm, '').matchAll(/\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([a-z_][a-z0-9_]*)/gi)].map(([, table]) => table!.toLowerCase()))]
/** From a quarter of a second up to five seconds between two tries, never two programs at the same moment. */
const pauseBefore = (next: number): number => Math.min(5_000, 125 * 2 ** next) * (0.75 + Math.random() / 2)
/** How long a file leaves the tables alone, before it tries again, while those who were in its way are still in the same transaction. */
const ASIDE_MS = 30_000

const BOOTSTRAP = `create table if not exists schema_migrations (
  id int primary key, name text not null, sha256 text not null,
  applied_at timestamptz not null default now(), duration_ms int not null)`

function relaxedEnv(env: string | undefined): boolean {
  return !env || env === 'development' || env === 'test'
}

function describe(err: unknown): string {
  if (isConnectionError(err)) return 'cannot connect to the database'
  const message = err instanceof Error ? err.message : String(err)
  const state = sqlState(err)
  return state ? `${message} (SQLSTATE ${state})` : message
}

/** The same for what ends a run: a wrong address is told with its machine and what to do. */
const describeAt = async (err: unknown, url: string): Promise<string> => (await addressProblem(err, 'DATABASE_URL', url))?.message ?? describe(err)

/** Create the database of `url` when it does not exist (development and test only). */
export async function ensureDatabase(url: string): Promise<boolean> {
  const name = databaseName(url)
  if (!name || !/^[A-Za-z0-9_]{1,63}$/.test(name)) throw new Error('DATABASE_URL must name a database of letters, digits and underscores')
  const probe = new SQL(url, { max: 1, connectionTimeout: 5 })
  try {
    await probe`select 1`
    return false
  } catch (err) {
    if (sqlState(err) !== '3D000') throw err
  } finally {
    await probe.close().catch(() => {})
  }
  const admin = new SQL(withCredentials(url, { database: 'postgres' }), { max: 1, connectionTimeout: 5 })
  try {
    // A database name cannot be a bound parameter; `name` matched ^[A-Za-z0-9_]{1,63}$ above (OPS-05 custom rules).
    // nosemgrep: sql-built-from-strings
    await admin.unsafe(`create database "${name}"`)
    return true
  } catch (err) {
    if (sqlState(err) === '42P04') return false // created by a concurrent run
    throw err
  } finally {
    await admin.close().catch(() => {})
  }
}

/** Apply pending migrations. Never throws: returns the exit code and prints what happened. */
export async function runMigrations(options: RunOptions): Promise<RunResult> {
  const print = options.print ?? ((line: string) => console.log(line))
  const report = options.report ?? ((e: MigrationEvent) => print(e.msg))
  const fail = (msg: string) => report({ level: 'error', event: 'migrate_error', msg: `error: ${msg}` })
  const applied: string[] = []
  let files: MigrationFile[]
  try {
    files = readMigrationFiles(options.dir)
  } catch (err) {
    fail((err as Error).message)
    return { code: 2, applied }
  }
  if (!isPostgresUrl(options.url)) {
    fail('DATABASE_URL is not set or is not a postgres:// URL')
    return { code: 1, applied }
  }
  const relaxed = relaxedEnv(options.env)
  if (relaxed) {
    try {
      const database = databaseName(options.url) ?? ''
      if (await ensureDatabase(options.url)) report({ level: 'info', event: 'database_created', msg: `created database ${database}`, database })
    } catch (err) {
      fail(await describeAt(err, options.url))
      return { code: 1, applied }
    }
  }

  const sql = new SQL(options.url, { max: 1, connectionTimeout: 10, connection: { ...OWN_SETTINGS, ...options.settings } })
  let conn: Awaited<ReturnType<SQL['reserve']>> | null = null
  try {
    conn = await sql.reserve()
    await tellToLetGo(conn)
    await takeMigrationLock(conn)
    await conn.unsafe(BOOTSTRAP)
    const [{ pid }] = (await conn`select pg_backend_pid() as pid`) as [{ pid: number }]
    const rows = (await conn`select id, name, sha256 from schema_migrations order by id`) as AppliedMigration[]
    const plan = planMigrations(files, rows)
    if (plan.changed.length > 0) {
      for (const f of plan.changed) {
        report({ level: 'error', event: 'migration_changed', msg: `error: ${f.file} was changed after it was applied (sha256 differs); add a new migration instead`, migration: f.file })
      }
      return { code: 2, applied }
    }
    for (const f of plan.superseded) {
      const earlier = rows.find((r) => r.id === f.id)!.sha256
      await conn`update schema_migrations set sha256 = ${f.sha256} where id = ${f.id} and sha256 = ${earlier}`
      report({ level: 'info', event: 'migration_superseded', msg: `note: this database ran an earlier copy of ${f.file}; recorded the current copy (a later migration repairs the difference)`, migration: f.file })
    }
    for (const u of plan.unknown) {
      const migration = `${pad(u.id)}_${u.name}.sql`
      report({ level: 'info', event: 'migration_unknown', msg: `note: migration ${pad(u.id)}_${u.name} is applied but not in this release (a newer release ran it)`, migration })
    }
    // before the files, so that a database made here has the extension from its first migration on
    if (relaxed) await createVectorExtension(conn, report)
    if (plan.pending.length === 0) report({ level: 'info', event: 'migrations_up_to_date', msg: 'nothing to apply' })
    for (const f of plan.pending) {
      const how = f.noTransaction ? ' (outside a transaction)' : ''
      for (let tried = 1; ; tried++) {
        const waiting = watchWaiting(options.url, pid)
        const started = performance.now()
        try {
          const ms = f.noTransaction ? await applyWithoutTransaction(conn, f, started) : await applyInTransaction(conn, f, started, tried > 1)
          applied.push(f.file)
          report({ level: 'info', event: 'migration_applied', msg: `applied ${f.file} in ${ms} ms${how}`, migration: f.file, duration_ms: ms })
          break
        } catch (err) {
          const tries = options.tries ?? 1
          const holders = sqlState(err) === LOCK_NOT_AVAILABLE ? waiting.who() : []
          const by = holders.length > 0 ? `. In its way: ${namesOf(holders)}` : ''
          if (tried < tries && IN_THE_WAY.has(sqlState(err) ?? '')) {
            report({ level: 'info', event: 'migration_waits', msg: `${f.file} begins again, because other work was in its way: ${describe(err)}, ${tried} of ${tries}${by}`, migration: f.file })
            await Bun.sleep(pauseBefore(tried))
            await untilThrough(conn, holders, options.asideMs ?? ASIDE_MS)
            continue
          }
          const rest = f.noTransaction ? ' (outside a transaction: the statements before it stay applied, and the next run starts this file again from the top)' : ''
          report({ level: 'error', event: 'migration_failed', msg: `failed ${f.file}: ${describe(err)}${rest}${by}`, migration: f.file })
          return { code: 1, applied }
        } finally {
          await waiting.stop()
        }
      }
    }
    if (relaxed) await setDevAppPassword(conn)
    const advice = vectorAdvice(await readVectorSupport(conn))
    if (advice) report({ level: 'warn', event: 'vector_missing', msg: `note: ${advice}` })
    else await makeVectorIndexes(conn, report)
    return { code: 0, applied }
  } catch (err) {
    fail(await describeAt(err, options.url))
    return { code: 1, applied }
  } finally {
    if (conn) {
      await conn`select pg_advisory_unlock(${MIGRATION_LOCK_ID})`.catch(() => {})
      conn.release()
    }
    await sql.close().catch(() => {})
  }
}

/**
 * A file in a transaction of its own, with the schema_migrations row. A failure leaves nothing of it. Answers how many milliseconds it took.
 * `locksFirst`: it takes the tables that it changes before anything else. A file whose new table refers to `runs`, and that changes `runs` later, wants a
 * stronger lock on what it holds already, and every transaction that has read `runs` and writes to it ends with it as a deadlock.
 */
async function applyInTransaction(conn: SQL, f: MigrationFile, started: number, locksFirst: boolean): Promise<number> {
  try {
    // Manual BEGIN/COMMIT: on Bun 1.3.10 a failing `reserved.begin()` leaves an unhandled rejection behind.
    await conn`begin`
    // MIGRATION_LOCK_TIMEOUT and MIGRATION_STATEMENT_TIMEOUT are constants of this file, not input (OPS-05 custom rules).
    // nosemgrep: sql-built-from-strings
    await conn.unsafe(`set local lock_timeout = '${MIGRATION_LOCK_TIMEOUT}'`)
    // nosemgrep: sql-built-from-strings
    await conn.unsafe(`set local statement_timeout = '${MIGRATION_STATEMENT_TIMEOUT}'`)
    for (const table of locksFirst ? alteredTables(f.sql) : []) {
      const [there] = await conn`select to_regclass(${table}) is not null as is_there`
      // A name of a migration file in this repository, of letters, digits and underscores (OPS-05 custom rules).
      // nosemgrep: sql-built-from-strings
      if (there.is_there) await conn.unsafe(`lock table ${table} in access exclusive mode`)
    }
    await conn.unsafe(f.sql)
    const ms = Math.round(performance.now() - started)
    await conn`insert into schema_migrations (id, name, sha256, duration_ms) values (${f.id}, ${f.name}, ${f.sha256}, ${ms})`
    await conn`commit`
    return ms
  } catch (err) {
    await conn`rollback`.catch(() => {})
    throw err
  }
}

/**
 * A `-- migrate: no-transaction` file: each statement on its own (CONCURRENTLY cannot run in a transaction), with the
 * session's lock_timeout, then the schema_migrations row. A failure leaves the earlier statements done and no row,
 * so the next try starts the file again from the top (which is why each index is dropped with IF EXISTS first).
 */
async function applyWithoutTransaction(conn: SQL, f: MigrationFile, started: number): Promise<number> {
  try {
    // MIGRATION_LOCK_TIMEOUT and MIGRATION_STATEMENT_TIMEOUT are constants of this file, not input (OPS-05 custom rules).
    // nosemgrep: sql-built-from-strings
    await conn.unsafe(`set lock_timeout = '${MIGRATION_LOCK_TIMEOUT}'`)
    // nosemgrep: sql-built-from-strings
    await conn.unsafe(`set statement_timeout = '${MIGRATION_STATEMENT_TIMEOUT}'`)
    for (const statement of splitStatements(f.sql)) {
      // The statements of a migration file in this repository (OPS-05 custom rules).
      // nosemgrep: sql-built-from-strings
      await conn.unsafe(statement.text)
    }
    const ms = Math.round(performance.now() - started)
    await conn`insert into schema_migrations (id, name, sha256, duration_ms) values (${f.id}, ${f.name}, ${f.sha256}, ${ms})`
    return ms
  } finally {
    await conn.unsafe('reset lock_timeout').catch(() => {})
    await conn.unsafe('reset statement_timeout').catch(() => {})
  }
}

/**
 * Development and test: let `nexgile_app` log in with the local password, when the migrating user may do that. OPS-06's
 * dump role gets the same password and read-only transactions, so the local stack runs the dump job as it runs in
 * staging (docs/cloud/backups.md).
 */
async function setDevAppPassword(conn: SQL): Promise<void> {
  const [me] = await conn`select rolsuper, rolcreaterole from pg_roles where rolname = current_user`
  if (!me?.rolsuper && !me?.rolcreaterole) return
  // Both are constants of connect.ts for development and test, not input (OPS-05 custom rules).
  // nosemgrep: sql-built-from-strings
  await conn.unsafe(`alter role ${DEV_APP_ROLE} login password '${DEV_APP_PASSWORD}'`)
  if ((await conn`select 1 from pg_roles where rolname = ${BACKUP_ROLE}`).length === 0) return
  // nosemgrep: sql-built-from-strings
  await conn.unsafe(`alter role ${BACKUP_ROLE} login password '${DEV_APP_PASSWORD}'`)
  // nosemgrep: sql-built-from-strings
  await conn.unsafe(`alter role ${BACKUP_ROLE} set default_transaction_read_only = on`)
}

/**
 * Development and test, where the migrating user is a superuser: creates pgvector when the server has it (LNG-1.1).
 * Staging and production create it when they are set up (infra/db/bootstrap-roles.sql). A failure is no reason to stop:
 * the run ends with the note of what is missing.
 */
async function createVectorExtension(conn: SQL, report: (e: MigrationEvent) => void): Promise<void> {
  const support: VectorSupport = await readVectorSupport(conn)
  if (support.state !== 'not_created') return
  const [me] = await conn`select rolsuper from pg_roles where rolname = current_user`
  if (!me?.rolsuper) return
  try {
    await conn`create extension if not exists vector`
    report({ level: 'info', event: 'vector_created', msg: `created the extension vector ${support.offered}` })
  } catch {
    // reported at the end by vectorAdvice
  }
}

/**
 * The indexes of search by meaning (LNG-1.2), which no migration can make, with the lock and time rules of a
 * `no-transaction` file. A failure stops nothing: the search reads the vectors one by one until the next run made them.
 */
async function makeVectorIndexes(conn: SQL, report: (e: MigrationEvent) => void): Promise<void> {
  try {
    // MIGRATION_LOCK_TIMEOUT and MIGRATION_STATEMENT_TIMEOUT are constants of this file, not input (OPS-05 custom rules).
    // nosemgrep: sql-built-from-strings
    await conn.unsafe(`set lock_timeout = '${MIGRATION_LOCK_TIMEOUT}'`)
    // nosemgrep: sql-built-from-strings
    await conn.unsafe(`set statement_timeout = '${MIGRATION_STATEMENT_TIMEOUT}'`)
    for (const name of await ensureVectorIndexes(conn)) report({ level: 'info', event: 'vector_index_created', msg: `created the index ${name}` })
  } catch (err) {
    report({ level: 'warn', event: 'vector_index_failed', msg: `note: the index of search by meaning could not be made, the next run tries again: ${describe(err)}` })
  } finally {
    await conn.unsafe('reset lock_timeout').catch(() => {})
    await conn.unsafe('reset statement_timeout').catch(() => {})
  }
}

export interface StatusResult {
  code: 0 | 1 | 2
  applied: AppliedMigration[]
  pending: MigrationFile[]
}

export async function migrationStatus(options: RunOptions): Promise<StatusResult> {
  const print = options.print ?? ((line: string) => console.log(line))
  let files: MigrationFile[]
  try {
    files = readMigrationFiles(options.dir)
  } catch (err) {
    print(`error: ${(err as Error).message}`)
    return { code: 2, applied: [], pending: [] }
  }
  const sql = new SQL(options.url, { max: 1, connectionTimeout: 10, connection: OWN_SETTINGS })
  try {
    const exists = (await sql`select to_regclass('public.schema_migrations') as t`)[0]?.t
    const rows = exists ? ((await sql`select id, name, sha256 from schema_migrations order by id`) as AppliedMigration[]) : []
    const plan = planMigrations(files, rows)
    const note = (id: number) => (plan.changed.some((c) => c.id === id) ? ' (file changed since)' : plan.superseded.some((c) => c.id === id) ? ' (an earlier copy; up records the current one)' : '')
    for (const r of rows) print(`applied ${pad(r.id)}_${r.name}.sql${note(r.id)}`)
    for (const p of plan.pending) print(`pending ${p.file}`)
    if (rows.length === 0 && plan.pending.length === 0) print('no migrations')
    return { code: plan.changed.length > 0 ? 2 : 0, applied: rows, pending: plan.pending }
  } catch (err) {
    print(`error: ${await describeAt(err, options.url)}`)
    return { code: 1, applied: [], pending: [] }
  } finally {
    await sql.close().catch(() => {})
  }
}

/**
 * Tables that may hold rows with a null `org_id` (their policy allows it only outside withOrg): platform rows,
 * `objects` rows of a person's own export (PLT-17 `personal_export`, visible only through withUser for that person),
 * a person's preferences for every organisation (PLT-12 `notification_preferences`), and a person's own export
 * requests (OPS-07 `data_exports`, as their objects).
 */
export const PLATFORM_ROW_TABLES = ['audit_events', 'jobs', 'objects', 'notification_preferences', 'data_exports']
/**
 * Tables where the app may only insert and read (spec_activity: SPC-01, its rows go only with their project or spec;
 * email_outbox: PLT-12, the email.send job updates it through the system role; usage_events: PLT-11, a measured
 * fact is never changed, usage.reconcile corrects the rollups instead; approval_signatures: SGN-11, nobody changes a
 * signature).
 */
export const INSERT_ONLY_TABLES = ['audit_events', 'spec_activity', 'email_outbox', 'usage_events', 'approval_signatures']
/**
 * Tables that the app only reads (SEE-6): what is counted from the audit log, and what a check of its seal found. A task of the platform writes them, so nobody who
 * is served by the app can make a broken log look whole. Triggers write `audit_names`, what a thing was called that an entry names (END-5, #2522). Of `audit_proofs` the app may insert the columns that ask for a check, and not the ones that say how it ended.
 */
export const READ_ONLY_TABLES = ['audit_counted', 'audit_day_actors', 'audit_day_counts', 'audit_month_actors', 'audit_names', 'audit_person_countries', 'audit_person_quarters', 'audit_proofs']
const APP_ROLE = 'nexgile_app'
const PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] as const
/**
 * The policy that lets the migrator and the system role see and write every row of a table with row-level security,
 * so neither needs BYPASSRLS, which managed PostgreSQL services restrict (0049_platform_roles_policy.sql; D7 in
 * ADR 0007). Every migration that enables row-level security on a table adds it in the same file.
 */
export const PLATFORM_ROLES_POLICY = 'platform_roles'
export const PLATFORM_ROLES = ['nexgile_migrator', 'nexgile_system'] as const
export const PLATFORM_ROLES_POLICY_SQL = (table: string) =>
  `create policy ${PLATFORM_ROLES_POLICY} on ${table} as permissive for all to ${PLATFORM_ROLES.join(', ')} using (true) with check (true);`

/**
 * OPS-06's dump role (0081_backup_role.sql): SELECT on every table and sequence, nothing else, and on every table with
 * row-level security the `backup_read` policy, so `pg_dump --enable-row-security` as this role sees every row and can
 * change none. Every migration that enables row-level security on a table adds the policy in the same file.
 */
export const BACKUP_ROLE = 'nexgile_backup'
export const BACKUP_READ_POLICY = 'backup_read'
export const BACKUP_READ_POLICY_SQL = (table: string) => `create policy ${BACKUP_READ_POLICY} on ${table} as permissive for select to ${BACKUP_ROLE} using (true);`

/** True when a `pg_policies` row is exactly the backup read policy (permissive, select, the backup role, true). */
export function isBackupReadPolicy(p: { policyname: string; permissive?: string; cmd?: string; roles?: string[] | string; qual: string | null; with_check: string | null }): boolean {
  const roles = typeof p.roles === 'string' ? p.roles.replace(/^\{|\}$/g, '').split(',').filter(Boolean) : (p.roles ?? [])
  return p.policyname === BACKUP_READ_POLICY && (p.permissive ?? 'PERMISSIVE') === 'PERMISSIVE' && p.cmd === 'SELECT' && roles.join(',') === BACKUP_ROLE && p.qual === 'true' && p.with_check === null
}

/** True when a `pg_policies` row is exactly the platform roles policy (permissive, all commands, both roles, true). */
export function isPlatformRolesPolicy(p: { policyname: string; permissive?: string; cmd?: string; roles?: string[] | string; qual: string | null; with_check: string | null }): boolean {
  const roles = typeof p.roles === 'string' ? p.roles.replace(/^\{|\}$/g, '').split(',').filter(Boolean) : (p.roles ?? [])
  return (
    p.policyname === PLATFORM_ROLES_POLICY &&
    (p.permissive ?? 'PERMISSIVE') === 'PERMISSIVE' &&
    (p.cmd ?? 'ALL') === 'ALL' &&
    [...roles].sort().join(',') === [...PLATFORM_ROLES].sort().join(',') &&
    p.qual === 'true' &&
    p.with_check === 'true'
  )
}

/** Table names listed in GLOBAL_TABLES.md (first column, in backticks). */
export function readGlobalTables(dir = MIGRATIONS_DIR): Set<string> {
  const path = join(dir, 'GLOBAL_TABLES.md')
  const names = new Set<string>()
  if (!existsSync(path)) return names
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const m = /^\|\s*`([a-z_][a-z0-9_]*)`\s*\|/.exec(line)
    if (m) names.add(m[1]!)
  }
  return names
}

/** Check the RLS convention, the grants and the global table list on a migrated database. Returns problems. */
export async function lintSchema(sql: SQL, globalTables: Set<string>): Promise<string[]> {
  const problems: string[] = []
  const tables = (await sql`
    select c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as forced,
      (select a.attnotnull from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped) as org_id_not_null,
      exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'org_id' and not a.attisdropped) as has_org_id,
      exists (
        select 1 from pg_index i join pg_attribute a on a.attrelid = c.oid and a.attnum = i.indkey[0]
        where i.indrelid = c.oid and a.attname = 'org_id') as org_id_index
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
    order by c.relname`) as Array<{ name: string; rls: boolean; forced: boolean; org_id_not_null: boolean | null; has_org_id: boolean; org_id_index: boolean }>
  const policies = (await sql`select tablename, policyname, permissive, cmd, roles::text[] as roles, qual, with_check from pg_policies where schemaname = 'public'`) as Array<{
    tablename: string
    policyname: string
    permissive: string
    cmd: string
    roles: string[] | string
    qual: string | null
    with_check: string | null
  }>
  const roleExists = (await sql`select 1 from pg_roles where rolname = ${APP_ROLE}`).length > 0
  if (!roleExists) problems.push(`role ${APP_ROLE} does not exist`)
  // From 0081 on (OPS-06): the dump role reads every row and writes nothing
  const backupRole = (await sql`select 1 from pg_roles where rolname = ${BACKUP_ROLE}`).length > 0 && (await sql`select 1 from schema_migrations where id >= 81`).length > 0

  for (const t of tables) {
    const own = policies.filter((p) => p.tablename === t.name)
    if (t.rls) {
      const platform = own.find((p) => p.policyname === PLATFORM_ROLES_POLICY)
      if (!platform) problems.push(`${t.name}: has row-level security but no ${PLATFORM_ROLES_POLICY} policy; add \`${PLATFORM_ROLES_POLICY_SQL(t.name)}\``)
      else if (!isPlatformRolesPolicy(platform)) problems.push(`${t.name}: the ${PLATFORM_ROLES_POLICY} policy must be \`${PLATFORM_ROLES_POLICY_SQL(t.name)}\``)
      if (backupRole) {
        const backup = own.find((p) => p.policyname === BACKUP_READ_POLICY)
        if (!backup) problems.push(`${t.name}: has row-level security but no ${BACKUP_READ_POLICY} policy, so OPS-06's dump would miss its rows; add \`${BACKUP_READ_POLICY_SQL(t.name)}\``)
        else if (!isBackupReadPolicy(backup)) problems.push(`${t.name}: the ${BACKUP_READ_POLICY} policy must be \`${BACKUP_READ_POLICY_SQL(t.name)}\``)
      }
    }
    if (backupRole) {
      const [grants] = (await sql`select has_table_privilege(${BACKUP_ROLE}, ${`public.${t.name}`}, 'SELECT') as can_read,
        has_table_privilege(${BACKUP_ROLE}, ${`public.${t.name}`}, 'INSERT, UPDATE, DELETE, TRUNCATE') as can_write`) as Array<{ can_read: boolean; can_write: boolean }>
      if (!grants?.can_read) problems.push(`${t.name}: ${BACKUP_ROLE} lacks SELECT (OPS-06's dump would fail)`)
      if (grants?.can_write) problems.push(`${t.name}: ${BACKUP_ROLE} must only read`)
    }
    for (const p of own) {
      const roles = typeof p.roles === 'string' ? p.roles.replace(/^\{|\}$/g, '').split(',') : p.roles
      if (p.policyname !== PLATFORM_ROLES_POLICY && roles.some((r) => (PLATFORM_ROLES as readonly string[]).includes(r))) {
        problems.push(`${t.name}: policy ${p.policyname} names ${roles.join(', ')}; only ${PLATFORM_ROLES_POLICY} may name the platform roles`)
      }
      if (p.policyname !== BACKUP_READ_POLICY && roles.includes(BACKUP_ROLE)) problems.push(`${t.name}: policy ${p.policyname} names ${BACKUP_ROLE}; only ${BACKUP_READ_POLICY} may`)
    }
    const isolation = own.find((p) => p.policyname === 'org_isolation')
    if (t.name === 'organizations') {
      if (!t.rls || !t.forced) problems.push('organizations: row-level security must be enabled and forced')
      if (!isolation || !/\bid\b/.test(isolation.qual ?? '') || !(isolation.qual ?? '').includes('app.org_id')) {
        problems.push('organizations: needs the org_isolation policy on id = app.org_id')
      }
      continue
    }
    if (!t.has_org_id) {
      if (!globalTables.has(t.name)) problems.push(`${t.name}: has no org_id column and is not listed in GLOBAL_TABLES.md`)
      continue
    }
    if (!t.rls) problems.push(`${t.name}: has org_id but row-level security is not enabled`)
    if (!t.forced) problems.push(`${t.name}: has org_id but row-level security is not forced`)
    if (!isolation) problems.push(`${t.name}: has org_id but no org_isolation policy`)
    else if (!(isolation.qual ?? '').includes('app.org_id') || !(isolation.with_check ?? '').includes('app.org_id')) {
      problems.push(`${t.name}: the org_isolation policy must compare org_id with app.org_id in using and with check`)
    }
    if (!t.org_id_index) problems.push(`${t.name}: needs an index that starts with org_id`)
    if (!t.org_id_not_null && !PLATFORM_ROW_TABLES.includes(t.name)) problems.push(`${t.name}: org_id must be not null`)
    if (roleExists) {
      for (const privilege of PRIVILEGES) {
        const [row] = await sql`select has_table_privilege(${APP_ROLE}, ${`public.${t.name}`}, ${privilege}) as ok`
        const only = READ_ONLY_TABLES.includes(t.name) ? { may: ['SELECT'], words: 'read-only' } : INSERT_ONLY_TABLES.includes(t.name) ? { may: ['SELECT', 'INSERT'], words: 'insert-only' } : null
        const shouldHave = only === null || only.may.includes(privilege)
        if (shouldHave && !row?.ok) problems.push(`${t.name}: ${APP_ROLE} lacks ${privilege}`)
        if (!shouldHave && row?.ok) problems.push(`${t.name}: ${APP_ROLE} must not have ${privilege} (${only.words} table)`)
      }
    }
  }
  return problems
}

export interface VerifyOptions {
  /** A URL whose user may create and drop databases (DATABASE_URL in development and CI). */
  url: string
  dir?: string
  /** The base commit's migrations folder (expand-and-contract rules: its unchanged files are not checked again). */
  baseDir?: string
  /** Git SHAs deployed to production (`-- contract:` lines must name one); undefined when not known. */
  productionReleases?: string[]
  print?(line: string): void
}

/** Migrate a scratch database from zero and lint it; check the expand-and-contract rules (no database needed). */
export async function verifyMigrations(options: VerifyOptions): Promise<{ code: 0 | 1 | 2; problems: string[] }> {
  const print = options.print ?? ((line: string) => console.log(line))
  let files: MigrationFile[]
  let base: Map<string, string> | undefined
  try {
    files = readMigrationFiles(options.dir)
    base = options.baseDir ? readBaseFiles(options.baseDir) : undefined
  } catch (err) {
    print(`error: ${(err as Error).message}`)
    return { code: 2, problems: [(err as Error).message] }
  }
  const rules = checkExpandContract(files, { ...(base ? { base } : {}), ...(options.productionReleases ? { productionReleases: options.productionReleases } : {}) })
  for (const p of rules.fileProblems) print(`error: ${p}`)
  if (rules.fileProblems.length > 0) return { code: 2, problems: rules.fileProblems }
  for (const n of rules.notes) print(`note: ${n}`)
  for (const p of rules.problems) print(`problem: ${p}`)
  print(
    rules.checked.length === 0
      ? 'expand-and-contract rules: no new migration to check'
      : `expand-and-contract rules: ${plural(rules.checked.length, 'new migration')} checked (${rules.checked.join(', ')})`,
  )
  const scratch = `nexgile_verify_${randomBytes(6).toString('hex')}`
  const admin = new SQL(withCredentials(options.url, { database: 'postgres' }), { max: 1, connectionTimeout: 10 })
  const url = withCredentials(options.url, { database: scratch })
  try {
    // `scratch` is nexgile_verify_ and 12 random hex digits, made above (OPS-05 custom rules).
    // nosemgrep: sql-built-from-strings
    await admin.unsafe(`create database "${scratch}"`)
  } catch (err) {
    print(`error: ${await describeAt(err, options.url)}`)
    await admin.close().catch(() => {})
    return { code: 1, problems: [describe(err)] }
  }
  try {
    const lines: string[] = []
    const run = await runMigrations({ url, dir: options.dir, env: 'test', print: (l) => lines.push(l) })
    if (run.code !== 0) {
      for (const l of lines) print(l)
      return { code: run.code, problems: [...rules.problems, ...lines] }
    }
    const sql = new SQL(url, { max: 1 })
    try {
      const problems = [...rules.problems, ...(await lintSchema(sql, readGlobalTables(options.dir)))]
      for (const p of problems.slice(rules.problems.length)) print(`problem: ${p}`)
      print(problems.length === 0 ? `verify passed (${plural(run.applied.length, 'migration')})` : `verify failed: ${plural(problems.length, 'problem')}`)
      return { code: problems.length === 0 ? 0 : 1, problems }
    } finally {
      await sql.close().catch(() => {})
    }
  } finally {
    // The same generated name as the create above (OPS-05 custom rules).
    // nosemgrep: sql-built-from-strings
    await admin.unsafe(`drop database if exists "${scratch}" with (force)`).catch(() => {})
    await admin.close().catch(() => {})
  }
}

export interface MigrationCheck {
  /** Files of this release not applied to the database. */
  pending: string[]
  /** Applied ids this release does not know (a newer release migrated; accepted). */
  unknown: number[]
}

/** For the service at startup: which migrations of this release are missing (through `system('migrations')`). */
export async function checkMigrations(db: Db, dir = MIGRATIONS_DIR): Promise<MigrationCheck> {
  const files = readMigrationFiles(dir)
  const rows = await db.system('migrations', async (tx) => {
    const [t] = await tx.sql`select to_regclass('public.schema_migrations') as t`
    if (!t?.t) return [] as AppliedMigration[]
    return (await tx.sql`select id, name, sha256 from schema_migrations`) as unknown as AppliedMigration[]
  })
  const plan = planMigrations(files, rows)
  return { pending: plan.pending.map((p) => p.file), unknown: plan.unknown.map((u) => u.id) }
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function argValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

/**
 * A JSON log line per event, in the shape of platform-api's logger (`time`, `level`, `service`, `env`, `msg`, `event`,
 * fields), for the migration task of staging and production. Never contains the connection string.
 */
export function jsonReporter(env: string | undefined, write: (line: string) => void = (l) => console.log(l)): (e: MigrationEvent) => void {
  return ({ level, msg, ...fields }) => write(JSON.stringify({ time: new Date().toISOString(), level, service: 'nexgile-migrate', env: env || 'development', msg, ...fields }))
}

/** `up` prints JSON lines with `--json`, and by default in staging and production (where its output goes to the log store). */
export function wantsJson(args: string[], env: string | undefined): boolean {
  if (args.includes('--text')) return false
  return args.includes('--json') || env === 'staging' || env === 'production'
}

export async function cli(argv: string[], env: Record<string, string | undefined> = process.env): Promise<number> {
  const [command = 'up', ...rest] = argv
  const dir = argValue(rest, '--dir') ? resolve(argValue(rest, '--dir')!) : undefined
  const url = env.DATABASE_URL ?? ''
  if (!isPostgresUrl(url)) {
    console.error('error: DATABASE_URL is not set or is not a postgres:// URL (see docs/cloud/database.md)')
    return 1
  }
  if (command === 'up') {
    const report = wantsJson(rest, env.NEXGILE_ENV) ? jsonReporter(env.NEXGILE_ENV) : undefined
    return (await runMigrations({ url, dir, env: env.NEXGILE_ENV, ...(report ? { report } : {}) })).code
  }
  if (command === 'status') return (await migrationStatus({ url, dir, env: env.NEXGILE_ENV })).code
  if (command === 'verify') {
    const baseDir = argValue(rest, '--base-dir')
    const releasesFile = argValue(rest, '--production-releases')
    let productionReleases: string[] | undefined
    if (releasesFile !== undefined) {
      try {
        productionReleases = parseProductionReleases(readFileSync(resolve(releasesFile), 'utf8'))
      } catch (err) {
        console.error(`error: --production-releases ${releasesFile}: ${(err as NodeJS.ErrnoException).code === 'ENOENT' ? 'file not found' : (err as Error).message}`)
        return 1
      }
    }
    return (await verifyMigrations({ url, dir, ...(baseDir ? { baseDir: resolve(baseDir) } : {}), ...(productionReleases ? { productionReleases } : {}) })).code
  }
  console.error(`usage: bun packages/db/src/migrate.ts [up|status|verify] [--dir <folder>] [--json|--text] [--base-dir <folder>] [--production-releases <file>]`)
  return 2
}

if (import.meta.main) {
  process.exit(await cli(process.argv.slice(2)))
}
