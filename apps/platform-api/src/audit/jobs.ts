/**
 * The audit log's jobs (PLT-10), registered by `registerPlatformJobs` for the worker role:
 * - `audit.seal`, every 2 s: seal new rows into their chains (sealer.ts); `audit_seal_lag_seconds`,
 *   `audit_unsealed_rows`;
 * - `audit.verify`, weekly: verify every chain (verify.ts); a broken chain logs `audit.chain_broken` at error level
 *   (chain id, seq, reason) and increments `audit_chain_verify_failures_total`;
 * - `audit.anchor`, daily: copy every chain head into `audit_anchors` (`daily`) and the log (`msg: "audit.anchor"`);
 * - `audit.count`, every 10 minutes: count the days that are over for the overview (overview/counting.ts);
 * - `audit.prove`, when somebody asks for it: verify one organisation's chain (overview/seal.ts), with the same alarm as the weekly one;
 * - `audit.retention`, daily: per chain, write a `retention` anchor at the last row it will delete, then delete sealed
 *   rows older than PLATFORM_AUDIT_RETENTION_DAYS in batches of 5,000 (verify starts from that anchor), and the names of that time (named.ts).
 */
import { retainActivity } from './activity.ts'
import type { Db } from '@nexgile/db'
import type { JobRegistry } from '../jobs/registry.ts'
import { MetricsRegistry } from '../observability/metrics.ts'
import type { Logger } from '../observability/logger.ts'
import { countAll, keepCountsFrom } from './overview/counting.ts'
import { AUDIT_PROVE_JOB, giveUpProof, noteWeeklyProof, PROOF_GIVEN_UP_SECONDS, prove } from './overview/seal.ts'
import { sealAll } from './sealer.ts'
import { auditMetricsFor } from './sink.ts'
import { type ChainVerifyResult, listChains, verifyAll } from './verify.ts'

export const AUDIT_SEAL_EVERY_SECONDS = 2
export const AUDIT_VERIFY_EVERY_SECONDS = 7 * 86_400
export const AUDIT_ANCHOR_EVERY_SECONDS = 86_400
export const AUDIT_COUNT_EVERY_SECONDS = 600
export const AUDIT_RETENTION_EVERY_SECONDS = 86_400
export const AUDIT_RETENTION_BATCH_ROWS = 5000
/** The shortest audit retention startup accepts (the guard trigger refuses deleting anything younger). */
export const AUDIT_MIN_RETENTION_DAYS = 90

export interface AuditJobOptions {
  auditRetentionDays: number
  /** PLATFORM_ACTIVITY_RETENTION_DAYS (default 90). */
  activityRetentionDays?: number
  metrics?: MetricsRegistry
}

/** Daily anchors: one row per chain head (`on conflict do nothing`, so a repeat of the same head adds nothing). */
export async function anchorHeads(db: Db, log?: Logger): Promise<number> {
  const heads = await db.system(
    'audit.anchor',
    (tx) => tx.named('audit.anchor')<{ chain_id: string; seq: string; hash: string }>`
      insert into audit_anchors (chain_id, seq, hash, reason)
      select chain_id, seq, hash, 'daily' from audit_chain_heads where seq > 0
      on conflict (chain_id, seq, reason) do nothing
      returning chain_id, seq::text as seq, hash`,
    { name: 'audit.anchor' },
  )
  for (const h of heads) log?.info('audit.anchor', { event: 'audit.anchor', chainId: h.chain_id, seq: Number(h.seq), hash: h.hash })
  return heads.length
}

export interface RetentionResult {
  chainId: string
  deleted: number
  anchorSeq: number | null
}

/**
 * Audit retention of one chain: the last row to delete is the one before the oldest row newer than the cutoff (so a
 * row is never deleted while an earlier position must stay). It becomes a `retention` anchor in the same transaction
 * as the first batch of deletions, so a refused delete (the guard keeps anything younger than 90 days) leaves no
 * anchor behind; later batches delete the rest up to it.
 */
export async function retainChain(db: Db, chainId: string, cutoff: Date, batchRows = AUDIT_RETENTION_BATCH_ROWS): Promise<RetentionResult> {
  let anchorSeq: number | null = null
  let deleted = 0
  for (let first = true; ; first = false) {
    const batch = await db.system(
      'audit.retention',
      async (tx) => {
        if (first) {
          const [bound] = await tx.named('audit.retention_bound')<{ last: string | null }>`
            select (coalesce(
              (select min(seq) from audit_events where chain_id = ${chainId} and seq is not null and occurred_at >= ${cutoff}),
              (select max(seq) + 1 from audit_events where chain_id = ${chainId} and seq is not null)
            ) - 1)::text as last`
          const last = bound?.last === null || bound?.last === undefined ? 0 : Number(bound.last)
          if (last <= 0) return null
          const [row] = await tx.named('audit.retention_row')<{ hash: string }>`select hash from audit_events where chain_id = ${chainId} and seq = ${last}`
          if (!row) return null
          await tx.named('audit.retention_anchor')`
            insert into audit_anchors (chain_id, seq, hash, reason) values (${chainId}, ${last}, ${row.hash}, 'retention')
            on conflict (chain_id, seq, reason) do nothing`
          anchorSeq = last
          await keepCountsFrom(tx, chainId, cutoff)
        }
        const rows = await tx.named('audit.retention_delete')<{ id: string }>`
          delete from audit_events where id in (
            select id from audit_events where chain_id = ${chainId} and seq is not null and seq <= ${anchorSeq} order by seq limit ${batchRows}
          ) returning id`
        return rows.length
      },
      { name: 'audit.retention' },
    )
    if (batch === null) return { chainId, deleted: 0, anchorSeq: null }
    deleted += batch
    if (batch < batchRows) break
  }
  return { chainId, deleted, anchorSeq }
}

export async function retainAll(db: Db, cutoff: Date): Promise<RetentionResult[]> {
  const out: RetentionResult[] = []
  for (const chainId of await listChains(db)) out.push(await retainChain(db, chainId, cutoff))
  return out
}

/** Names of what the log was about go with its entries: one that ended before the cutoff belongs to no entry that is left (migration 0848_audit_names.sql). */
export async function forgetNames(db: Db, cutoff: Date, batchRows = AUDIT_RETENTION_BATCH_ROWS): Promise<number> {
  for (let forgotten = 0; ; ) {
    const gone = await db.system(
      'audit.retention',
      (tx) => tx.named('audit.names_forget')`
        delete from audit_names where (org_id, id, until) in (select org_id, id, until from audit_names where until < ${cutoff} order by until limit ${batchRows}) returning 1`,
      { name: 'audit.names_forget' },
    )
    forgotten += gone.length
    if (gone.length < batchRows) return forgotten
  }
}

export function registerAuditJobs(registry: JobRegistry, options: AuditJobOptions): void {
  const metrics = auditMetricsFor(options.metrics ?? new MetricsRegistry())
  /** A chain that does not match is an incident, whoever asked for the check. */
  const alarm = (r: ChainVerifyResult, log: Logger) => {
    if (r.ok) return
    metrics.verifyFailures.inc()
    log.error('audit.chain_broken', { event: 'audit.chain_broken', chain_id: r.chainId, seq: r.brokenAtSeq, reason: r.reason })
  }
  if (!registry.has('audit.seal')) {
    registry.register('audit.seal', {
      samplePayload: {},
      schedule: { everySeconds: AUDIT_SEAL_EVERY_SECONDS },
      maxAttempts: 2,
      async handler(_payload, ctx) {
        const result = await sealAll(ctx.db, { budgetMs: 20_000 })
        for (const lag of result.lagSeconds) metrics.sealLag.observe(undefined, lag)
        metrics.unsealed.set(result.left)
        if (result.rows > 0) ctx.log.debug('Audit rows sealed', { event: 'audit_sealed', rows: result.rows, chains: result.chains, left: result.left })
      },
    })
  }
  if (!registry.has('audit.verify')) {
    registry.register('audit.verify', {
      samplePayload: {},
      schedule: { everySeconds: AUDIT_VERIFY_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const results = await verifyAll(ctx.db, (result) => noteWeeklyProof(ctx.db, result, ctx.now()))
        for (const r of results) alarm(r, ctx.log)
        ctx.log.info('Audit chains verified', { event: 'audit_verified', chains: results.length, broken: results.filter((x) => !x.ok).length })
      },
    })
  }
  if (!registry.has('audit.count')) {
    registry.register('audit.count', {
      samplePayload: {},
      schedule: { everySeconds: AUDIT_COUNT_EVERY_SECONDS },
      maxAttempts: 2,
      async handler(_payload, ctx) {
        const looked = await countAll(ctx.db, ctx.now())
        if (looked > 0) ctx.log.info('Audit events counted', { event: 'audit_counted', organizations: looked })
        await giveUpProof(ctx.db, ctx.now(), { before: new Date(ctx.now().getTime() - PROOF_GIVEN_UP_SECONDS * 1000) })
      },
    })
  }
  if (!registry.has(AUDIT_PROVE_JOB)) {
    registry.register(AUDIT_PROVE_JOB, {
      samplePayload: { org_id: '01a2273d-97a2-7000-9e62-918f72541c7c' },
      maxAttempts: 3,
      async handler(payload, ctx) {
        const orgId = String(payload.org_id)
        try {
          const result = await prove(ctx.db, orgId, ctx.now)
          if (result) alarm(result, ctx.log)
        } catch (error) {
          if (ctx.attempt >= ctx.maxAttempts) await giveUpProof(ctx.db, ctx.now(), { orgId })
          throw error
        }
      },
    })
  }
  if (!registry.has('audit.anchor')) {
    registry.register('audit.anchor', {
      samplePayload: {},
      schedule: { everySeconds: AUDIT_ANCHOR_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        await anchorHeads(ctx.db, ctx.log)
      },
    })
  }
  if (!registry.has('audit.retention')) {
    registry.register('audit.retention', {
      samplePayload: {},
      schedule: { everySeconds: AUDIT_RETENTION_EVERY_SECONDS },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const cutoff = new Date(ctx.now().getTime() - options.auditRetentionDays * 86_400_000)
        const results = await retainAll(ctx.db, cutoff)
        const names = await forgetNames(ctx.db, cutoff)
        const deleted = results.reduce((n, r) => n + r.deleted, 0)
        const activityCutoff = new Date(ctx.now().getTime() - (options.activityRetentionDays ?? 90) * 86_400_000)
        const activityDeleted = await retainActivity(ctx.db, activityCutoff)
        ctx.log.info('Audit retention done', {
          event: 'audit_retention',
          audit_rows_deleted: deleted,
          chains: results.filter((r) => r.deleted > 0).length,
          activity_rows_deleted: activityDeleted,
          names_deleted: names,
        })
      },
    })
  }
}
