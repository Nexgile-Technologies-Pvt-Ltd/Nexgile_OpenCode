/**
 * Accesses that are over (SGN-2, the worker): `guests.expire` runs every minute. An access whose last day has passed
 * gives nothing from that moment (`guest_documents()` asks the clock); the job writes that it ended, ends the stays that
 * have nothing left, and has the open documents look at their people's rights, so an open page closes. Once a day,
 * `guests.cleanup` deletes the notes of who read what on which day (the audit log keeps them), and every invitation 7
 * days after its link stopped working, as `privacy.retention` does with members' invitations.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import type { Logger } from '../../observability/logger.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { notifyOrgRightsChanged } from '../collab/rights.ts'
import { endEmptyStays, lockGuests } from './service.ts'
import { DAY_MS } from './store.ts'

export const GUEST_EXPIRY_JOB = 'guests.expire'
export const GUEST_CLEANUP_JOB = 'guests.cleanup'
const BATCH = 500
/** An invitation is deleted this long after its link stopped working, accepted or not. */
export const INVITATION_KEPT_DAYS = 7

export interface GuestExpiryEnv {
  db: Db
  now: () => number
  specs: SpecsEventContext
  audit: AuditSink
  logger: Pick<Logger, 'warn'>
}

export function guestExpiryEnv(deps: AppDeps): GuestExpiryEnv {
  return { db: deps.db, now: deps.now, specs: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }, audit: deps.auditSink, logger: deps.logger }
}

async function expireIn(env: GuestExpiryEnv, tx: OrgTx, now: Date): Promise<number> {
  await lockGuests(tx)
  const over = await tx.named('guests.expired')<{ id: string; guestId: string; projectId: string; specId: string | null; documentId: string | null }>`
    update org_guest_grants set ended_at = ${now} where org_id = ${tx.orgId} and guest_id is not null and ended_at is null and ends_at <= ${now}
    returning id, guest_id as "guestId", project_id as "projectId", spec_id as "specId", document_id as "documentId"`
  if (over.length === 0) return 0
  for (const g of over) {
    await recordSpecsEvent(tx, env.specs, {
      projectId: g.projectId,
      verb: 'specs.guest.access_ended',
      objectType: 'guest',
      objectId: g.guestId,
      ...(g.specId ? { specId: g.specId } : {}),
      ...(g.documentId ? { documentId: g.documentId } : {}),
      source: 'system',
      actorUserId: null,
      data: { project_id: g.projectId, grant_id: g.id, reason: 'expired' },
    })
  }
  await endEmptyStays(env, tx, 'expired', now, null)
  await notifyOrgRightsChanged(tx)
  return over.length
}

/** Every access whose last day is over, in every organisation. */
export async function expireGuests(env: GuestExpiryEnv): Promise<{ ended: number; failed: number }> {
  const out = { ended: 0, failed: 0 }
  const now = new Date(env.now())
  let after: string | null = null
  for (;;) {
    const orgs: Array<{ orgId: string }> = await env.db.system(
      'guests.expire',
      (tx) => tx.named('guests.expired_orgs')<{ orgId: string }>`
        select distinct org_id as "orgId" from org_guest_grants
        where guest_id is not null and ended_at is null and ends_at <= ${now} and (${after}::uuid is null or org_id > ${after}::uuid) order by org_id limit ${BATCH}`,
      { name: 'guests.expired_orgs' },
    )
    for (const { orgId } of orgs) {
      try {
        out.ended += await env.db.withOrg(orgId, (tx) => expireIn(env, tx, now), { name: 'guests.expire' })
      } catch (err) {
        // one organisation never keeps the others waiting; the next minute reads it again
        out.failed++
        env.logger.warn('Ending the accesses of guests that are over failed', { event: 'guests.expire_failed', org_id: orgId, err })
      }
    }
    if (orgs.length < BATCH) return out
    after = orgs[orgs.length - 1]!.orgId
  }
}

/** The daily tidying up (see the head of the file). */
export async function cleanupGuests(env: Pick<GuestExpiryEnv, 'db' | 'now'>): Promise<{ reads: number; invitations: number }> {
  const now = env.now()
  const before = new Date(now - INVITATION_KEPT_DAYS * DAY_MS)
  return env.db.system(
    'retention.sweep',
    async (tx) => {
      const [reads] = await tx.named('guests.reads_cleanup')<{ n: number }>`
        with gone as (delete from org_guest_reads where day < ${new Date(now - 2 * DAY_MS)}::date returning 1) select count(*)::int as n from gone`
      await tx.named('guests.invitation_grants_cleanup')`
        delete from org_guest_grants gr using guest_invitations i where i.org_id = gr.org_id and i.id = gr.invitation_id and gr.guest_id is null and i.expires_at < ${before}`
      const [invitations] = await tx.named('guests.invitations_cleanup')<{ n: number }>`
        with gone as (delete from guest_invitations where expires_at < ${before} returning 1) select count(*)::int as n from gone`
      return { reads: reads?.n ?? 0, invitations: invitations?.n ?? 0 }
    },
    { name: 'guests.cleanup' },
  )
}

export function registerGuestJobs(registry: JobRegistry, envOf: () => GuestExpiryEnv): void {
  if (!registry.has(GUEST_EXPIRY_JOB)) {
    registry.register(GUEST_EXPIRY_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 60 },
      maxAttempts: 1,
      async handler(_payload, ctx) {
        const done = await expireGuests({ ...envOf(), db: ctx.db, now: () => ctx.now().getTime() })
        if (done.ended > 0 || done.failed > 0) ctx.log.info('Accesses of guests ended with their last day', { event: 'guests.expired', ...done })
      },
    })
  }
  if (!registry.has(GUEST_CLEANUP_JOB)) {
    registry.register(GUEST_CLEANUP_JOB, {
      samplePayload: {},
      schedule: { everySeconds: 86_400 },
      maxAttempts: 3,
      async handler(_payload, ctx) {
        const done = await cleanupGuests({ db: ctx.db, now: () => ctx.now().getTime() })
        ctx.log.info('Old invitations of guests were deleted', { event: 'guests.cleaned_up', ...done })
      },
    })
  }
}
