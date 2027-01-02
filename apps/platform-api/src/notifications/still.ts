/**
 * Whether what a notification says still holds when its email or its message on a phone goes out, a moment or a night after it
 * was made: the person may still have it (`mayStillHave`), and what waited for them still waits (`goneSince`).
 */
import type { OrgTx } from '@nexgile/db'
import type { Authorizer } from '../authz/authorize.ts'
import { keptPayload, notificationTypeSpec, type NotificationPayload, type NotificationType } from './catalogue.ts'
import { guestReceives } from './guests.ts'
import { partMayReceive } from './parts.ts'

/** `guest`: the person is not a member but a guest of the organisation (SGN-2): the links are those of their own page. */
export type MayHave = { ok: true; guest: boolean } | { ok: false; reason: 'not_a_member' | 'no_access' }

/** A member who may see what it is about, or a guest to whom it was given. */
export async function mayStillHave(tx: OrgTx, authorizer: Pick<Authorizer, 'check' | 'checkGuest'>, userId: string, type: NotificationType, data: unknown): Promise<MayHave> {
  const spec = notificationTypeSpec(type)
  const [member] = await tx.named('notifications.still_member')<{ role: string }>`select role from memberships where org_id = ${tx.orgId} and user_id = ${userId} and (ends_at is null or ends_at > now())`
  if (!member) {
    const through = await guestReceives(tx, authorizer, userId, type, keptPayload(type, data))
    return through ? { ok: true, guest: through === 'document' } : { ok: false, reason: 'not_a_member' }
  }
  if (spec.resource) {
    const payload = keptPayload(type, data)
    const decision = await authorizer.check(tx, { kind: 'user', userId, sessionId: 'notifier' }, spec.resource.action, { orgId: tx.orgId, resource: spec.resource.of(payload as never, tx.orgId) })
    if (!decision.allow && !(await partMayReceive(tx, userId, type, payload))) return { ok: false, reason: 'no_access' }
  }
  return { ok: true, guest: false }
}

type Look = (tx: OrgTx, data: never, person: { userId: string | null; since: Date }) => Promise<string | null>
const look = <T extends NotificationType>(_type: T, fn: (tx: OrgTx, data: NotificationPayload<T>, person: { userId: string | null; since: Date }) => Promise<string | null>): Look => fn as Look

/** Somebody approved the phase in the person's name, or they did, or nobody's review is asked for any more. */
const approvedSince: Look = async (tx: OrgTx, data: { documentId: string }, person) => {
  const [row] = await tx.named('notifications.still_step')<{ done: boolean }>`
    select exists (select from spec_phase_approvals a where a.org_id = d.org_id and a.spec_id = d.spec_id and a.phase = d.kind and a.withdrawn_at is null
        and a.created_at > ${person.since} and (a.user_id = ${person.userId} or a.for_user_id = ${person.userId}))
      or (exists (select from spec_review_requests r where r.org_id = d.org_id and r.spec_id = d.spec_id and r.phase = d.kind)
        and not exists (select from spec_review_requests r where r.org_id = d.org_id and r.spec_id = d.spec_id and r.phase = d.kind and r.closed_at is null)) as done
    from spec_documents d where d.org_id = ${tx.orgId} and d.id = ${data.documentId}::uuid and d.deleted_at is null`
  return !row || row.done ? 'approved' : null
}

/** What waited, by the type that says that it waits. A type that is not here is over when the person has read it. */
const GONE: Partial<Record<NotificationType, Look>> = {
  // somebody has approved or rejected all of it since, or the run ended (QAL-1)
  'automations.run_waits': look('automations.run_waits', async (tx, { runId }) => {
    const [waits] = await tx.named('notifications.still_automation_call')<{ id: string }>`
      select id from automation_pending_calls where org_id = ${tx.orgId} and run_id = ${runId}::uuid and status = 'pending' limit 1`
    return waits ? null : 'nothing_waits'
  }),
  // the message tells of all that was suggested there in its window: somebody has decided the last one since (QAL-1)
  'specs.suggestion.proposed': look('specs.suggestion.proposed', async (tx, { documentId, reason }) => {
    if (reason !== 'proposed') return null
    const [waiting] = await tx.named('notifications.still_suggestion')<{ id: string }>`
      select id from spec_suggestions where org_id = ${tx.orgId} and document_id = ${documentId}::uuid and status = 'pending' and source <> 'person' limit 1`
    return waiting ? null : 'suggestions_decided'
  }),
  'join_request.made': look('join_request.made', async (tx, { requestId }) => {
    const [open] = await tx.named('notifications.still_join')`select 1 from join_requests where org_id = ${tx.orgId} and id = ${requestId}::uuid and decided_at is null`
    return open ? null : 'request_decided'
  }),
  'role_request.made': look('role_request.made', async (tx, { requestId }) => {
    const [open] = await tx.named('notifications.still_role')`select 1 from role_requests where org_id = ${tx.orgId} and id = ${requestId}::uuid and decided_at is null`
    return open ? null : 'request_decided'
  }),
  'automations.run_as_requested': look('automations.run_as_requested', async (tx, { automationId }, person) => {
    const [open] = await tx.named('notifications.still_run_as')`
      select 1 from automations where org_id = ${tx.orgId} and id = ${automationId}::uuid
        and (pending_run_as_user_id = ${person.userId} or (run_as_user_id = ${person.userId} and paused_reason is not null))`
    return open ? null : 'request_decided'
  }),
  'specs.review.requested': approvedSince,
  'specs.phase.step_opened': approvedSince,
  'specs.phase.step_reminder': approvedSince,
  'specs.change_request.waiting': look('specs.change_request.waiting', async (tx, { requestId }, person) => {
    const [open] = await tx.named('notifications.still_change')`
      select 1 from change_requests r where r.org_id = ${tx.orgId} and r.id = ${requestId}::uuid and r.state = 'in_review'
        and not exists (select from change_request_decisions d where d.org_id = r.org_id and d.request_id = r.id and d.created_at > ${person.since} and (d.user_id = ${person.userId} or d.for_user_id = ${person.userId}))`
    return open ? null : 'request_decided'
  }),
  'specs.project_request.received': look('specs.project_request.received', async (tx, { requestId }) => {
    const [open] = await tx.named('notifications.still_project_request')`select 1 from project_requests where org_id = ${tx.orgId} and id = ${requestId}::uuid and state = 'sent'`
    return open ? null : 'request_decided'
  }),
  'specs.standards.exception_requested': look('specs.standards.exception_requested', async (tx, { exceptionId }) => {
    const [open] = await tx.named('notifications.still_exception')`select 1 from design_standard_exceptions where org_id = ${tx.orgId} and id = ${exceptionId}::uuid and state = 'requested'`
    return open ? null : 'request_decided'
  }),
  'specs.recovery_run.areas_ready': look('specs.recovery_run.areas_ready', async (tx, { runId }) => {
    const [open] = await tx.named('notifications.still_recovery')`select 1 from recovery_runs where org_id = ${tx.orgId} and id = ${runId}::uuid and state = 'planned'`
    return open ? null : 'started'
  }),
  'skills.version.waits': look('skills.version.waits', async (tx, { skillId, version }) => {
    const [open] = await tx.named('notifications.still_skill')`select 1 from library_skill_versions where org_id = ${tx.orgId} and skill_id = ${skillId}::uuid and version = ${version} and review = 'pending'`
    return open ? null : 'reviewed'
  }),
  'plugins.version.waits': look('plugins.version.waits', async (tx, { pluginId }) => {
    const [open] = await tx.named('notifications.still_plugin')`select 1 from org_plugins where org_id = ${tx.orgId} and id = ${pluginId}::uuid and newest > coalesce(used, 0) and standing is distinct from 'forbidden'`
    return open ? null : 'reviewed'
  }),
  'studio.release.waits': look('studio.release.waits', async (tx, { releaseId }) => {
    const [open] = await tx.named('notifications.still_release')`select 1 from studio_releases where org_id = ${tx.orgId} and id = ${releaseId}::uuid and state in ('asked', 'approved')`
    return open ? null : 'reviewed'
  }),
  'studio.promotion.waits': look('studio.promotion.waits', async (tx, { promotionId }) => {
    const [open] = await tx.named('notifications.still_promotion')`select 1 from studio_promotions where org_id = ${tx.orgId} and id = ${promotionId}::uuid and state in ('asked', 'open')`
    return open ? null : 'reviewed'
  }),
  // somebody has decided about its newest version, or taken it back (#2215)
  'studio.library.waits': look('studio.library.waits', async (tx, { what, id }) => {
    const [open] = what === 'skill'
      ? await tx.named('notifications.still_kept')`select 1 from studio_text_versions where org_id = ${tx.orgId} and text_id = ${id}::uuid and state = 'waits' and version = (select max(version) from studio_text_versions where org_id = ${tx.orgId} and text_id = ${id}::uuid)`
      : what === 'table'
        ? await tx.named('notifications.still_kept')`select 1 from studio_decision_table_versions where org_id = ${tx.orgId} and table_id = ${id}::uuid and state = 'waits' and version = (select max(version) from studio_decision_table_versions where org_id = ${tx.orgId} and table_id = ${id}::uuid)`
        : await tx.named('notifications.still_kept')`select 1 from studio_store_versions where org_id = ${tx.orgId} and entry_id = ${id}::uuid and state = 'waiting'`
    return open ? null : 'reviewed'
  }),
  'studio.proposal.waits': look('studio.proposal.waits', async (tx, { what, at, projectId }) => {
    const [open] = what === 'set'
      ? await tx.named('notifications.still_proposal')`select 1 from studio_test_sets where org_id = ${tx.orgId} and project_id = ${projectId}::uuid and id::text = ${at} and asked_at is not null`
      : await tx.named('notifications.still_proposal')`
        select 1 from studio_judges j cross join lateral (select v.state from studio_judge_versions v where v.org_id = j.org_id and v.judge_id = j.id order by v.version desc limit 1) n where j.org_id = ${tx.orgId} and j.name = ${at} and n.state = 'waits'`
    return open ? null : 'reviewed'
  }),
  'studio.rules.waits': look('studio.rules.waits', async (tx, { number }) => {
    const [open] = await tx.named('notifications.still_rules')`select 1 from studio_content_rules where org_id = ${tx.orgId} and number = ${number} and state in ('asked', 'approved')`
    return open ? null : 'reviewed'
  }),
}

/** Why there is nothing to say any more, or null while there is. `since`: when the notification was made. */
export async function goneSince(tx: OrgTx, type: NotificationType, data: unknown, person: { userId: string | null; since: Date }): Promise<string | null> {
  return (await GONE[type]?.(tx, data as never, person)) ?? null
}
