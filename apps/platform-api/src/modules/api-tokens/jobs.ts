/**
 * The API token jobs of the worker role (PLT-14 step 8). Both find their rows across organisations through the system
 * task `api_tokens.sweep` (ids, organisations and times only) and act in each organisation's `withOrg`.
 *
 * - `api_tokens.expiry`, hourly:
 *   - a token that expires within 7 days gets one `api_token.expiring` notice: to its owner for a personal token,
 *     and to the creator (while a member) and the owners and admins for a service token. A token made for 7 days or
 *     less is warned at the next run. For the token of the company's directory it goes to the owners, who alone can make a new one.
 *   - a token that has expired is audited `api_token.expired` once.
 * - `api_tokens.cleanup`, daily: rows revoked or expired more than 30 days ago are deleted, in batches of 1000. Their name stays in
 *   `ended_api_tokens`, so that the record can say through which token something was done (OPN-1).
 */
import type { Db } from '@nexgile/db'
import { DIRECTORY_SCOPE } from '@nexgile/platform-client'
import { recordedTargets } from '../../audit/recorded.ts'
import type { AuditSink } from '../../audit/sink.ts'
import { isOwnerRow, memberMay } from '../../authz/own-roles.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Notifier } from '../../notifications/notify.ts'

export const API_TOKEN_JOB_PERIODS = { 'api_tokens.expiry': 3600, 'api_tokens.cleanup': 86_400 } as const
export const EXPIRY_NOTICE_MS = 7 * 86_400_000
export const KEEP_ENDED_MS = 30 * 86_400_000
const BATCH = 1000

export interface ApiTokenJobDeps {
  db: Db
  notifier: Notifier
  auditSink: AuditSink
}

interface DueRow {
  id: string
  org_id: string
  kind: 'personal' | 'service'
  user_id: string | null
  created_by: string
  name: string
  directory: boolean
  expires_at: Date
}

/** The notices and expiry rows of one run; returns how many of each. */
export async function runTokenExpiry(deps: ApiTokenJobDeps, now: Date): Promise<{ notices: number; expired: number }> {
  const out = { notices: 0, expired: 0 }
  const warn = await deps.db.system('api_tokens.sweep', (tx) =>
    tx.named('api_tokens.expiring')<DueRow>`
      select id, org_id, kind, user_id, created_by, name, ${DIRECTORY_SCOPE}::text = any(scopes) as directory, expires_at from api_tokens
      where revoked_at is null and expiry_notified_at is null and expires_at > ${now} and expires_at <= ${new Date(now.getTime() + EXPIRY_NOTICE_MS)}
      order by expires_at limit ${BATCH}`,
  )
  for (const t of warn) {
    await deps.db.withOrg(
      t.org_id,
      async (tx) => {
        // Marked first, in the same transaction: two workers never send it twice.
        const claimed = await tx.named('api_tokens.mark_notified')`update api_tokens set expiry_notified_at = ${now} where id = ${t.id} and expiry_notified_at is null returning id`
        if (claimed.length === 0) return
        let recipients: string[]
        if (t.kind === 'personal') recipients = t.user_id ? [t.user_id] : []
        else {
          const rows = await tx.named('api_tokens.service_recipients')<{ user_id: string }>`
            select m.user_id from memberships m where m.org_id = ${tx.orgId} and (${isOwnerRow(tx)} or (not ${t.directory}::boolean and (${memberMay(tx, 'api_token.service.manage')} or m.user_id = ${t.created_by})))`
          recipients = rows.map((r) => r.user_id)
        }
        if (recipients.length === 0) return
        await deps.notifier.notify(tx, {
          type: 'api_token.expiring',
          orgId: tx.orgId,
          recipients,
          payload: { id: t.id, name: t.name, kind: t.kind, expiresAt: new Date(t.expires_at).toISOString(), ...(t.directory ? { directory: true as const } : {}) },
          dedupeKey: `api_token.expiring:${t.id}`,
        })
        out.notices += 1
      },
      { name: 'api_tokens.expiry_notice' },
    )
  }
  // Expired (and kept): one api_token.expired row each, never a second. Whether a row exists is asked of the audit
  // module, in the token's organisation, under a lock on the token so two workers do not both write it.
  const expired = await deps.db.system('api_tokens.sweep', (tx) =>
    tx.named('api_tokens.expired')<{ id: string; org_id: string; kind: 'personal' | 'service' }>`
      select id, org_id, kind from api_tokens
      where revoked_at is null and expires_at <= ${now} and expires_at > ${new Date(now.getTime() - KEEP_ENDED_MS)}
      order by expires_at limit ${BATCH}`,
  )
  for (const t of expired) {
    const wrote = await deps.db.withOrg(
      t.org_id,
      async (tx) => {
        await tx.named('api_tokens.lock_row')`select id from api_tokens where id = ${t.id} for update`
        if ((await recordedTargets(tx, 'api_token.expired', [t.id])).size > 0) return false
        await deps.auditSink.record(
          { action: 'api_token.expired', orgId: t.org_id, actor: { type: 'system', id: null }, target: { type: 'api_token', id: t.id }, outcome: 'success', details: { kind: t.kind } },
          tx,
        )
        return true
      },
      { name: 'api_tokens.expired_audit' },
    )
    if (wrote) out.expired += 1
  }
  return out
}

/** Deletes rows that ended (revoked or expired) more than 30 days ago, and leaves their names for the record (ended_api_tokens); returns how many. */
export async function runTokenCleanup(db: Db, now: Date): Promise<number> {
  const before = new Date(now.getTime() - KEEP_ENDED_MS)
  let total = 0
  for (;;) {
    const n = (
      await db.system('api_tokens.sweep', (tx) =>
        tx.named('api_tokens.cleanup')`
          with gone as (
            delete from api_tokens where id in (
              select id from api_tokens where (revoked_at is not null and revoked_at < ${before}) or expires_at < ${before} limit ${BATCH}
            ) returning org_id, id, user_id, name, least(coalesce(revoked_at, expires_at), expires_at) as ended_at, rested_from, rested_until
          )
          insert into ended_api_tokens (org_id, id, user_id, name, ended_at, rested_from, rested_until)
          select org_id, id, user_id, name, ended_at, rested_from, rested_until from gone returning 1`,
      )
    ).length
    total += n
    if (n < BATCH) return total
  }
}

export function registerApiTokenJobs(registry: JobRegistry, deps: ApiTokenJobDeps): void {
  const reg = (kind: keyof typeof API_TOKEN_JOB_PERIODS, handler: Parameters<JobRegistry['register']>[1]['handler']) => {
    if (!registry.has(kind)) registry.register(kind, { samplePayload: {}, schedule: { everySeconds: API_TOKEN_JOB_PERIODS[kind] }, maxAttempts: 3, handler })
  }
  reg('api_tokens.expiry', async (_p, ctx) => {
    const r = await runTokenExpiry({ ...deps, db: ctx.db }, ctx.now())
    if (r.notices > 0 || r.expired > 0) ctx.log.info('API token expiry checked', { event: 'api_tokens_expiry', notices: r.notices, expired: r.expired })
  })
  reg('api_tokens.cleanup', async (_p, ctx) => {
    const deleted = await runTokenCleanup(ctx.db, ctx.now())
    ctx.log.info('Ended API tokens deleted', { event: 'api_tokens_cleanup', deleted })
  })
}
