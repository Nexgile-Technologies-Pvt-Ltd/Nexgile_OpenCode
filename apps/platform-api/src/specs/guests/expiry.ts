/**
 * Accesses that are over (SGN-2, the worker): `guests.expire` runs every minute. An access whose last day has passed
 * gives nothing from that moment (`guest_documents()` asks the clock); the job writes that it ended, ends the stays that
 * have nothing left, and has the open documents look at their people's rights, so an open page closes. With a role on a whole
 * project (SGN-10) their tokens stop and what they looked after is listed (`leave.ts`). The same job ends the memberships whose
 * last day is over (`../../modules/orgs/ending.ts`), asks before the end of either, tells of the last days of a step of the setup
 * that a colleague has (`../../modules/setup-handovers/ending.ts`), and has the projects' Owners confirm their guests (`review.ts`): one organisation after the other, each in a transaction of its own. Once a day,
 * `guests.cleanup` deletes the notes of who read what on which day (the audit log keeps them), and every invitation 7
 * days after its link stopped working, as `privacy.retention` does with members' invitations.
 */
import type { Db, OrgTx } from '@nexgile/db'
import type { AuditSink } from '../../audit/sink.ts'
import type { AppDeps } from '../../http/deps.ts'
import type { JobRegistry } from '../../jobs/registry.ts'
import { askBeforeMembershipEnds, endMemberships } from '../../modules/orgs/ending.ts'
import { handoverEndsSoon, tellBeforeHandoversEnd } from '../../modules/setup-handovers/ending.ts'
import type { OrgLimits } from '../../modules/orgs/store.ts'
import type { Notifier } from '../../notifications/notify.ts'
import type { Logger } from '../../observability/logger.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { notifyOrgRightsChanged } from '../collab/rights.ts'
import { leaveProjects } from './leave.ts'
import { endEmptyStays, lockGuests } from './service.ts'
import { askBeforeEnd, askNow, askToConfirm, pauseBefore, pauseUnconfirmed, reviewDue } from './review.ts'
import { DAY_MS, isWhole } from './store.ts'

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
  notifier: Notifier
  orgs: OrgLimits
  logger: Pick<Logger, 'warn'>
}

export function guestExpiryEnv(deps: AppDeps): GuestExpiryEnv {
  return { db: deps.db, now: deps.now, specs: { audit: deps.auditSink, onActivityJob: (subscriber) => deps.metrics.specsActivityJobsEnqueued.inc({ subscriber }) }, audit: deps.auditSink, notifier: deps.notifier, orgs: deps.config.orgs, logger: deps.logger }
}

async function expireIn(env: GuestExpiryEnv, tx: OrgTx, now: Date): Promise<number> {
  await lockGuests(tx)
  const over = await tx.named('guests.expired')<{ id: string; guestId: string; projectId: string; specId: string | null; documentId: string | null; questionPersonId: string | null }>`
    update org_guest_grants set ended_at = ${now} where org_id = ${tx.orgId} and guest_id is not null and ended_at is null and ends_at <= ${now}
    returning id, guest_id as "guestId", project_id as "projectId", spec_id as "specId", document_id as "documentId", question_person_id as "questionPersonId"`
  if (over.length === 0) return 0
  await leaveProjects(env, tx, over.filter(isWhole), now, null)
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

/** What one organisation has to do this minute, in the order it is done. */
const STEPS: ReadonlyArray<{ name: 'ended' | 'asked' | 'reviews' | 'paused' | 'members' | 'membersAsked' | 'steps'; run(env: GuestExpiryEnv, tx: OrgTx, now: Date): Promise<number> }> = [
  { name: 'ended', run: expireIn },
  { name: 'members', run: (env, tx, now) => endMemberships(env, tx, now) },
  { name: 'asked', run: askBeforeEnd },
  { name: 'membersAsked', run: (env, tx, now) => askBeforeMembershipEnds(env, tx, now) },
  { name: 'steps', run: tellBeforeHandoversEnd },
  { name: 'paused', run: pauseUnconfirmed },
  { name: 'reviews', run: askToConfirm },
]
/** How many of each; what there was nothing of is left out, but for the first and the last. */
export type EndingCounts = { ended: number; failed: number } & Partial<Record<(typeof STEPS)[number]['name'], number>>

/** Every access and membership whose last day is over or near, and every review that is due, in every organisation. */
export async function expireGuests(env: GuestExpiryEnv): Promise<EndingCounts> {
  const out: EndingCounts = { ended: 0, failed: 0 }
  const now = new Date(env.now())
  let after: string | null = null
  for (;;) {
    const orgs: Array<{ orgId: string }> = await env.db.system(
      'guests.expire',
      (tx) => tx.named('guests.expired_orgs')<{ orgId: string }>`
        select distinct o."orgId" from (
          select gr.org_id as "orgId" from org_guest_grants gr join spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id
          left join org_guest_settings s on s.org_id = gr.org_id
          where gr.guest_id is not null and gr.ended_at is null and (gr.ends_at <= ${now} or (gr.question_person_id is null and (${askNow(tx, now, tx.fragment`gr`)}
            or (p.archived_at is null and gr.paused_at is null and (gr.review_asked_at < ${pauseBefore(now)} or (gr.review_asked_at is null and ${reviewDue(tx, now)}))))))
          union all
          select m.org_id from memberships m where m.ends_at is not null and (m.ends_at <= ${now} or ${askNow(tx, now, tx.fragment`m`)})
          union all
          select h.org_id from setup_handovers h where ${handoverEndsSoon(tx, now, tx.fragment`h`)}) o
        where ${after}::uuid is null or o."orgId" > ${after}::uuid order by o."orgId" limit ${BATCH}`,
      { name: 'guests.expired_orgs' },
    )
    for (const { orgId } of orgs) {
      for (const step of STEPS) {
        try {
          const n = await env.db.withOrg(orgId, (tx) => step.run(env, tx, now), { name: 'guests.expire' })
          if (n > 0) out[step.name] = (out[step.name] ?? 0) + n
        } catch (err) {
          // one organisation, or one of its steps, never keeps the others waiting; the next minute reads it again
          out.failed++
          env.logger.warn('Ending the accesses that are over failed', { event: 'guests.expire_failed', org_id: orgId, step: step.name, err })
        }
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
        if (Object.values(done).some((n) => n > 0)) ctx.log.info('Accesses that are over ended, and people were asked about those that end soon', { event: 'guests.expired', ...done })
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
