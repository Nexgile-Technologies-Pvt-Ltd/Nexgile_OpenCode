/**
 * PLT-10 M2 against PostgreSQL: audit retention (step 11).
 * - rows older than PLATFORM_AUDIT_RETENTION_DAYS (400) are deleted by the audit.retention job in batches of 5,000,
 *   a `retention` anchor is written at the last deleted row, and verify still passes (it starts from that anchor);
 * - the boundary: a row exactly at the cutoff stays, one a millisecond older goes;
 * - a later row with an older occurred_at never makes an earlier, newer row go;
 * - tampering after the anchor is still caught, and deleting the anchor itself is too;
 * - the guard refuses deleting anything younger than 90 days, whatever the job is told.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { SQL } from 'bun'
import { registerAuditJobs, retainChain } from '../src/audit/jobs.ts'
import { sealAll } from '../src/audit/sealer.ts'
import { verifyChain } from '../src/audit/verify.ts'
import { JobRegistry, type JobContext } from '../src/jobs/registry.ts'
import { createCapturingLogger } from '../src/observability/logger.ts'
import { platformTestDb, type PlatformTestDb } from './helpers/platform-db.ts'

const DAY = 86_400_000

let t: PlatformTestDb
beforeAll(async () => {
  t = await platformTestDb()
}, 60_000)
afterAll(async () => t?.drop())

async function newOrg(tag: string): Promise<string> {
  const id = Bun.randomUUIDv7()
  await t.db.withOrg(id, (tx) => tx.sql`insert into organizations (id, slug, name) values (${id}, ${`${tag}-${id.slice(-8)}`}, ${tag})`)
  return id
}

/** `n` rows of `org` that happened `ageDays` ago (written as the superuser, as an old release's rows would be). */
async function backdated(org: string, n: number, at: Date): Promise<void> {
  const rows = Array.from({ length: n }, (_, i) => ({
    id: Bun.randomUUIDv7(),
    org_id: org,
    occurred_at: new Date(at.getTime() + i),
    actor_type: 'system',
    action: 'org.updated',
    target_type: 'organization',
    target_id: org,
    outcome: 'success',
    details: { fields: ['name'] },
  }))
  for (let i = 0; i < rows.length; i += 1000) await t.admin`insert into audit_events ${t.admin(rows.slice(i, i + 1000))}`
}

function jobCtx(now: Date): JobContext {
  const { logger } = createCapturingLogger({ env: 'test', version: 'test' })
  return { jobId: 'j', kind: 'audit.retention', orgId: null, attempt: 1, maxAttempts: 3, log: logger, signal: new AbortController().signal, db: t.db, queue: undefined as never, now: () => now }
}

describe('audit.retention', () => {
  test('rows older than 400 days are deleted in batches, a retention anchor is written, and verify still passes', async () => {
    const org = await newOrg('ret')
    const now = new Date()
    await backdated(org, 12_000, new Date(now.getTime() - 500 * DAY))
    await backdated(org, 50, new Date(now.getTime() - 100 * DAY))
    await sealAll(t.db, { budgetMs: 60_000 })
    expect((await verifyChain(t.db, org)).ok).toBe(true)

    const registry = new JobRegistry()
    registerAuditJobs(registry, { auditRetentionDays: 400 })
    await registry.get('audit.retention')!.handler({}, jobCtx(now))

    const left = await t.admin`select min(seq)::int as first, count(*)::int as n from audit_events where chain_id = ${org}`
    expect(left[0]).toEqual({ first: 12_001, n: 50 })
    const anchors = await t.admin`select seq::int as seq, reason from audit_anchors where chain_id = ${org}`
    expect(anchors).toEqual([{ seq: 12_000, reason: 'retention' }])
    expect(await verifyChain(t.db, org)).toMatchObject({ ok: true, fromSeq: 12_001, rows: 50, lastSeq: 12_050 })

    // A second run deletes nothing more and adds no anchor.
    await registry.get('audit.retention')!.handler({}, jobCtx(now))
    expect((await t.admin`select count(*)::int as n from audit_events where chain_id = ${org}`)[0].n).toBe(50)
    expect((await t.admin`select count(*)::int as n from audit_anchors where chain_id = ${org}`)[0].n).toBe(1)
  }, 120_000)

  test('the boundary: a row exactly at the cutoff stays, a row one millisecond older goes', async () => {
    const org = await newOrg('ret-edge')
    const now = new Date()
    const cutoff = new Date(now.getTime() - 400 * DAY)
    await backdated(org, 1, new Date(cutoff.getTime() - 1))
    await backdated(org, 1, cutoff)
    await sealAll(t.db)
    const r = await retainChain(t.db, org, cutoff)
    expect(r).toMatchObject({ deleted: 1, anchorSeq: 1 })
    const rows = await t.admin`select seq::int as seq from audit_events where chain_id = ${org}`
    expect(rows).toEqual([{ seq: 2 }])
    expect((await verifyChain(t.db, org)).ok).toBe(true)
  })

  test('a later row with an older occurred_at never makes an earlier, newer row go', async () => {
    const org = await newOrg('ret-order')
    const now = new Date()
    const cutoff = new Date(now.getTime() - 400 * DAY)
    await backdated(org, 3, new Date(now.getTime() - 300 * DAY)) // seq 1..3: newer than the cutoff
    await sealAll(t.db)
    await backdated(org, 2, new Date(now.getTime() - 500 * DAY)) // seq 4..5: older, sealed after them
    await sealAll(t.db)
    const r = await retainChain(t.db, org, cutoff)
    expect(r.deleted).toBe(0)
    expect((await t.admin`select count(*)::int as n from audit_events where chain_id = ${org}`)[0].n).toBe(5)
  })

  test('tampering after the retention anchor is caught; deleting the anchor itself is caught too', async () => {
    const org = await newOrg('ret-tamper')
    const now = new Date()
    await backdated(org, 10, new Date(now.getTime() - 500 * DAY))
    await backdated(org, 10, new Date(now.getTime() - 100 * DAY))
    await sealAll(t.db)
    await retainChain(t.db, org, new Date(now.getTime() - 400 * DAY))
    expect((await verifyChain(t.db, org)).ok).toBe(true)
    const tamper = async (fn: (sql: SQL) => Promise<unknown>) => {
      const sql = new SQL(t.url, { max: 1 })
      try {
        await sql.begin(async (tx) => {
          await tx`set local session_replication_role = replica`
          await fn(tx as unknown as SQL)
        })
      } finally {
        await sql.close()
      }
    }
    await tamper((sql) => sql`update audit_events set details = '{"fields":["slug"]}' where chain_id = ${org} and seq = 15`)
    expect(await verifyChain(t.db, org)).toMatchObject({ ok: false, brokenAtSeq: 15 })
    await tamper((sql) => sql`update audit_events set details = '{"fields":["name"]}' where chain_id = ${org} and seq = 15`)
    expect((await verifyChain(t.db, org)).ok).toBe(true)
    await tamper((sql) => sql`delete from audit_anchors where chain_id = ${org} and reason = 'retention'`)
    expect(await verifyChain(t.db, org)).toMatchObject({ ok: false, brokenAtSeq: 1 })
  }, 60_000)

  test('the guard refuses deleting a sealed row younger than 90 days, whatever the cutoff', async () => {
    const org = await newOrg('ret-guard')
    const now = new Date()
    await backdated(org, 2, new Date(now.getTime() - 89 * DAY))
    await sealAll(t.db)
    const err = await retainChain(t.db, org, new Date(now.getTime() + DAY)).catch((e) => e)
    expect(String(err?.message ?? err)).toContain('younger than 90 days')
    expect((await t.admin`select count(*)::int as n from audit_events where chain_id = ${org}`)[0].n).toBe(2)
    // The anchor was written in the refused transaction, so it is gone too: verify still checks both rows.
    expect((await t.admin`select count(*)::int as n from audit_anchors where chain_id = ${org}`)[0].n).toBe(0)
    expect(await verifyChain(t.db, org)).toMatchObject({ ok: true, rows: 2, fromSeq: 1 })
  })
})
