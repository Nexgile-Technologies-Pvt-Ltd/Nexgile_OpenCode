/**
 * OPS-06 step 8: `verify-db.ts` against real PostgreSQL databases, each broken in one way. A copy of the migrated test
 * template stands in for a restored database: a table dropped, a table nobody listed, a required table empty, rows whose
 * parent is gone, a migration changed or missing, an older release, counts that differ from the source, and a fake
 * platform-api for the smoke check. No connection URL is ever printed with its password.
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { SQL } from 'bun'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestDatabase, twoOrgFixture, type TestDatabase } from '../../../packages/db/src/testing.ts'
import { databasePassword, withCredentials } from '../../../packages/db/src/url.ts'
import { MIGRATIONS_DIR, readTablesList, type TablesList } from '../tables.ts'
import { formatCheck, main, releaseMigrations, verifyDatabase, withinOnePercent, type CheckResult } from '../verify-db.ts'

const made: TestDatabase[] = []
const dirs: string[] = []
let password = ''

/** A restored copy: the migrated template plus organisations A and B (the test harness's fixture). */
async function restoredCopy(): Promise<TestDatabase> {
  const t = await createTestDatabase({ report: false, poolMax: 2 })
  made.push(t)
  await twoOrgFixture(t.db)
  return t
}

async function admin<T>(t: TestDatabase, fn: (sql: SQL) => Promise<T>): Promise<T> {
  const sql = new SQL(t.url, { max: 1 })
  try {
    return await fn(sql)
  } finally {
    await sql.close()
  }
}

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'dr-verify-'))
  dirs.push(d)
  return d
}

/** The real list, but only `schema_migrations` and `organizations` required: the fixture fills nothing else. */
function fixtureList(extra: TablesList = {}): TablesList {
  const list = readTablesList()
  for (const name of Object.keys(list)) list[name] = { optional: name !== 'schema_migrations' && name !== 'organizations' }
  return { ...list, ...extra }
}

const byName = (checks: CheckResult[]) => Object.fromEntries(checks.map((c) => [c.name, c]))

async function freePort(): Promise<number> {
  const s = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
  const port = s.port
  s.stop(true)
  return port
}

beforeAll(() => {
  password = databasePassword(process.env.TEST_DATABASE_URL ?? '') ?? ''
  expect(password.length).toBeGreaterThan(3)
})

// A dozen migrated copies to drop: more than the 5 s a hook has by default on CI's runners (Cloud CI, 21 Dec).
afterAll(async () => {
  await Promise.all(made.splice(0).map((t) => t.drop().catch(() => {})))
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
}, 60_000)

describe('a good restore passes every check', () => {
  test('migrations, tables, rows, foreign keys and row counts against itself', async () => {
    const t = await restoredCopy()
    const r = await verifyDatabase({ endpoint: t.url, source: t.url, tables: fixtureList(), smoke: false })
    const c = byName(r.checks)
    expect(r.checks.map((x) => x.name)).toEqual(['migrations', 'tables', 'rows', 'foreign keys', 'extensions', 'row counts'])
    expect(r.ok).toBe(true)
    const files = releaseMigrations(undefined)
    expect(c.migrations!.detail).toBe(`latest applied ${String(files.at(-1)!.id).padStart(4, '0')}_${files.at(-1)!.name} is the release's newest; ${files.length} files unchanged`)
    expect(c.tables!.detail).toBe(`${Object.keys(readTablesList()).length} tables, all listed`)
    expect(c['foreign keys']!.detail).toMatch(/^\d+ foreign keys, no orphaned row$/)
    expect(Number(c['foreign keys']!.detail.split(' ')[0])).toBeGreaterThan(20)
    expect(c['row counts']!.detail).toContain('within 1% of postgres://127.0.0.1:')
    for (const x of r.checks) expect(formatCheck(x)).not.toContain(password)
  })
})

describe('each broken restore fails its check, and only that one', () => {
  test('a table that did not come back, and one nobody listed', async () => {
    const t = await restoredCopy()
    await admin(t, async (sql) => {
      await sql`drop table webhook_deliveries`
      await sql`create table dr_stray (id int primary key)`
    })
    const r = await verifyDatabase({ endpoint: t.url, tables: fixtureList(), smoke: false })
    const c = byName(r.checks)
    expect(r.ok).toBe(false)
    expect(c.tables).toEqual({ name: 'tables', ok: false, detail: 'webhook_deliveries is missing; dr_stray is not in infra/dr/tables.json' })
    expect([c.migrations!.ok, c.rows!.ok, c['foreign keys']!.ok]).toEqual([true, true, true])
  })

  test('a required table without rows (the real list: a fresh database has no users, keys or audit)', async () => {
    const t = await restoredCopy()
    const r = await verifyDatabase({ endpoint: t.url, smoke: false })
    const rows = byName(r.checks).rows!
    expect(rows.ok).toBe(false)
    expect(rows.detail).toStartWith('no rows in ')
    for (const table of ['users', 'memberships', 'audit_events', 'signing_keys']) expect(rows.detail).toContain(table)
    expect(rows.detail).not.toContain('organizations')
    expect(rows.detail).not.toContain('schema_migrations')
    // The fixture list wants organisations: emptied, that is the one problem
    await admin(t, (sql) => sql`truncate organizations cascade`)
    expect(byName((await verifyDatabase({ endpoint: t.url, tables: fixtureList(), smoke: false })).checks).rows).toEqual({ name: 'rows', ok: false, detail: 'no rows in organizations' })
  })

  // LNG-1.1: the server of a restore needs pgvector when the source has it; alone, a missing one is only reported
  test('an extension the source has and the restored copy does not', async () => {
    const source = await restoredCopy()
    const t = await restoredCopy()
    const extensions = async (withSource: boolean) => byName((await verifyDatabase({ endpoint: t.url, ...(withSource ? { source: source.url } : {}), tables: fixtureList(), smoke: false })).checks).extensions!
    const whole = await extensions(true)
    expect(whole.ok).toBe(true)
    expect(whole.detail).toMatch(/^citext [\d.]+/)
    const hasVector = / vector [\d.]+$/.test(whole.detail)
    if (hasVector) {
      await admin(t, (sql) => sql`drop extension vector cascade`)
      expect(await extensions(true)).toEqual({ name: 'extensions', ok: false, detail: expect.stringMatching(/^vector is missing \(has citext [\d.]+\)$/) })
    }
    expect(await extensions(false)).toEqual({ name: 'extensions', ok: true, detail: expect.stringMatching(/^citext [\d.]+; no pgvector, so search by meaning stays off$/) })
  })

  test('rows whose parent row is gone, with a two-column key and a null key that is not an orphan', async () => {
    const t = await restoredCopy()
    await admin(t, async (sql) => {
      await sql`create table dr_parent (a int, b int, primary key (a, b))`
      await sql`create table dr_child (id int primary key, a int, b int, constraint dr_child_parent foreign key (a, b) references dr_parent (a, b))`
      await sql`insert into dr_parent values (1, 1)`
      await sql`insert into dr_child values (1, 1, 1), (2, null, null)`
      // What a torn restore leaves: children copied, their parents not (foreign keys are not checked during it)
      await sql.begin(async (tx) => {
        await tx`set local session_replication_role = replica`
        await tx`insert into dr_child values (3, 2, 2), (4, 1, 9)`
      })
    })
    const list = fixtureList({ dr_parent: { optional: false }, dr_child: { optional: false } })
    const fk = byName((await verifyDatabase({ endpoint: t.url, tables: list, smoke: false })).checks)['foreign keys']!
    expect(fk).toEqual({ name: 'foreign keys', ok: false, detail: 'dr_child.dr_child_parent: 2 rows without their dr_parent row' })
    await admin(t, (sql) => sql`delete from dr_child where id = 4`)
    expect(byName((await verifyDatabase({ endpoint: t.url, tables: list, smoke: false })).checks)['foreign keys']!.detail).toBe('dr_child.dr_child_parent: 1 row without their dr_parent row')
  })

  test('a migration applied from another file, one missing, one the release does not have', async () => {
    const t = await restoredCopy()
    const files = releaseMigrations(undefined)
    const label = (f: { id: number; name: string }) => `${String(f.id).padStart(4, '0')}_${f.name}`
    const newest = files.at(-1)!
    const before = files.at(-2)!
    await admin(t, async (sql) => {
      await sql`update schema_migrations set sha256 = ${'0'.repeat(64)} where id = 1`
      await sql`delete from schema_migrations where id = ${newest.id}`
    })
    let m = byName((await verifyDatabase({ endpoint: t.url, tables: fixtureList(), smoke: false })).checks).migrations!
    expect(m.ok).toBe(false)
    expect(m.detail).toBe(`latest applied ${label(before)}, the release's newest file ${label(newest)}; ${label(files[0]!)} was applied from a different file; ${label(newest)} of the release is not applied`)
    await admin(t, async (sql) => {
      await sql`update schema_migrations set sha256 = ${files[0]!.sha256} where id = 1`
      await sql`insert into schema_migrations (id, name, sha256, duration_ms) values (${newest.id}, ${newest.name}, ${newest.sha256}, 1), (9999, 'from_a_newer_release', ${'1'.repeat(64)}, 1)`
    })
    m = byName((await verifyDatabase({ endpoint: t.url, tables: fixtureList(), smoke: false })).checks).migrations!
    expect(m.detail).toBe(`latest applied 9999_from_a_newer_release, the release's newest file ${label(newest)}; 9999_from_a_newer_release is applied but not in the release`)
  })

  test('a database that is not a platform database at all', async () => {
    const t = await createTestDatabase({ migrate: false, report: false, poolMax: 1 })
    made.push(t)
    const c = byName((await verifyDatabase({ endpoint: t.url, tables: {}, smoke: false })).checks)
    expect(c.migrations).toEqual({ name: 'migrations', ok: false, detail: 'no schema_migrations table: this is not a migrated platform database' })
  })

  test('row counts more than 1% away from the source, and a table the source does not have', async () => {
    const source = await restoredCopy()
    const t = await restoredCopy()
    await admin(t, async (sql) => {
      await sql`insert into organizations (id, slug, name) values ('00000000-0000-7000-8000-0000000000cc', 'test-c', 'Test C')`
      await sql`create table dr_only_here (id int primary key)`
    })
    const counts = byName((await verifyDatabase({ endpoint: t.url, source: source.url, tables: fixtureList({ dr_only_here: { optional: true } }), smoke: false })).checks)['row counts']!
    expect(counts.ok).toBe(false)
    expect(counts.detail).toBe('dr_only_here is not in the source; organizations: 3 rows, the source 2')
    expect(withinOnePercent(99, 100)).toBe(true)
    expect(withinOnePercent(101, 100)).toBe(true)
    expect(withinOnePercent(98, 100)).toBe(false)
    expect(withinOnePercent(0, 0)).toBe(true)
    expect(withinOnePercent(1, 0)).toBe(false)
  })

  test('a queue table marked "counts": false may differ from the source; the line says how many were not compared', async () => {
    const source = await restoredCopy()
    const t = await restoredCopy()
    await admin(t, async (sql) => {
      await sql`insert into jobs (id, kind, payload) values (gen_random_uuid(), 'dr.test', '{}'::jsonb)`
    })
    const counted = fixtureList()
    const off = byName((await verifyDatabase({ endpoint: t.url, source: source.url, tables: counted, smoke: false })).checks)['row counts']!
    expect(off.ok).toBe(false)
    expect(off.detail).toMatch(/^jobs: \d+ rows, the source \d+$/)
    const queue = fixtureList({ jobs: { optional: false, counts: false } })
    const ok = byName((await verifyDatabase({ endpoint: t.url, source: source.url, tables: queue, smoke: false })).checks)['row counts']!
    expect(ok.ok).toBe(true)
    expect(ok.detail).toMatch(/ tables within 1% of postgres:\/\/[^ ]+; 1 queue table not compared \(counts: false\)$/)
  })
})

describe('the release the restore must match', () => {
  /** A git repository holding the working copy's migrations at the first commit, and one file fewer at the second. */
  function releasesRepo(): { root: string; full: string; older: string } {
    const root = tempDir()
    const dir = join(root, 'packages/db/migrations')
    mkdirSync(dir, { recursive: true })
    cpSync(MIGRATIONS_DIR, dir, { recursive: true })
    const git = (...args: string[]) => {
      const r = Bun.spawnSync(['git', '-c', 'user.name=dr-test', '-c', 'user.email=dr-test@example.invalid', '-c', 'commit.gpgsign=false', ...args], { cwd: root, stdout: 'pipe', stderr: 'pipe' })
      if (r.exitCode !== 0) throw new Error(r.stderr.toString())
      return r.stdout.toString().trim()
    }
    git('init', '-q')
    git('add', '.')
    git('commit', '-q', '-m', 'full')
    const full = git('rev-parse', 'HEAD')
    const last = readdirSync(dir).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort().at(-1)!
    rmSync(join(dir, last))
    git('add', '-A')
    git('commit', '-q', '-m', 'older')
    return { root, full, older: git('rev-parse', 'HEAD') }
  }

  // It builds a release repository of every migration (over 140 by 19 December 2026) and checks a copy against two
  // revisions of it: well past bun's 5-second default.
  test('the database matches the release it was taken from, and not an older one', async () => {
    const t = await restoredCopy()
    const repo = releasesRepo()
    // What git holds reads the same as the files: every one, in their order, with every letter of theirs.
    expect(releaseMigrations(repo.full, repo.root)).toEqual(releaseMigrations(undefined))
    const at = (release: string) => verifyDatabase({ endpoint: t.url, tables: fixtureList(), smoke: false, release, repoRoot: repo.root }).then((r) => byName(r.checks).migrations!)
    expect((await at(repo.full)).ok).toBe(true)
    const older = await at(repo.older)
    expect(older.ok).toBe(false)
    expect(older.detail).toMatch(/^latest applied (\d{4}_\w+), the release's newest file \d{4}_\w+; \1 is applied but not in the release$/)
    await expect(at('no-such-revision')).rejects.toThrow('git ls-tree no-such-revision')
    expect(() => releaseMigrations('HEAD; rm -rf /', repo.root)).toThrow('is not a git revision')
  }, 120_000)
})

describe('the smoke start', () => {
  /** A stand-in for platform-api: answers /readyz 200 when it got the restored database, the api role and its port. */
  function fakePlatform(mode: 'ready' | 'never-ready' | 'crash', database: string): { command: string[]; envFile: string } {
    const dir = tempDir()
    const script = join(dir, 'fake-platform.ts')
    writeFileSync(script, `
const env = process.env
if (env.FAKE_MODE === 'crash') { console.error('could not connect to ' + env.DATABASE_URL); process.exit(3) }
const good = new URL(env.DATABASE_URL).pathname === '/' + env.EXPECTED_DB && env.PLATFORM_ROLE === 'api'
  && env.PLATFORM_HOST === '127.0.0.1' && env.OTHER_SETTING === 'from-the-env-file'
Bun.serve({ hostname: '127.0.0.1', port: Number(env.PLATFORM_PORT), fetch: (req) =>
  new Response('', { status: new URL(req.url).pathname === '/readyz' && good && env.FAKE_MODE === 'ready' ? 200 : 503 }) })
`)
    const envFile = join(dir, 'platform.env')
    // The file's DATABASE_URL, port and role are replaced by the check's
    writeFileSync(envFile, [`FAKE_MODE=${mode}`, `EXPECTED_DB=${database}`, 'OTHER_SETTING=from-the-env-file', 'DATABASE_URL=postgres://elsewhere/other', 'PLATFORM_ROLE=all', 'PLATFORM_PORT=1'].join('\n'))
    return { command: [process.execPath, script], envFile }
  }

  test('passes when platform-api answers /readyz on the restored database with the api role', async () => {
    const t = await restoredCopy()
    const port = await freePort()
    const r = await verifyDatabase({ endpoint: t.url, tables: fixtureList(), smoke: { ...fakePlatform('ready', t.name), port, internalPort: await freePort(), timeoutMs: 15_000 } })
    expect(byName(r.checks).smoke).toEqual({ name: 'smoke', ok: true, detail: `platform-api (api role) answered /readyz 200 on port ${port}` })
    expect(r.ok).toBe(true)
  })

  test('fails when it never gets ready, when it exits, and when the port is taken', async () => {
    const t = await restoredCopy()
    const never = await verifyDatabase({ endpoint: t.url, tables: fixtureList(), smoke: { ...fakePlatform('never-ready', t.name), port: await freePort(), internalPort: await freePort(), timeoutMs: 2_500 } })
    expect(byName(never.checks).smoke!.detail).toStartWith('platform-api did not answer /readyz 200 (last status 503, exit ')
    const crash = byName((await verifyDatabase({ endpoint: t.url, tables: fixtureList(), smoke: { ...fakePlatform('crash', t.name), port: await freePort(), internalPort: await freePort(), timeoutMs: 10_000 } })).checks).smoke!
    expect(crash.ok).toBe(false)
    expect(crash.detail).toContain('exit 3')
    expect(crash.detail).toContain(`could not connect to postgres://127.0.0.1:`)
    expect(crash.detail).not.toContain(password)
    const busy = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } })
    try {
      const taken = byName((await verifyDatabase({ endpoint: t.url, tables: fixtureList(), smoke: { ...fakePlatform('ready', t.name), port: busy.port, internalPort: await freePort() } })).checks).smoke!
      expect(taken).toEqual({ name: 'smoke', ok: false, detail: `port ${busy.port} is in use on 127.0.0.1; stop what listens there` })
    } finally {
      busy.stop(true)
    }
  }, 30_000)
})

describe('the command', () => {
  test('exit codes, and no password in anything it prints', async () => {
    const t = await restoredCopy()
    const lines: string[] = []
    const print = (l: string) => lines.push(l)
    // The real list: a fixture database has no users, so the rows check fails
    expect(await main(['--endpoint', t.url, '--source', t.url, '--no-smoke'], print)).toBe(1)
    expect(lines[0]).toBe(`verifying postgres://${new URL(t.url).host}/${t.name}`)
    expect(lines).toContain('ok   tables: ' + `${Object.keys(readTablesList()).length} tables, all listed`)
    expect(lines.some((l) => l.startsWith('FAIL rows: no rows in '))).toBe(true)
    expect(lines.at(-1)).toBe('1 check(s) failed')
    const unreachable = withCredentials(t.url, { database: 'nexgile_dr_missing' })
    expect(await main(['--endpoint', unreachable, '--no-smoke'], print)).toBe(1)
    expect(lines.at(-1)).toStartWith(`error: cannot connect to postgres://${new URL(t.url).host}/nexgile_dr_missing: `)
    expect(await main(['--endpoint', 'https://user:pw@example.invalid/x', '--no-smoke'], print)).toBe(2)
    expect(await main(['--endpoint', t.url, '--smoke-env', '/nonexistent/platform.env'], print)).toBe(2)
    expect(await main(['--endpoint', t.url, '--frob'], print)).toBe(2)
    expect(await main(['--no-smoke'], print)).toBe(2)
    const out = lines.join('\n')
    expect(out).toContain('error: https://example.invalid/x is not a postgres:// URL')
    expect(out).toContain('error: --smoke-env /nonexistent/platform.env does not exist')
    expect(out).toContain('error: --endpoint is required')
    expect(out).not.toContain(password)
    expect(out).not.toContain(':pw@')
  })
})
