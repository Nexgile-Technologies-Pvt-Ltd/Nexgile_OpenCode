#!/usr/bin/env bun
/**
 * Checks a restored platform database (OPS-06 step 8). Read only; run as the operator role, which row-level security
 * does not filter (locally the stack's `nexgile` user). Nobody reads customer content: every check is a count, a name or
 * the smoke start.
 *
 *   bun infra/dr/verify-db.ts --endpoint <url> [--source <url>] [--release <git sha>] [--smoke-env <file> | --no-smoke]
 *
 * Checks, one line each (`ok` or `FAIL`):
 * - `migrations`: the latest applied migration is the newest file in `packages/db/migrations/` of the release being
 *   restored (`--release <sha>`, read with git; the working copy by default), and every applied file is unchanged;
 * - `tables`: every table of `infra/dr/tables.json` exists, and every table in the database is listed there;
 * - `rows`: every table the list does not mark optional has rows;
 * - `foreign keys`: no row points at a row that is not there (one `not exists` per foreign key);
 * - `row counts` (with `--source`): every table's count is within 1% of the source's, except the queue tables that
 *   `tables.json` marks `"counts": false`;
 * - `smoke`: platform-api, started against the restored database with the api role only (no jobs run) on ports 4198 and
 *   4199 with the environment of `--smoke-env` (default `infra/.env.local` when it exists), answers `GET /readyz` with 200.
 *
 * Exit 0 when every check passes, 1 when one fails, 2 on wrong usage. A connection URL is never printed (`safeUrl`).
 */
import { SQL } from 'bun'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { readOptions, reportError } from './cli.ts'
import { platformApiWithheld } from '../../scripts/cloud-dev/services.ts'
import { stackEnvFromFile } from './env-file.ts'
import { DrError, safeUrl, scrubUrls } from './provider.ts'
import { MIGRATIONS_DIR, readTablesList, type TablesList } from './tables.ts'

export const REPO_ROOT = resolve(import.meta.dir, '../..')
export const SMOKE_PORT = 4198
export const SMOKE_INTERNAL_PORT = 4199
const MIGRATION_FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/

export interface CheckResult {
  name: string
  ok: boolean
  detail: string
}

export interface SmokeOptions {
  /**
   * `KEY=value` lines of platform-api's environment, read as cloud:dev reads `infra/.env.local` (PLATFORM_* settings
   * platform-api does not know are left out); DATABASE_URL, the ports and the role are set from the check.
   */
  envFile?: string
  /** The command that starts platform-api (default `bun src/index.ts` in apps/platform-api). Tests pass their own. */
  command?: string[]
  cwd?: string
  port?: number
  internalPort?: number
  timeoutMs?: number
}

export interface VerifyOptions {
  endpoint: string
  source?: string
  /** A git revision whose `packages/db/migrations/` the database must match; the working copy when unset. */
  release?: string
  tables?: TablesList
  smoke?: SmokeOptions | false
  repoRoot?: string
}

interface ReleaseMigration {
  id: number
  name: string
  sha256: string
}

/**
 * The migration files of a release: the working copy, or what git holds of `<release>:packages/db/migrations/`. One
 * git process reads them all: with one for each file, 772 of them took over a minute on a busy machine.
 */
export function releaseMigrations(release: string | undefined, repoRoot = REPO_ROOT): ReleaseMigration[] {
  const sha = (text: string) => createHash('sha256').update(text).digest('hex')
  const parse = (file: string, text: string): ReleaseMigration => {
    const m = MIGRATION_FILE.exec(file)!
    return { id: Number(m[1]), name: m[2]!, sha256: sha(text) }
  }
  if (!release) {
    const dir = repoRoot === REPO_ROOT ? MIGRATIONS_DIR : join(repoRoot, 'packages/db/migrations')
    return readdirSync(dir).filter((f) => MIGRATION_FILE.test(f)).sort().map((f) => parse(f, readFileSync(join(dir, f), 'utf8')))
  }
  if (!/^[0-9a-zA-Z._/-]{1,100}$/.test(release)) throw new DrError(`--release ${JSON.stringify(release.slice(0, 40))} is not a git revision`, 2)
  const git = (args: string[], input = '') => {
    const r = Bun.spawnSync(['git', ...args], { cwd: repoRoot, stdin: Buffer.from(input), stdout: 'pipe', stderr: 'pipe' })
    if (r.exitCode !== 0) throw new DrError(`git ${args[0]} ${release}: ${r.stderr.toString().trim().split('\n')[0]}`)
    return r.stdout
  }
  const files = git(['ls-tree', '--name-only', `${release}:packages/db/migrations`]).toString().split('\n').filter((f) => MIGRATION_FILE.test(f)).sort()
  if (files.length === 0) throw new DrError(`release ${release} has no migration files`)
  // Each answer is `<object> blob <size>`, a line end, that many bytes and a line end, in the order of the questions.
  const answers = git(['cat-file', '--batch'], files.map((f) => `${release}:packages/db/migrations/${f}\n`).join(''))
  let at = 0
  return files.map((f) => {
    const lineEnd = answers.indexOf('\n', at)
    const size = / blob (\d+)$/.exec(answers.subarray(at, lineEnd).toString())?.[1]
    if (!size) throw new DrError(`git cat-file ${release}: ${f} cannot be read`)
    const text = answers.subarray(lineEnd + 1, lineEnd + 1 + Number(size)).toString()
    at = lineEnd + 1 + Number(size) + 1
    return parse(f, text)
  })
}

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`

async function checkMigrations(sql: SQL, files: ReleaseMigration[]): Promise<CheckResult> {
  const name = 'migrations'
  const exists = (await sql`select to_regclass('public.schema_migrations') as t`)[0]?.t
  if (!exists) return { name, ok: false, detail: 'no schema_migrations table: this is not a migrated platform database' }
  const applied = (await sql`select id, name, sha256 from schema_migrations order by id`) as Array<{ id: number; name: string; sha256: string }>
  const newest = files[files.length - 1]
  const latest = applied[applied.length - 1]
  const label = (m: { id: number; name: string } | undefined) => (m ? `${String(m.id).padStart(4, '0')}_${m.name}` : 'none')
  const problems: string[] = []
  if (!latest || !newest || latest.id !== newest.id) problems.push(`latest applied ${label(latest)}, the release's newest file ${label(newest)}`)
  const byId = new Map(files.map((f) => [f.id, f]))
  for (const a of applied) {
    const f = byId.get(a.id)
    if (!f) problems.push(`${label(a)} is applied but not in the release`)
    else if (f.sha256 !== a.sha256) problems.push(`${label(a)} was applied from a different file`)
  }
  for (const f of files) if (!applied.some((a) => a.id === f.id)) problems.push(`${label(f)} of the release is not applied`)
  return problems.length > 0 ? { name, ok: false, detail: problems.slice(0, 10).join('; ') } : { name, ok: true, detail: `latest applied ${label(latest)} is the release's newest; ${applied.length} files unchanged` }
}

async function databaseTables(sql: SQL): Promise<string[]> {
  const rows = (await sql`
    select c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
    order by c.relname`) as Array<{ name: string }>
  return rows.map((r) => r.name)
}

async function countRows(sql: SQL, table: string): Promise<number> {
  const rows = (await sql.unsafe(`select count(*)::bigint as n from public.${ident(table)}`)) as Array<{ n: string | number }>
  return Number(rows[0]?.n ?? 0)
}

async function checkForeignKeys(sql: SQL): Promise<CheckResult> {
  const fks = (await sql`
    select con.conname as name, ch.relname as child, pa.relname as parent,
      array(select a.attname from unnest(con.conkey) with ordinality k(attnum, i) join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum order by k.i) as child_cols,
      array(select a.attname from unnest(con.confkey) with ordinality k(attnum, i) join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum order by k.i) as parent_cols
    from pg_constraint con
    join pg_class ch on ch.oid = con.conrelid join pg_namespace n on n.oid = ch.relnamespace
    join pg_class pa on pa.oid = con.confrelid
    where con.contype = 'f' and n.nspname = 'public'
    order by ch.relname, con.conname`) as Array<{ name: string; child: string; parent: string; child_cols: string[]; parent_cols: string[] }>
  const orphans: string[] = []
  for (const fk of fks) {
    const notNull = fk.child_cols.map((c) => `c.${ident(c)} is not null`).join(' and ')
    const match = fk.child_cols.map((c, i) => `p.${ident(fk.parent_cols[i]!)} = c.${ident(c)}`).join(' and ')
    const rows = (await sql.unsafe(`select count(*)::bigint as n from public.${ident(fk.child)} c where ${notNull} and not exists (select 1 from public.${ident(fk.parent)} p where ${match})`)) as Array<{ n: string | number }>
    const n = Number(rows[0]?.n ?? 0)
    if (n > 0) orphans.push(`${fk.child}.${fk.name}: ${n} row${n === 1 ? '' : 's'} without their ${fk.parent} row`)
  }
  return orphans.length > 0 ? { name: 'foreign keys', ok: false, detail: orphans.join('; ') } : { name: 'foreign keys', ok: true, detail: `${fks.length} foreign keys, no orphaned row` }
}

/** Within 1% of the source's count (an empty source table must stay empty). */
export function withinOnePercent(restored: number, source: number): boolean {
  return Math.abs(restored - source) <= source * 0.01
}

async function portFree(port: number): Promise<boolean> {
  try {
    const server = Bun.listen({ hostname: '127.0.0.1', port, socket: { data() {} } })
    server.stop(true)
    return true
  } catch {
    return false
  }
}

async function checkSmoke(endpoint: string, options: SmokeOptions, repoRoot: string): Promise<CheckResult> {
  const name = 'smoke'
  const port = options.port ?? SMOKE_PORT
  const internalPort = options.internalPort ?? SMOKE_INTERNAL_PORT
  for (const p of [port, internalPort]) if (!(await portFree(p))) return { name, ok: false, detail: `port ${p} is in use on 127.0.0.1; stop what listens there` }
  // As cloud:dev starts it: the stack's environment without the PLATFORM_* settings platform-api does not read yet
  const fileEnv = options.envFile ? stackEnvFromFile(options.envFile, repoRoot) : {}
  for (const key of platformApiWithheld(repoRoot, fileEnv)) delete fileEnv[key]
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    ...fileEnv,
    DATABASE_URL: endpoint,
    PLATFORM_PORT: String(port),
    PLATFORM_INTERNAL_PORT: String(internalPort),
    PLATFORM_HOST: '127.0.0.1',
    PLATFORM_INTERNAL_HOST: '127.0.0.1',
    PLATFORM_ROLE: 'api',
  }
  const command = options.command ?? ['bun', 'src/index.ts']
  const proc = Bun.spawn(command, { cwd: options.cwd ?? join(repoRoot, 'apps/platform-api'), env, stdout: 'pipe', stderr: 'pipe' })
  let output = ''
  const drain = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder()
    for await (const chunk of stream) output = (output + decoder.decode(chunk, { stream: true })).slice(-8000)
  }
  void drain(proc.stdout)
  void drain(proc.stderr)
  const deadline = Date.now() + (options.timeoutMs ?? 60_000)
  let status: number | null = null
  try {
    while (Date.now() < deadline && proc.exitCode === null) {
      status = await fetch(`http://127.0.0.1:${port}/readyz`, { signal: AbortSignal.timeout(2000) }).then((r) => r.status).catch(() => null)
      if (status === 200) break
      await Bun.sleep(500)
    }
  } finally {
    proc.kill('SIGTERM')
    const timer = setTimeout(() => proc.kill('SIGKILL'), 5000)
    await proc.exited
    clearTimeout(timer)
  }
  if (status === 200) return { name, ok: true, detail: `platform-api (api role) answered /readyz 200 on port ${port}` }
  const last = scrubUrls(output).trim().split('\n').slice(-3).join(' | ').slice(0, 400)
  return { name, ok: false, detail: `platform-api did not answer /readyz 200 (last status ${status ?? 'none'}, exit ${proc.exitCode}): ${last}` }
}

/**
 * The extensions of the restored database (LNG-1.1): citext always, and every one the source has. pgvector is reported
 * and not required: without it everything but search by meaning works (docs/cloud/database.md).
 */
async function checkExtensions(sql: SQL, source: SQL | null): Promise<CheckResult> {
  const read = async (on: SQL) => new Map(((await on`select extname as name, extversion as version from pg_extension order by extname`) as Array<{ name: string; version: string }>).map((e) => [e.name, e.version]))
  const here = await read(sql)
  const there = source ? await read(source) : new Map([['citext', '']])
  const missing = [...there.keys()].filter((e) => !here.has(e))
  const have = [...here].filter(([e]) => e !== 'plpgsql').map(([e, version]) => `${e} ${version}`).join(', ')
  if (missing.length > 0) return { name: 'extensions', ok: false, detail: `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} missing (has ${have || 'none'})` }
  return { name: 'extensions', ok: true, detail: `${have}${here.has('vector') ? '' : '; no pgvector, so search by meaning stays off'}` }
}

export async function verifyDatabase(options: VerifyOptions): Promise<{ ok: boolean; checks: CheckResult[] }> {
  const repoRoot = options.repoRoot ?? REPO_ROOT
  const list = options.tables ?? readTablesList()
  const checks: CheckResult[] = []
  const sql = new SQL(options.endpoint, { max: 1, connectionTimeout: 10 })
  const source = options.source ? new SQL(options.source, { max: 1, connectionTimeout: 10 }) : null
  try {
    try {
      await sql`select 1`
    } catch (err) {
      throw new DrError(`cannot connect to ${safeUrl(options.endpoint)}: ${scrubUrls(err instanceof Error ? err.message : String(err))}`)
    }
    checks.push(await checkMigrations(sql, releaseMigrations(options.release, repoRoot)))

    const present = await databaseTables(sql)
    const listed = Object.keys(list).sort()
    const missing = listed.filter((t) => !present.includes(t))
    const unlisted = present.filter((t) => !(t in list))
    const tableProblems = [...missing.map((t) => `${t} is missing`), ...unlisted.map((t) => `${t} is not in infra/dr/tables.json`)]
    checks.push(tableProblems.length > 0 ? { name: 'tables', ok: false, detail: tableProblems.join('; ') } : { name: 'tables', ok: true, detail: `${present.length} tables, all listed` })

    const counts = new Map<string, number>()
    for (const t of listed.filter((x) => present.includes(x))) counts.set(t, await countRows(sql, t))
    const empty = listed.filter((t) => !list[t]!.optional && counts.get(t) === 0)
    checks.push(empty.length > 0 ? { name: 'rows', ok: false, detail: `no rows in ${empty.join(', ')}` } : { name: 'rows', ok: true, detail: `${listed.filter((t) => !list[t]!.optional).length} required tables have rows; ${[...counts.values()].reduce((a, b) => a + b, 0)} rows in all` })

    checks.push(await checkForeignKeys(sql))
    checks.push(await checkExtensions(sql, source))

    if (source) {
      const off: string[] = []
      const skipped = [...counts.keys()].filter((t) => list[t]?.counts === false)
      for (const [t, n] of counts) {
        if (list[t]?.counts === false) continue
        let s: number
        try {
          s = await countRows(source, t)
        } catch {
          off.push(`${t} is not in the source`)
          continue
        }
        if (!withinOnePercent(n, s)) off.push(`${t}: ${n} rows, the source ${s}`)
      }
      const notCompared = skipped.length > 0 ? `; ${skipped.length} queue table${skipped.length === 1 ? '' : 's'} not compared (counts: false)` : ''
      checks.push(off.length > 0 ? { name: 'row counts', ok: false, detail: off.join('; ') + notCompared } : { name: 'row counts', ok: true, detail: `${counts.size - skipped.length} tables within 1% of ${safeUrl(options.source!)}${notCompared}` })
    }
  } finally {
    await sql.close().catch(() => {})
    await source?.close().catch(() => {})
  }
  if (options.smoke) checks.push(await checkSmoke(options.endpoint, options.smoke, repoRoot))
  return { ok: checks.every((c) => c.ok), checks }
}

export function formatCheck(c: CheckResult): string {
  return `${c.ok ? 'ok  ' : 'FAIL'} ${c.name}: ${scrubUrls(c.detail)}`
}

const USAGE = 'usage: bun infra/dr/verify-db.ts --endpoint <url> [--source <url>] [--release <git sha>] [--smoke-env <file> | --no-smoke]'

export async function main(argv: string[], print: (line: string) => void = (l) => console.log(l)): Promise<number> {
  try {
    const o = readOptions(argv, { values: ['--endpoint', '--source', '--release', '--smoke-env'], flags: ['--no-smoke', '--help'] })
    if (o['--help']) {
      print(USAGE)
      return 0
    }
    const { '--endpoint': endpoint, '--source': source, '--release': release, '--smoke-env': smokeEnv } = o
    const smoke = !o['--no-smoke']
    if (!endpoint) throw new DrError('--endpoint is required', 2)
    for (const url of [endpoint, source]) if (url && !/^postgres(ql)?:\/\//.test(url)) throw new DrError(`${safeUrl(url)} is not a postgres:// URL`, 2)
    const envFile = smokeEnv ?? (existsSync(join(REPO_ROOT, 'infra/.env.local')) ? join(REPO_ROOT, 'infra/.env.local') : undefined)
    if (smoke && !envFile) throw new DrError('the smoke check needs platform-api\'s environment: --smoke-env <file>, or --no-smoke', 2)
    if (smoke && smokeEnv && !existsSync(smokeEnv)) throw new DrError(`--smoke-env ${smokeEnv} does not exist`, 2)
    print(`verifying ${safeUrl(endpoint)}${release ? ` against release ${release}` : ''}`)
    const result = await verifyDatabase({ endpoint, source, release, smoke: smoke ? { envFile } : false })
    for (const c of result.checks) print(formatCheck(c))
    print(result.ok ? 'every check passed' : `${result.checks.filter((c) => !c.ok).length} check(s) failed`)
    return result.ok ? 0 : 1
  } catch (err) {
    return reportError(err, print, USAGE)
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
