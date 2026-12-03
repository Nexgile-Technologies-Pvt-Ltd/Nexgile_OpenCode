/**
 * PLT-10 M2 against PostgreSQL: the audit chain.
 * - 10,000 writes across 3 organisations from 50 concurrent clients are sealed within 10 s of the last write, each
 *   chain's seq runs 1..n without gaps, and `scripts/audit.ts verify --all` exits 0;
 * - a superuser edit of one sealed row's details, a deleted row and two swapped seqs each make verify exit 1 naming
 *   that seq;
 * - nexgile_app cannot update or delete audit rows; nexgile_system cannot change another column or re-seal a row
 *   (audit_events_guard), and seals with nothing but its grants;
 * - two sealer processes at once, and a sealer killed with SIGKILL mid-batch then restarted, end with seq 1..n and
 *   verify --all at 0;
 * - platform events (no organisation) are sealed in the platform chain; verify --platform exits 0;
 * - the weekly verify job logs audit.chain_broken and counts it; the daily anchor job writes one anchor per chain;
 * - 1,000 random details objects round-trip through jsonb to the same canonical line;
 * - rows written before the migration are put in their chain, and a writer that does not know chain_id still works.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { cpSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDb, MIGRATIONS_DIR, runMigrations, type Db } from '@nexgile/db'
import { createTestDatabase } from '@nexgile/db/src/testing.ts'
import { AUDIT_GENESIS_HASH } from '@nexgile/shared/audit/chain'
import { SQL } from 'bun'
import { canonicalAuditLine, PLATFORM_CHAIN_ID, type ChainRow } from '../src/audit/canonical.ts'
import { anchorHeads, registerAuditJobs } from '../src/audit/jobs.ts'
import { sealAll, unsealedCount } from '../src/audit/sealer.ts'
import { auditMetricsFor, createAuditSink, type AuditSink } from '../src/audit/sink.ts'
import { verifyAll, verifyChain } from '../src/audit/verify.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { MetricsRegistry } from '../src/observability/metrics.ts'
import { mulberry32, randomDetails } from './helpers/random-details.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'

const PKG = join(import.meta.dir, '..')

let t: PlatformTestDb
let sink: AuditSink
beforeAll(async () => {
  t = await platformTestDb({ poolMax: 24 })
  sink = createAuditSink({ db: t.db, env: 'test' })
}, 60_000)
afterAll(async () => t?.drop())

/** A new organisation of the test database (its own audit chain). */
async function newOrg(tag: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  const slug = `${tag}-${id.slice(-8)}`.toLowerCase()
  await t.db.withOrg(id, (tx) => tx.sql`insert into organizations (id, slug, name) values (${id}, ${slug}, ${'Org ' + tag})`)
  return id
}

/** One audit row through the sink, in its own organisation transaction. */
function write(orgId: string, i: number, details: Record<string, unknown> = { fields: ['name'] }) {
  return t.db.withOrg(orgId, (tx) =>
    sink.record({ action: 'org.updated', orgId, actor: { type: 'user', id: `u${i % 7}` }, target: { type: 'organization', id: orgId }, outcome: 'success', details: details as never, requestId: `req-${i}` }, tx),
  )
}

async function seqsOf(chainId: string): Promise<number[]> {
  const rows = await t.admin`select seq::int as seq from audit_events where chain_id = ${chainId} and seq is not null order by seq`
  return rows.map((r: { seq: number }) => r.seq)
}

function contiguous(seqs: number[]): boolean {
  return seqs.every((s, i) => s === i + 1)
}

/** `bun scripts/audit.ts verify …` against the test database, from the package folder. */
async function runVerify(...args: string[]): Promise<{ code: number; out: string }> {
  const proc = Bun.spawn(['bun', 'scripts/audit.ts', 'verify', ...args], { cwd: PKG, env: { ...process.env, DATABASE_URL: t.url, NEXGILE_ENV: 'test' }, stdout: 'pipe', stderr: 'pipe' })
  const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()])
  return { code: await proc.exited, out: out + err }
}

/** A superuser connection with triggers off (session_replication_role = replica), for tampering. */
async function asTamperer<T>(fn: (sql: SQL) => Promise<T>): Promise<T> {
  const sql = new SQL(t.url, { max: 1 })
  try {
    return await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`
      return fn(tx as unknown as SQL)
    })
  } finally {
    await sql.close()
  }
}

describe('sealing under load', () => {
  test('10,000 writes across 3 organisations from 50 concurrent clients are sealed within 10 s, gap-free, and verify --all exits 0', async () => {
    const orgs = [await newOrg('load-a'), await newOrg('load-b'), await newOrg('load-c')]
    let stop = false
    // The audit.seal job: every 2 s.
    const sealer = (async () => {
      while (!stop) {
        await sealAll(t.db)
        await Bun.sleep(2000)
      }
    })()
    let next = 0
    const client = async () => {
      for (;;) {
        const i = next++
        if (i >= 10_000) return
        await write(orgs[i % 3]!, i)
      }
    }
    await Promise.all(Array.from({ length: 50 }, client))
    const lastWrite = Date.now()
    while ((await unsealedCount(t.db)) > 0 && Date.now() - lastWrite < 15_000) await Bun.sleep(100)
    const sealedIn = Date.now() - lastWrite
    stop = true
    await sealer
    console.log(`10,000 writes: all sealed ${sealedIn} ms after the last write`)
    expect(sealedIn).toBeLessThan(10_000)
    for (const org of orgs) {
      const seqs = await seqsOf(org)
      expect(seqs.length).toBeGreaterThanOrEqual(3333)
      expect(contiguous(seqs)).toBe(true)
    }
    const v = await runVerify('--all')
    expect(v.code).toBe(0)
  }, 120_000)
})

describe('tampering', () => {
  // A database of its own: the chains broken here must not reach the `verify --all` checks of the other tests.
  let main: PlatformTestDb
  let mainSink: AuditSink
  beforeAll(async () => {
    main = t
    mainSink = sink
    t = await platformTestDb()
    sink = createAuditSink({ db: t.db, env: 'test' })
  }, 60_000)
  afterAll(async () => {
    await t.drop()
    t = main
    sink = mainSink
  })

  async function sealedOrg(tag: string, rows = 20): Promise<string> {
    const org = await newOrg(tag)
    for (let i = 0; i < rows; i++) await write(org, i)
    await sealAll(t.db)
    expect((await verifyChain(t.db, org)).ok).toBe(true)
    return org
  }

  test("a superuser's edit of one sealed row's details makes verify exit 1 and print that row's seq", async () => {
    const org = await sealedOrg('tamper-edit')
    await asTamperer((sql) => sql`update audit_events set details = '{"fields":["slug"]}' where chain_id = ${org} and seq = 7`)
    const v = await runVerify('--org', org)
    expect(v.code).toBe(1)
    expect(v.out).toContain('seq 7')
    expect((await verifyChain(t.db, org)).brokenAtSeq).toBe(7)
  }, 30_000)

  test('deleting one row makes verify exit 1 at its seq', async () => {
    const org = await sealedOrg('tamper-delete')
    await asTamperer((sql) => sql`delete from audit_events where chain_id = ${org} and seq = 11`)
    const v = await runVerify('--org', org)
    expect(v.code).toBe(1)
    expect(v.out).toContain('seq 11')
  }, 30_000)

  test("swapping two rows' seq makes verify exit 1 at the first of them", async () => {
    const org = await sealedOrg('tamper-swap')
    await asTamperer(async (sql) => {
      await sql`update audit_events set seq = -1 where chain_id = ${org} and seq = 4`
      await sql`update audit_events set seq = 4 where chain_id = ${org} and seq = 5`
      await sql`update audit_events set seq = 5 where chain_id = ${org} and seq = -1`
    })
    const v = await runVerify('--org', org)
    expect(v.code).toBe(1)
    expect(v.out).toContain('seq 4')
  }, 30_000)

  test('cutting off the last rows, or changing the head, is detected', async () => {
    const org = await sealedOrg('tamper-tail')
    await asTamperer((sql) => sql`delete from audit_events where chain_id = ${org} and seq >= 19`)
    expect(await verifyChain(t.db, org)).toMatchObject({ ok: false, brokenAtSeq: 19 })
    const org2 = await sealedOrg('tamper-head')
    await asTamperer((sql) => sql`update audit_chain_heads set hash = ${'e'.repeat(64)} where chain_id = ${org2}`)
    expect(await verifyChain(t.db, org2)).toMatchObject({ ok: false, brokenAtSeq: 20 })
  }, 30_000)

  test('a tamperer who rewrites every later hash is still caught by an anchor', async () => {
    const org = await sealedOrg('tamper-anchor')
    await anchorHeads(t.db)
    // Rewrite row 20's details and its hash (the last row: no later hash to rewrite) and the head.
    const [row] = await t.admin`select id, org_id, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as ts, actor_type, actor_id, action, target_type, target_id, outcome, request_id, host(ip) as ip, user_agent, details, prev_hash from audit_events where chain_id = ${org} and seq = 20`
    const forged = { ...row, details: { fields: ['slug'] } } as ChainRow & { prev_hash: string }
    const { rowHash } = await import('../src/audit/canonical.ts')
    const hash = rowHash(forged, 20, row.prev_hash)
    await asTamperer(async (sql) => {
      await sql`update audit_events set details = '{"fields":["slug"]}', hash = ${hash} where chain_id = ${org} and seq = 20`
      await sql`update audit_chain_heads set hash = ${hash} where chain_id = ${org}`
    })
    expect(await verifyChain(t.db, org)).toMatchObject({ ok: false, brokenAtSeq: 20, reason: expect.stringContaining('anchor') })
  }, 30_000)
})

describe('grants and the guard trigger', () => {
  let org: string
  let id: string
  beforeAll(async () => {
    org = await newOrg('grants')
    await write(org, 1)
    await sealAll(t.db)
    const [row] = await t.admin`select id from audit_events where chain_id = ${org} and seq = 1`
    id = row.id
  })

  test('as nexgile_app, UPDATE and DELETE of audit_events fail with permission denied', async () => {
    const err = (p: Promise<unknown>) => p.then(() => 'ok', (e) => String((e as Error).message))
    expect(await err(t.db.withOrg(org, (tx) => tx.sql`update audit_events set action = 'org.deleted' where id = ${id}`))).toContain('permission denied')
    expect(await err(t.db.withOrg(org, (tx) => tx.sql`delete from audit_events where id = ${id}`))).toContain('permission denied')
    expect(await err(t.db.withOrg(org, (tx) => tx.sql`update audit_chain_heads set seq = 0 where chain_id = ${org}`))).toContain('permission denied')
  })

  test('as nexgile_system, changing action or re-sealing a sealed row is refused by audit_events_guard', async () => {
    const asSystem = async (fn: (sql: SQL) => Promise<unknown>) => {
      const sql = new SQL(t.url, { max: 1 })
      try {
        return await sql.begin(async (tx) => {
          await tx`set local role nexgile_system`
          return fn(tx as unknown as SQL)
        })
      } catch (e) {
        return String((e as Error).message)
      } finally {
        await sql.close()
      }
    }
    expect(await asSystem((sql) => sql`update audit_events set action = 'org.deleted' where id = ${id}`)).toMatch(/permission denied|audit_events_guard/)
    expect(await asSystem((sql) => sql`update audit_events set seq = 99, prev_hash = 'x', hash = 'y', sealed_at = now() where id = ${id}`)).toContain('audit_events_guard')
    expect(await asSystem((sql) => sql`delete from audit_events where id = ${id}`)).toContain('younger than 90 days')
    // Even a superuser (with triggers on) cannot re-seal or edit a sealed row.
    const asAdmin = (fn: () => Promise<unknown>) => fn().then(() => 'ok', (e) => String((e as Error).message))
    expect(await asAdmin(() => t.admin`update audit_events set details = '{}' where id = ${id}`)).toContain('audit_events_guard')
    expect(await asAdmin(() => t.admin`insert into audit_events (id, org_id, actor_type, action, outcome, seq) values (${Bun.randomUUIDv7()}, ${org}, 'system', 'org.updated', 'success', 5)`)).toContain('cannot arrive sealed')
  })

  test('a sealer connected as a role with nothing but nexgile_system membership (no BYPASSRLS) seals', async () => {
    const role = `test_sealer_${Date.now().toString(36)}`
    const password = crypto.randomUUID()
    // No BYPASSRLS, as on every cloud (D7 in ADR 0007): the platform_roles policy is what lets it see every chain.
    await t.admin.unsafe(`create role ${role} login nobypassrls password '${password}' in role nexgile_system`)
    await t.admin.unsafe(`grant connect on database ${t.name} to ${role}`)
    const u = new URL(t.url)
    u.username = role
    u.password = password
    const db = await createDb({ url: t.url, systemUrl: u.toString(), env: 'test', poolMax: 2 })
    try {
      const sysOrg = await newOrg('sys-grants')
      for (let i = 0; i < 5; i++) await write(sysOrg, i)
      const r = await sealAll(db)
      expect(r.rows).toBeGreaterThanOrEqual(5)
      expect(contiguous(await seqsOf(sysOrg))).toBe(true)
      expect((await verifyChain(db, sysOrg)).ok).toBe(true)
    } finally {
      await db.close()
      await t.admin.unsafe(`revoke connect on database ${t.name} from ${role}`)
      await t.admin.unsafe(`drop owned by ${role}`)
      await t.admin.unsafe(`drop role ${role}`)
    }
  }, 30_000)

  test('writes never wait for a sealer that holds a chain head', async () => {
    const lockOrg = await newOrg('nowait')
    await write(lockOrg, 0)
    await sealAll(t.db)
    const holder = new SQL(t.url, { max: 1 })
    try {
      await holder.begin(async (tx) => {
        await tx`select seq from audit_chain_heads where chain_id = ${lockOrg} for update`
        const started = Date.now()
        await write(lockOrg, 1)
        expect(Date.now() - started).toBeLessThan(1000)
      })
    } finally {
      await holder.close()
    }
  })

  test('a row committed late (earlier occurred_at) is sealed in a later batch with a higher seq; the chain verifies', async () => {
    const lateOrg = await newOrg('late')
    const slow = new SQL(t.url, { max: 1 })
    try {
      await slow.begin(async (tx) => {
        await tx`select set_config('app.org_id', ${lateOrg}, true)`
        // occurred_at = now() of this transaction, which started before the other rows.
        await tx`insert into audit_events (id, org_id, actor_type, action, target_type, target_id, outcome, details) values (${Bun.randomUUIDv7()}, ${lateOrg}, 'system', 'org.updated', 'organization', ${lateOrg}, 'success', '{"fields":["name"]}')`
        for (let i = 0; i < 3; i++) await write(lateOrg, i)
        await sealAll(t.db)
      })
    } finally {
      await slow.close()
    }
    await sealAll(t.db)
    const rows = await t.admin`select seq::int as seq, occurred_at from audit_events where chain_id = ${lateOrg} order by seq`
    expect(rows.map((r: { seq: number }) => r.seq)).toEqual([1, 2, 3, 4])
    expect(new Date(rows[3].occurred_at).getTime()).toBeLessThan(new Date(rows[0].occurred_at).getTime())
    expect((await verifyChain(t.db, lateOrg)).ok).toBe(true)
  })
})

describe('sealer processes', () => {
  const FIXTURE = ['bun', join(import.meta.dir, 'fixtures/audit-sealer-process.ts')]

  function sealer(env: Record<string, string>) {
    const proc = Bun.spawn(FIXTURE, { env: { ...process.env, DATABASE_URL: t.url, ...env }, stdout: 'pipe', stderr: 'pipe' })
    const lines: string[] = []
    const reader = (async () => {
      const decoder = new TextDecoder()
      let buf = ''
      for await (const chunk of proc.stdout) {
        buf += decoder.decode(chunk)
        let nl: number
        while ((nl = buf.indexOf('\n')) >= 0) {
          lines.push(buf.slice(0, nl))
          buf = buf.slice(nl + 1)
        }
      }
    })()
    return { proc, lines, reader }
  }

  test('two sealer processes sealing the same chains at once end with seq 1..n, no gaps or repeats, verify --all 0', async () => {
    const orgs = [await newOrg('race-a'), await newOrg('race-b')]
    const writes = Promise.all(Array.from({ length: 10 }, async (_, c) => {
      for (let i = 0; i < 200; i++) await write(orgs[(c + i) % 2]!, i)
    }))
    const a = sealer({ SEAL_BATCH: '50', SEAL_PASSES: '40' })
    const b = sealer({ SEAL_BATCH: '50', SEAL_PASSES: '40' })
    await writes
    await Promise.all([a.proc.exited, b.proc.exited])
    await sealAll(t.db)
    for (const org of orgs) {
      const seqs = await seqsOf(org)
      expect(seqs.length).toBe(1000)
      expect(contiguous(seqs)).toBe(true)
    }
    expect((await runVerify('--all')).code).toBe(0)
    // Both processes sealed something.
    const sealedBy = (s: { lines: string[] }) => s.lines.filter((l) => l.includes('"event":"writing"')).length
    console.log(`two sealers: batches written ${sealedBy(a)} and ${sealedBy(b)}`)
  }, 120_000)

  test('a sealer killed with SIGKILL mid-batch leaves no half-sealed rows; after a restart seq is 1..n and verify --all is 0', async () => {
    const org = await newOrg('kill')
    for (let i = 0; i < 300; i++) await write(org, i)
    const victim = sealer({ SEAL_BATCH: '1000', SEAL_HOLD_MS: '10000', SEAL_ONCE: '1' })
    const deadline = Date.now() + 15_000
    while (!victim.lines.some((l) => l.includes('"event":"writing"')) && Date.now() < deadline) await Bun.sleep(50)
    expect(victim.lines.some((l) => l.includes('"event":"writing"'))).toBe(true)
    victim.proc.kill('SIGKILL')
    await victim.proc.exited
    // The killed transaction rolled back whole: nothing of this chain is sealed and its head did not move.
    expect(await seqsOf(org)).toEqual([])
    const [head] = await t.admin`select seq::int as seq from audit_chain_heads where chain_id = ${org}`
    expect(head?.seq ?? 0).toBe(0)
    const again = sealer({ SEAL_ONCE: '1' })
    expect(await again.proc.exited).toBe(0)
    const seqs = await seqsOf(org)
    expect(seqs.length).toBe(300)
    expect(contiguous(seqs)).toBe(true)
    expect((await runVerify('--all')).code).toBe(0)
  }, 60_000)
})

describe('the platform chain', () => {
  test('sign-in failures without an organisation are sealed in the platform chain; verify --platform exits 0; no organisation sees them', async () => {
    const marker = `plat-${Date.now()}`
    for (let i = 0; i < 5; i++) {
      await sink.record({ action: 'auth.sign_in.failed', orgId: null, actor: { type: 'anonymous', id: null }, outcome: 'failure', details: { reason: 'token_invalid' }, requestId: `${marker}-${i}` })
    }
    await sealAll(t.db)
    const rows = await t.admin`select chain_id, seq from audit_events where request_id like ${marker + '%'}`
    expect(rows.length).toBe(5)
    for (const r of rows) expect([r.chain_id, r.seq !== null]).toEqual([PLATFORM_CHAIN_ID, true])
    const v = await runVerify('--platform')
    expect(v.code).toBe(0)
    const org = await newOrg('plat-view')
    const seen = await t.db.withOrg(org, (tx) => tx.sql`select count(*)::int as n from audit_events where request_id like ${marker + '%'}`)
    expect(seen[0].n).toBe(0)
  }, 30_000)
})

describe('jobs', () => {
  function ctxFor(db: Db): { ctx: JobContext; entries: () => Record<string, unknown>[] } {
    const { logger, entries } = createCapturingLogger({ env: 'test', version: 'test' })
    return {
      entries,
      ctx: { jobId: 'j1', kind: 'audit.verify', orgId: null, attempt: 1, maxAttempts: 3, log: logger, signal: new AbortController().signal, db, queue: undefined as never, now: () => new Date() },
    }
  }

  test('the weekly audit.verify job logs audit.chain_broken at error level with the chain id and seq, and counts it', async () => {
    const org = await newOrg('job-verify')
    for (let i = 0; i < 6; i++) await write(org, i)
    await sealAll(t.db)
    await asTamperer((sql) => sql`update audit_events set details = '{"fields":["slug"]}' where chain_id = ${org} and seq = 3`)
    const registry = new JobRegistry()
    const metrics = new MetricsRegistry()
    registerAuditJobs(registry, { auditRetentionDays: 400, metrics })
    const { ctx, entries } = ctxFor(t.db)
    await registry.get('audit.verify')!.handler({}, ctx)
    const broken = entries().filter((e) => e.event === 'audit.chain_broken')
    expect(broken.some((e) => e.level === 'error' && e.chain_id === org && e.seq === 3)).toBe(true)
    expect(auditMetricsFor(metrics).verifyFailures.get()).toBeGreaterThanOrEqual(1)
    // Put the row back so later tests' verify --all stays green.
    await asTamperer((sql) => sql`update audit_events set details = '{"fields":["name"]}' where chain_id = ${org} and seq = 3`)
    expect((await verifyChain(t.db, org)).ok).toBe(true)
  }, 30_000)

  test('audit.anchor writes one daily anchor per chain and one audit.anchor log line each', async () => {
    const orgs = [await newOrg('anchor-a'), await newOrg('anchor-b')]
    for (const org of orgs) for (let i = 0; i < 3; i++) await write(org, i)
    await sealAll(t.db)
    const registry = new JobRegistry()
    registerAuditJobs(registry, { auditRetentionDays: 400 })
    const { ctx, entries } = ctxFor(t.db)
    await registry.get('audit.anchor')!.handler({}, ctx)
    for (const org of orgs) {
      const anchors = await t.admin`select seq::int as seq, hash, reason from audit_anchors where chain_id = ${org}`
      const [head] = await t.admin`select seq::int as seq, hash from audit_chain_heads where chain_id = ${org}`
      expect(anchors).toEqual([{ seq: head.seq, hash: head.hash, reason: 'daily' }])
      expect(entries().filter((e) => e.msg === 'audit.anchor' && e.chainId === org && e.seq === head.seq && e.hash === head.hash)).toHaveLength(1)
    }
    // A second run on unchanged heads adds nothing.
    const before = (await t.admin`select count(*)::int as n from audit_anchors`)[0].n
    await registry.get('audit.anchor')!.handler({}, ctx)
    expect((await t.admin`select count(*)::int as n from audit_anchors`)[0].n).toBe(before)
  }, 30_000)
})

describe('canonical lines through jsonb', () => {
  test('1,000 random details objects round-trip through jsonb to the same canonical line', async () => {
    const org = await newOrg('jsonb')
    const rand = mulberry32(42)
    const sent = new Map<string, Record<string, unknown>>()
    await t.db.withOrg(org, async (tx) => {
      for (let i = 0; i < 1000; i++) {
        const id = Bun.randomUUIDv7()
        const details = randomDetails(rand)
        sent.set(id, details)
        await tx.sql`insert into audit_events (id, org_id, actor_type, action, outcome, details) values (${id}, ${org}, 'system', 'org.updated', 'success', ${details}::jsonb)`
      }
    })
    const rows = await t.admin`select id, org_id, to_char(occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as ts, actor_type, actor_id, action, target_type, target_id, outcome, request_id, host(ip) as ip, user_agent, details from audit_events where chain_id = ${org}`
    expect(rows.length).toBe(1000)
    for (const row of rows as ChainRow[]) {
      const original = { ...row, details: sent.get(row.id) } as ChainRow
      expect(canonicalAuditLine(row, 1, AUDIT_GENESIS_HASH)).toBe(canonicalAuditLine(original, 1, AUDIT_GENESIS_HASH))
    }
    // These rows bypassed the sink's schema on purpose; seal and verify them all the same.
    await sealAll(t.db)
    expect((await verifyChain(t.db, org)).ok).toBe(true)
  }, 60_000)
})

describe('upgrade over data of the previous release', () => {
  test('rows written before the migration get their chain, and a writer that does not set chain_id keeps working', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'plt10-migrations-'))
    for (const f of readdirSync(MIGRATIONS_DIR)) if (f < '0006' || !f.endsWith('.sql')) cpSync(join(MIGRATIONS_DIR, f), join(dir, f))
    const old = await createTestDatabase({ migrationsDir: dir, report: false })
    const admin = new SQL(old.url, { max: 2 })
    try {
      const orgId = Bun.randomUUIDv7()
      await admin`insert into organizations (id, slug, name) values (${orgId}, ${'old-' + orgId.slice(-8)}, 'Old')`
      await admin`insert into audit_events (id, org_id, actor_type, action, outcome, details) values (${Bun.randomUUIDv7()}, ${orgId}, 'user', 'org.updated', 'success', '{"fields":["name"]}')`
      await admin`insert into audit_events (id, org_id, actor_type, action, outcome, details) values (${Bun.randomUUIDv7()}, ${null}, 'anonymous', 'auth.sign_in.failed', 'failure', '{"reason":"token_invalid"}')`
      const result = await runMigrations({ url: old.url, dir: MIGRATIONS_DIR, env: 'test', print: () => {} })
      expect(result.applied.some((f) => f.startsWith('0006'))).toBe(true)
      const chains = await admin`select org_id, chain_id from audit_events order by org_id nulls last`
      expect(chains.map((r: { org_id: string | null; chain_id: string }) => r.chain_id)).toEqual([orgId, PLATFORM_CHAIN_ID])
      // The previous release's insert names no chain_id.
      await admin`insert into audit_events (id, org_id, actor_type, action, outcome, details) values (${Bun.randomUUIDv7()}, ${orgId}, 'user', 'org.updated', 'success', '{"fields":["slug"]}')`
      const sealed = await sealAll(old.db)
      expect(sealed.rows).toBe(3)
      expect((await verifyAll(old.db)).every((r) => r.ok)).toBe(true)
    } finally {
      await admin.close()
      await old.drop()
    }
  }, 60_000)
})
