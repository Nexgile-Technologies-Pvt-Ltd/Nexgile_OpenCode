/**
 * What is asked about the guests of a project (SGN-10), by the job of expiry.ts:
 *
 * - 14 days and 1 day before an access ends, whoever gave it is asked (`guest.access_ending`): extend it, or let it end. No answer
 *   means that it ends. When they may not manage the project's people any more, its Owners and Admins are asked.
 * - Every `review_months` of the organisation (3; 0: never) the Owners and Admins of a project are asked whether its guests are still
 *   right (`guest.review_due`). They have 14 days; then an access that nobody confirmed is paused: it gives nothing, and gives
 *   again what it gave as soon as one of them confirms it (`confirmGrants` of service.ts). Its last day stays what it was.
 *
 * Nobody is asked about an access to questions (SCP-6): the set they belong to has a last day and reminders of its own.
 */
import type { OrgTx, Tx } from '@nexgile/db'
import { GUEST_LIMITS } from '@nexgile/platform-client'
import { memberMay } from '../../authz/own-roles.ts'
import { askedNow, askNow, DAY_MS, dayOf, lastDayOf } from '../../modules/orgs/last-day.ts'
import { recordSpecsEvent } from '../activity.ts'
import { runsProjectRow } from '../authz.ts'
import { notifyOrgRightsChanged } from '../collab/rights.ts'
import { managersOf } from '../project-requests/people.ts'
import type { GuestExpiryEnv } from './expiry.ts'
import { lockGuests } from './service.ts'

export { askNow }

/** An access of which the question is older than this has had its days: they end with the day `confirmBy` says. */
export const pauseBefore = (now: Date): Date => new Date(Date.parse(`${dayOf(now.getTime())}T00:00:00.000Z`) - GUEST_LIMITS.reviewDays * DAY_MS)
export const confirmBy = (askedAt: Date): string => dayOf(new Date(askedAt).getTime() + GUEST_LIMITS.reviewDays * DAY_MS)

/** The SQL condition that the access `gr` is to be confirmed (settings `s`): not one that ends before anybody would have to answer. */
export const reviewDue = (tx: Pick<Tx, 'fragment'>, now: Date) =>
  tx.fragment`(coalesce(s.review_months, ${GUEST_LIMITS.reviewMonths}) > 0 and gr.ends_at > ${new Date(now.getTime() + GUEST_LIMITS.reviewDays * DAY_MS)}
    and coalesce(gr.confirmed_at, gr.created_at) + make_interval(months => coalesce(s.review_months, ${GUEST_LIMITS.reviewMonths})) <= ${now})`

export async function askBeforeEnd(env: GuestExpiryEnv, tx: OrgTx, now: Date): Promise<number> {
  await lockGuests(tx)
  const due = await tx.named('guests.ending')<{ guestId: string; projectId: string; endsAt: Date; told: 14 | 1; by: string | null }>`
    update org_guest_grants gr set ending_told = ${askedNow(tx, now, tx.fragment`gr`)} from spec_projects p
    where gr.org_id = ${tx.orgId} and p.org_id = gr.org_id and p.id = gr.project_id and p.archived_at is null
      and gr.guest_id is not null and gr.question_person_id is null and gr.ended_at is null and gr.ends_at > ${now} and ${askNow(tx, now, tx.fragment`gr`)}
    returning gr.guest_id::text as "guestId", gr.project_id::text as "projectId", gr.ends_at as "endsAt", gr.ending_told as told, gr.created_by::text as by`
  // several documents of one guest that end on one day are one question
  const asked = new Map(due.map((g) => [`${g.projectId}:${g.guestId}:${g.by}:${lastDayOf(g.endsAt)}:${g.told}`, g]))
  const managers = new Map<string, string[]>()
  for (const [key, g] of asked) {
    const people = managers.get(g.projectId) ?? (await managersOf(tx, g.projectId))
    managers.set(g.projectId, people)
    const [about] = await tx.named('guests.ending_about')<{ key: string; name: string | null; domain: string; manages: boolean }>`
      select p.key, left(u.display_name, 200) as name, g.email_domain as domain, exists (
        select 1 from memberships m left join spec_project_members pm on pm.org_id = m.org_id and pm.user_id = m.user_id and pm.project_id = p.id
        where m.org_id = p.org_id and m.user_id = ${g.by}::uuid and (${memberMay(tx, 'specs.manage')} or (${memberMay(tx, 'specs.work')} and ${runsProjectRow(tx)}))) as manages
      from spec_projects p join org_guests g on g.org_id = p.org_id and g.id = ${g.guestId} left join users u on u.id = g.user_id
      where p.org_id = ${tx.orgId} and p.id = ${g.projectId}`
    if (!about) continue
    await env.notifier.notify(tx, {
      type: 'guest.access_ending',
      orgId: tx.orgId,
      recipients: about.manages ? [g.by!] : people,
      payload: { projectId: g.projectId, projectKey: about.key, guestId: g.guestId, guestName: about.name, domain: about.domain, endsOn: lastDayOf(g.endsAt), days: g.told },
      dedupeKey: `guest.access_ending:${key}`,
    })
  }
  return due.length
}

/** Tells the people who manage each project's guests, once for each project. */
async function tellManagers(env: GuestExpiryEnv, tx: OrgTx, type: 'guest.review_due' | 'guest.access_paused', rows: ReadonlyArray<{ guestId: string; projectId: string; projectKey: string }>, now: Date): Promise<void> {
  for (const projectId of new Set(rows.map((r) => r.projectId))) {
    const of = rows.filter((r) => r.projectId === projectId)
    const about = { projectId, projectKey: of[0]!.projectKey, guests: new Set(of.map((r) => r.guestId)).size }
    const to = { orgId: tx.orgId, recipients: await managersOf(tx, projectId), dedupeKey: `${type}:${projectId}:${now.getTime()}` }
    if (type === 'guest.review_due') await env.notifier.notify(tx, { type, ...to, payload: { ...about, confirmBy: confirmBy(now) } })
    else await env.notifier.notify(tx, { type, ...to, payload: about })
  }
}

export async function askToConfirm(env: GuestExpiryEnv, tx: OrgTx, now: Date): Promise<number> {
  await lockGuests(tx)
  const due = await tx.named('guests.review_due')<{ guestId: string; projectId: string; projectKey: string }>`
    update org_guest_grants gr set review_asked_at = ${now} from spec_projects p join organizations o on o.id = p.org_id left join org_guest_settings s on s.org_id = p.org_id
    where gr.org_id = ${tx.orgId} and p.org_id = gr.org_id and p.id = gr.project_id and p.archived_at is null
      and gr.guest_id is not null and gr.question_person_id is null and gr.ended_at is null and gr.paused_at is null and gr.review_asked_at is null and ${reviewDue(tx, now)}
    returning gr.guest_id::text as "guestId", gr.project_id::text as "projectId", p.key as "projectKey"`
  await tellManagers(env, tx, 'guest.review_due', due, now)
  return due.length
}

export async function pauseUnconfirmed(env: GuestExpiryEnv, tx: OrgTx, now: Date): Promise<number> {
  await lockGuests(tx)
  const paused = await tx.named('guests.review_over')<{ id: string; guestId: string; projectId: string; projectKey: string; specId: string | null; documentId: string | null }>`
    update org_guest_grants gr set paused_at = ${now} from spec_projects p
    where gr.org_id = ${tx.orgId} and p.org_id = gr.org_id and p.id = gr.project_id and p.archived_at is null
      and gr.guest_id is not null and gr.question_person_id is null and gr.ended_at is null and gr.paused_at is null and gr.review_asked_at < ${pauseBefore(now)}
    returning gr.id, gr.guest_id::text as "guestId", gr.project_id::text as "projectId", p.key as "projectKey", gr.spec_id as "specId", gr.document_id as "documentId"`
  if (paused.length === 0) return 0
  for (const g of paused) {
    await recordSpecsEvent(tx, env.specs, {
      projectId: g.projectId,
      verb: 'specs.guest.access_paused',
      objectType: 'guest',
      objectId: g.guestId,
      ...(g.specId ? { specId: g.specId } : {}),
      ...(g.documentId ? { documentId: g.documentId } : {}),
      source: 'system',
      actorUserId: null,
      data: { project_id: g.projectId, grant_id: g.id },
    })
  }
  await tellManagers(env, tx, 'guest.access_paused', paused, now)
  await notifyOrgRightsChanged(tx)
  return paused.length
}
