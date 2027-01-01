/**
 * What members do about guests (SGN-2): invite, change and end what somebody may see, end the stay of one guest or of a
 * mail domain, and the organisation's settings; and how an invited person becomes a guest.
 *
 * - An invitation is like a member's (`../../modules/orgs/invitation-token.ts`): 32 random bytes of which only the
 *   SHA-256 is stored, 7 days, one use, and only for the invited address. Accepting one takes up every open invitation
 *   of the organisation for that address.
 * - Somebody who is a guest already gets a new document at once; somebody who has it already gets the new role and day.
 * - A stay that has nothing left to see ends. It keeps its row, so who had access stays known.
 * - Every change tells the open documents of the project (or the organisation) to look at their people's rights again.
 * - An access to a whole project (SGN-10) ends as a membership does: `leave.ts` has what follows from it.
 *
 * The changes of one organisation's guests run one at a time (an advisory lock), so the plan's limit and "at most one
 * grant of a person on a document" hold for two requests at once.
 */
import { forNobody, type Db, type OrgTx } from '@nexgile/db'
import { GUEST_LIMITS, isSpecPhase, type GuestGrantRole, type GuestInvitationAccepted, type GuestInvitationLookup, type GuestSettings } from '@nexgile/platform-client'
import type { AuditAction } from '../../audit/catalogue.ts'
import type { AuditEventInput, AuditSink } from '../../audit/sink.ts'
import { AuthzRefusal } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import { requireUnchanged } from '../../http/unchanged.ts'
import { toldAtStart } from '../../modules/orgs/last-day.ts'
import { INVITATION_TTL_MS, maskEmail, newInvitationToken } from '../../modules/orgs/invitation-token.ts'
import type { QuotaService } from '../../modules/usage/quotas.ts'
import { eventActor, recordSpecsEvent } from '../activity.ts'
import { notifyOrgRightsChanged, notifyRightsChanged } from '../collab/rights.ts'
import { limitReached, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { leaveProjects } from './leave.ts'
import { DAY_MS, dayOf, domainOf, guestsUsed, isWhole, lastDayOf, readGrant, readGuestSettings, requireEndDay, requireGuestAllowed, uuidArray } from './store.ts'
import { tellGuest, tellInviter, type GuestNotices } from './notices.ts'

export interface GuestsEnv {
  db: Db
  now: () => number
  specs: SpecsContext
  audit: AuditSink
  quotas: Pick<QuotaService, 'enforce'>
  notices: GuestNotices
}

/** The changes of an organisation's guests, one at a time. */
export async function lockGuests(tx: OrgTx): Promise<void> {
  await tx.named('guests.lock')`select pg_advisory_xact_lock(hashtextextended(${`guests:${tx.orgId}`}, 0))`
}

/** What is given: a spec, a document, the questions of one person of a set (SCP-6), or (none of them) the whole project (SGN-10). */
interface Target {
  specId: string | null
  documentId: string | null
  questionPersonId: string | null
}
const WHOLE: Target = { specId: null, documentId: null, questionPersonId: null }

/**
 * The live spec, or the live documents, of the project (404 for anything else). A knowledge note or a skill is nobody's to invite to, and
 * nobody is an Approver of pages that are not approved: they would be asked to approve and find no way to do it.
 */
async function requireTargets(tx: OrgTx, projectId: string, input: Pick<InviteInput, 'specId' | 'documentIds' | 'withArea' | 'wholeProject' | 'questionPersonId' | 'role'>): Promise<Target[]> {
  if (input.wholeProject) return [WHOLE]
  if (input.questionPersonId) return [{ ...WHOLE, questionPersonId: input.questionPersonId }]
  if (input.specId) {
    const rows = await tx.named('guests.spec')`select 1 from specs where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${input.specId} and deleted_at is null`
    if (rows.length === 0) throw new ApiError('not_found')
    return [{ ...WHOLE, specId: input.specId }]
  }
  const ids = input.documentIds ?? []
  const rows = await tx.named('guests.documents')<{ id: string; kind: string }>`
    select d.id, d.kind from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.id = any(${uuidArray(ids)}::uuid[]) and d.deleted_at is null
      and d.kind not in ('knowledge', 'skill') and (d.spec_id is null or s.deleted_at is null)`
  if (rows.length !== ids.length) throw new ApiError('not_found')
  const others = input.withArea ? ids.flatMap((id, i) => (rows.find((r) => r.id === id)?.kind === 'feature' ? [] : [{ path: `body.documentIds.${i}`, message: 'is not a feature' }])) : []
  if (others.length > 0) throw new ApiError('validation_failed', undefined, { details: others })
  if (input.role === 'approver' && !rows.some((r) => isSpecPhase(r.kind))) throw nothingToApprove()
  return ids.map((documentId) => ({ ...WHOLE, documentId }))
}

const nothingToApprove = () => new ApiError('validation_failed', undefined, { details: [{ path: 'body.role', message: 'cannot be Approver of documents that nobody approves: give the requirements, the design or the tasks of a spec, or the spec' }] })

const onTarget = (tx: OrgTx, projectId: string, t: Target) =>
  t.specId
    ? tx.fragment`gr.spec_id = ${t.specId}`
    : t.documentId
      ? tx.fragment`gr.document_id = ${t.documentId}`
      : t.questionPersonId
        ? tx.fragment`gr.question_person_id = ${t.questionPersonId}`
        : tx.fragment`gr.project_id = ${projectId} and gr.spec_id is null and gr.document_id is null and gr.question_person_id is null`

/** 422 `limit_reached` past the guests one document or spec, or one project as a whole, may have, open invitations counted. */
async function requireRoom(env: GuestsEnv, tx: OrgTx, projectId: string, target: Target): Promise<void> {
  const [row] = await tx.named('guests.on_target')<{ n: number }>`select count(*)::int as n from org_guest_grants gr where gr.org_id = ${tx.orgId} and gr.ended_at is null and gr.ends_at > now() and ${onTarget(tx, projectId, target)}`
  const [limit, max] = isWhole(target) ? (['guests_per_project', GUEST_LIMITS.perProject] as const) : (['guests_per_document', GUEST_LIMITS.perTarget] as const)
  if ((row?.n ?? 0) >= max) throw limitReached(env.specs, limit, max)
}

async function insertGrant(tx: OrgTx, g: { guestId: string | null; invitationId: string | null; projectId: string; target: Target; withArea: boolean; role: GuestGrantRole; endsAt: Date; by: string; at: Date }): Promise<void> {
  await tx.named('guests.grant_insert')`
    insert into org_guest_grants (id, org_id, guest_id, invitation_id, project_id, spec_id, document_id, with_area, question_person_id, role, ends_at, ending_told, created_by, created_at, confirmed_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${g.guestId}, ${g.invitationId}, ${g.projectId}, ${g.target.specId}, ${g.target.documentId}, ${g.withArea}, ${g.target.questionPersonId}, ${g.role}, ${g.endsAt}, ${toldAtStart(g.endsAt, g.at.getTime())}, ${g.by}, ${g.at}, ${g.at})`
}

export interface InviteInput {
  email: string
  specId?: string | undefined
  documentIds?: readonly string[] | undefined
  /** SGN-7: features, each with everything of its area. */
  withArea?: true | undefined
  /** SGN-10: a role on the whole project. */
  wholeProject?: true | undefined
  /** The person of a question set whose questions are given (SCP-6); the caller made it. */
  questionPersonId?: string | undefined
  role: GuestGrantRole
  endsOn?: string | undefined
  message?: string | undefined
  /** The comments that are there stay with the members (`keepComments` of the route). */
  keepComments?: true | undefined
}

/** `added`: they are a guest already, `userId`, and can open it now. `keptThreads`: with `keepComments`, how many comment threads only members read from now on. */
export type Invited = ({ result: 'added'; id: string; userId: string } | { result: 'invited'; id: string; token: string; expiresAt: Date }) & { keptThreads?: number }

/**
 * The comment threads on what is given become threads that only members read, before anybody comes who would read them. Left as
 * they are: a thread that a guest wrote in, and those of a document that a guest may open already, who has read them.
 */
async function keepComments(tx: OrgTx, projectId: string, input: Pick<InviteInput, 'specId' | 'documentIds' | 'withArea' | 'wholeProject'>): Promise<number> {
  const features = input.withArea ? uuidArray(input.documentIds ?? []) : '{}'
  const documents = await tx.named('guests.comments_given')<{ id: string }>`
    select d.id from spec_documents d
    where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.deleted_at is null and (${input.wholeProject === true}::boolean or d.spec_id = ${input.specId ?? null}::uuid
      or d.id = any(${uuidArray(input.documentIds ?? [])}::uuid[]) or d.id in (select guest_area_documents(${features}::uuid[])))
      and exists (select 1 from spec_comment_threads t where t.org_id = d.org_id and t.document_id = d.id and not t.members_only)`
  if (documents.length === 0) return 0
  const ids = uuidArray(documents.map((d) => d.id))
  const kept = await tx.named('guests.comments_kept')<{ id: string }>`
    update spec_comment_threads t set members_only = true
    where t.org_id = ${tx.orgId} and t.document_id = any(${ids}::uuid[]) and not t.members_only and t.document_id not in (select guests_reach(${ids}::uuid[]))
      and not exists (select 1 from spec_comments c join org_guests g on g.org_id = c.org_id and g.user_id = c.author_user_id and g.ended_at is null
        where c.org_id = t.org_id and c.thread_id = t.id and c.deleted_at is null)
    returning t.id`
  return kept.length
}

/** Give a person outside the organisation access to a spec or documents of the project, or a role on all of it, or to the questions they are asked. */
export async function inviteGuest(env: GuestsEnv, tx: OrgTx, actor: SpecsChangeActor, projectId: string, input: InviteInput): Promise<Invited> {
  const email = input.email.trim().toLowerCase()
  const now = new Date(env.now())
  const endsAt = requireEndDay(input.endsOn ?? dayOf(now.getTime() + GUEST_LIMITS.defaultDays * DAY_MS), now.getTime())
  await requireGuestAllowed(tx, email)
  const targets = await requireTargets(tx, projectId, input)
  const [member] = await tx.named('guests.member')`
    select 1 from memberships m join users u on u.id = m.user_id where m.org_id = ${tx.orgId} and u.deleted_at is null and lower(u.primary_email::text) = ${email}`
  if (member) throw new ApiError('conflict', 'This person is a member of your organisation: share the document with them, or add them to the project.', { details: { reason: 'already_member' } })
  await lockGuests(tx)
  const kept = input.keepComments ? { keptThreads: await keepComments(tx, projectId, input) } : {}

  const event = {
    projectId,
    verb: 'specs.guest.invited',
    ...(input.specId ? { specId: input.specId } : {}),
    ...(input.documentIds?.length === 1 ? { documentId: input.documentIds[0]! } : {}),
    ...eventActor(actor),
    meta: actor.meta,
  } as const
  const about = input.questionPersonId ? { questions: true as const } : input.specId ? { spec_id: input.specId } : input.wholeProject ? { whole_project: true as const } : { documents: targets.length }
  const data = { project_id: projectId, ...about, ...(input.withArea ? { with_area: true as const } : {}), role: input.role, ends_on: lastDayOf(endsAt), ...(kept.keptThreads ? { threads_kept: kept.keptThreads } : {}) }

  const [guest] = await tx.named('guests.of_address')<{ id: string; userId: string }>`
    select g.id, g.user_id as "userId" from org_guests g join users u on u.id = g.user_id
    where g.org_id = ${tx.orgId} and g.ended_at is null and u.deleted_at is null and u.email_verified and lower(u.primary_email::text) = ${email}`
  if (guest) {
    for (const target of targets) {
      const changed = await tx.named('guests.grant_again')`
        update org_guest_grants gr set role = ${input.role}, with_area = ${input.withArea === true}, ends_at = ${endsAt}, ending_told = ${toldAtStart(endsAt, now.getTime())},
          confirmed_at = ${now}, confirmed_by = ${actor.userId}, review_asked_at = null, paused_at = null
        where gr.org_id = ${tx.orgId} and gr.guest_id = ${guest.id} and gr.ended_at is null and ${onTarget(tx, projectId, target)} returning gr.id`
      if (changed.length > 0) continue
      await requireRoom(env, tx, projectId, target)
      await insertGrant(tx, { guestId: guest.id, invitationId: null, projectId, target, withArea: input.withArea === true, role: input.role, endsAt, by: actor.userId, at: now })
    }
    await recordSpecsEvent(tx, env.specs, { ...event, objectType: 'guest', objectId: guest.id, data: { ...data, added: true } })
    await notifyRightsChanged(tx, projectId)
    if (input.questionPersonId) await questionsAreOf(tx, input.questionPersonId, guest.userId)
    // the set tells them itself, with the number of its questions
    else await tellGuest(env.notices, tx, { guestUserId: guest.userId, by: actor.userId, projectId, specId: input.specId ?? null, documentIds: input.documentIds ?? [], wholeProject: input.wholeProject === true, role: input.role, at: now })
    return { result: 'added', id: guest.id, userId: guest.userId, ...kept }
  }

  // an invitation of the same address takes no second place in the plan
  const open = await tx.named('guests.open_invitations')<{ id: string }>`
    select id from guest_invitations where org_id = ${tx.orgId} and email = ${email} and accepted_at is null and revoked_at is null and expires_at > ${now}`
  if (open.length === 0) await env.quotas.enforce(tx, 'guests.max', { adding: 1 })
  for (const target of targets) {
    // the same document again: the new invitation says the role and the day
    await tx.named('guests.grant_replace')`
      update org_guest_grants gr set ended_at = ${now}, ended_by = ${actor.userId}
      where gr.org_id = ${tx.orgId} and gr.guest_id is null and gr.ended_at is null and ${onTarget(tx, projectId, target)}
        and gr.invitation_id in (select i.id from guest_invitations i where i.org_id = ${tx.orgId} and i.email = ${email} and i.accepted_at is null and i.revoked_at is null)`
    await requireRoom(env, tx, projectId, target)
  }
  await revokeEmptyInvitations(tx, now)
  const id = Bun.randomUUIDv7()
  const { token, hash } = newInvitationToken()
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS)
  await tx.named('guests.invitation_insert')`
    insert into guest_invitations (id, org_id, project_id, email, token_hash, message, invited_by, created_at, expires_at)
    values (${id}, ${tx.orgId}, ${projectId}, ${email}, ${Buffer.from(hash)}, ${input.message ?? null}, ${actor.userId}, ${now}, ${expiresAt})`
  for (const target of targets) await insertGrant(tx, { guestId: null, invitationId: id, projectId, target, withArea: input.withArea === true, role: input.role, endsAt, by: actor.userId, at: now })
  await recordSpecsEvent(tx, env.specs, { ...event, objectType: 'guest_invitation', objectId: id, data: { ...data, added: false } })
  return { result: 'invited', id, token, expiresAt, ...kept }
}

/** SCP-6: the person of a question set is this guest from now on and their address goes, unless they are asked in the set already. */
async function questionsAreOf(tx: OrgTx, personId: string, userId: string): Promise<void> {
  await tx.named('guests.question_person')`
    update question_set_people p set user_id = ${userId}, email = null where p.org_id = ${tx.orgId} and p.id = ${personId}
      and not exists (select 1 from question_set_people o where o.org_id = p.org_id and o.set_id = p.set_id and o.user_id = ${userId} and o.id <> p.id)`
}

/** SCP-6: whoever's access to their questions somebody took back at `at` is asked no more. */
async function stopAsking(tx: OrgTx, at: Date): Promise<void> {
  await tx.named('guests.questions_stop')`
    update question_set_people p set ended_at = ${at} where p.org_id = ${tx.orgId} and p.ended_at is null
      and exists (select 1 from org_guest_grants gr where gr.org_id = p.org_id and gr.question_person_id = p.id and gr.ended_at = ${at})`
}

/** The questions of a set are over for these people of it, or for all: their accesses, and the stays and invitations that gave nothing else, end. */
export async function endQuestionAccess(env: Pick<GuestsEnv, 'audit'>, tx: OrgTx, actor: SpecsChangeActor | null, which: { setId: string; personId?: string }, at: Date): Promise<void> {
  await lockGuests(tx)
  const rows = await tx.named('guests.questions_end')<{ guestId: string | null }>`
    update org_guest_grants gr set ended_at = ${at}, ended_by = ${actor?.userId ?? null} from question_set_people p
    where gr.org_id = ${tx.orgId} and p.org_id = gr.org_id and p.id = gr.question_person_id and p.set_id = ${which.setId} and (${which.personId ?? null}::uuid is null or p.id = ${which.personId ?? null}::uuid)
      and gr.ended_at is null returning gr.guest_id as "guestId"`
  if (rows.some((r) => r.guestId !== null)) await endEmptyStays(env, tx, 'ended', at, actor)
  if (rows.some((r) => r.guestId === null)) await revokeEmptyInvitations(tx, at)
}

/** An open invitation that gives nothing any more is withdrawn. */
async function revokeEmptyInvitations(tx: OrgTx, at: Date): Promise<number> {
  const rows = await tx.named('guests.invitations_empty')`
    update guest_invitations i set revoked_at = ${at}
    where i.org_id = ${tx.orgId} and i.accepted_at is null and i.revoked_at is null
      and not exists (select 1 from org_guest_grants gr where gr.org_id = i.org_id and gr.invitation_id = i.id and gr.guest_id is null and gr.ended_at is null)
    returning i.id`
  return rows.length
}

async function lockInvitation(tx: OrgTx, projectId: string, id: string): Promise<{ id: string; email: string; expiresAt: Date }> {
  await lockGuests(tx)
  const [row] = await tx.named('guests.invitation_lock')<{ id: string; email: string; expiresAt: Date }>`
    select id, email::text as email, expires_at as "expiresAt" from guest_invitations
    where org_id = ${tx.orgId} and project_id = ${projectId} and id = ${id} and accepted_at is null and revoked_at is null for update`
  if (!row) throw new ApiError('not_found')
  return row
}

/** A new link and 7 more days; the old link stops working. An access whose last day is over cannot be sent again. */
export async function resendInvitation(env: GuestsEnv, tx: OrgTx, actor: SpecsChangeActor, projectId: string, id: string): Promise<Invited & { result: 'invited' }> {
  const invitation = await lockInvitation(tx, projectId, id)
  const now = new Date(env.now())
  await requireGuestAllowed(tx, invitation.email)
  const live = await tx.named('guests.invitation_live')`select 1 from org_guest_grants where org_id = ${tx.orgId} and invitation_id = ${id} and guest_id is null and ended_at is null and ends_at > ${now}`
  if (live.length === 0) throw new ApiError('conflict', 'The last day of this access is over: invite them again with a new one.', { details: { reason: 'access_over' } })
  const others = await tx.named('guests.open_invitations')<{ id: string }>`
    select id from guest_invitations where org_id = ${tx.orgId} and email = ${invitation.email} and accepted_at is null and revoked_at is null and expires_at > ${now}`
  if (others.length === 0) await env.quotas.enforce(tx, 'guests.max', { adding: 1 })
  const { token, hash } = newInvitationToken()
  const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS)
  await tx.named('guests.invitation_resend')`update guest_invitations set token_hash = ${Buffer.from(hash)}, expires_at = ${expiresAt} where org_id = ${tx.orgId} and id = ${id}`
  await recordSpecsEvent(tx, env.specs, { projectId, verb: 'specs.guest.invitation_resent', objectType: 'guest_invitation', objectId: id, ...eventActor(actor), data: { project_id: projectId }, meta: actor.meta })
  return { result: 'invited', id, token, expiresAt }
}

export async function revokeInvitation(env: GuestsEnv, tx: OrgTx, actor: SpecsChangeActor, projectId: string, id: string): Promise<void> {
  await lockInvitation(tx, projectId, id)
  const now = new Date(env.now())
  await tx.named('guests.invitation_revoke')`update guest_invitations set revoked_at = ${now} where org_id = ${tx.orgId} and id = ${id}`
  await tx.named('guests.invitation_grants_end')`update org_guest_grants set ended_at = ${now}, ended_by = ${actor.userId} where org_id = ${tx.orgId} and invitation_id = ${id} and guest_id is null and ended_at is null`
  await stopAsking(tx, now)
  await recordSpecsEvent(tx, env.specs, { projectId, verb: 'specs.guest.invitation_revoked', objectType: 'guest_invitation', objectId: id, ...eventActor(actor), data: { project_id: projectId }, meta: actor.meta })
}

// ---- what a guest was given ----

/** Another role or last day for what a guest (or an invited person) was given. */
export async function updateGrant(env: GuestsEnv, tx: OrgTx, actor: SpecsChangeActor, projectId: string, id: string, patch: { role?: GuestGrantRole | undefined; endsOn?: string | undefined }): Promise<void> {
  await lockGuests(tx)
  const before = await readGrant(tx, id, projectId)
  if (!before) throw new ApiError('not_found')
  if (before.questionPersonId) throw new ApiError('conflict', 'This access ends with the last day of the questions: change it there.', { details: { reason: 'question_set' } })
  const endsAt = patch.endsOn ? requireEndDay(patch.endsOn, env.now()) : new Date(before.endsAt)
  const role = patch.role ?? before.role
  if (role === 'approver' && before.withArea) throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.role', message: 'cannot be Approver of a feature with everything of its area' }] })
  if (isWhole(before) ? role === 'approver' : role === 'editor') {
    throw new ApiError('validation_failed', undefined, { details: [{ path: 'body.role', message: isWhole(before) ? 'cannot be Approver of a whole project' : 'cannot be Editor of a spec or a document' }] })
  }
  if (role === 'approver' && role !== before.role && before.documentKind !== null && !isSpecPhase(before.documentKind)) throw nothingToApprove()
  const was = new Date(before.endsAt)
  if (role === before.role && endsAt.getTime() === was.getTime()) return
  // another last day: whoever gave the access is asked again before that one
  await tx.named('guests.grant_update')`
    update org_guest_grants set role = ${role}, ends_at = ${endsAt}, ending_told = case when ends_at = ${endsAt} then ending_told else ${toldAtStart(endsAt, env.now())}::smallint end where org_id = ${tx.orgId} and id = ${id}`
  await recordSpecsEvent(tx, env.specs, {
    projectId,
    verb: 'specs.guest.access_changed',
    objectType: before.guestId ? 'guest' : 'guest_invitation',
    objectId: (before.guestId ?? before.invitationId)!,
    ...(before.specId ? { specId: before.specId } : {}),
    ...(before.documentId ? { documentId: before.documentId } : {}),
    ...eventActor(actor),
    data: { project_id: projectId, grant_id: id, from: before.role, to: role, ends_on: lastDayOf(endsAt), ...(was.getTime() === endsAt.getTime() ? {} : { ended_on_before: lastDayOf(was) }) },
    meta: actor.meta,
  })
  await notifyRightsChanged(tx, projectId)
}

/**
 * SGN-10: an Owner or Admin of the project says that these accesses are still right. One that was paused because nobody said so gives
 * again what it gave, at once. The next question comes after the organisation's months, counted from now.
 */
export async function confirmGrants(env: GuestsEnv, tx: OrgTx, actor: SpecsChangeActor, projectId: string, ids: readonly string[]): Promise<{ confirmed: number; resumed: number }> {
  await lockGuests(tx)
  const now = new Date(env.now())
  const rows = await tx.named('guests.grants_confirm')<{ id: string; paused: boolean }>`
    update org_guest_grants gr set confirmed_at = ${now}, confirmed_by = ${actor.userId}, review_asked_at = null, paused_at = null
    from org_guest_grants o
    where o.id = gr.id and gr.org_id = ${tx.orgId} and gr.project_id = ${projectId} and gr.id = any(${uuidArray(ids)}::uuid[]) and gr.guest_id is not null and gr.ended_at is null
    returning gr.id, o.paused_at is not null as paused`
  // one that ended meanwhile: the list is an old one, and nothing of it was confirmed
  if (rows.length !== ids.length) throw new ApiError('not_found')
  const resumed = rows.filter((r) => r.paused).length
  await recordSpecsEvent(tx, env.specs, {
    projectId,
    verb: 'specs.guest.access_confirmed',
    objectType: 'spec_project',
    objectId: projectId,
    ...eventActor(actor),
    data: { project_id: projectId, grants: rows.length, resumed },
    meta: actor.meta,
  })
  if (resumed > 0) await notifyRightsChanged(tx, projectId)
  return { confirmed: rows.length, resumed }
}

/** Take back what a guest was given: their open page of it closes within seconds, and with nothing left the stay ends. */
export async function endGrant(env: GuestsEnv, tx: OrgTx, actor: SpecsChangeActor, projectId: string, id: string): Promise<void> {
  await lockGuests(tx)
  const grant = await readGrant(tx, id, projectId)
  if (!grant) throw new ApiError('not_found')
  const now = new Date(env.now())
  await tx.named('guests.grant_end')`update org_guest_grants set ended_at = ${now}, ended_by = ${actor.userId} where org_id = ${tx.orgId} and id = ${id}`
  if (grant.questionPersonId) await stopAsking(tx, now)
  await recordSpecsEvent(tx, env.specs, {
    projectId,
    verb: 'specs.guest.access_ended',
    objectType: grant.guestId ? 'guest' : 'guest_invitation',
    objectId: (grant.guestId ?? grant.invitationId)!,
    ...(grant.specId ? { specId: grant.specId } : {}),
    ...(grant.documentId ? { documentId: grant.documentId } : {}),
    ...eventActor(actor),
    data: { project_id: projectId, grant_id: id, reason: 'ended' },
    meta: actor.meta,
  })
  if (grant.guestId) {
    if (isWhole(grant)) await leaveProjects(env, tx, [{ guestId: grant.guestId, projectId }], now, actor)
    await endEmptyStays(env, tx, 'ended', now, actor)
  }
  else await revokeEmptyInvitations(tx, now)
  await notifyRightsChanged(tx, projectId)
}

type Doer = SpecsChangeActor | null

export function recordGuest<A extends Extract<AuditAction, `guest.${string}`>>(env: { audit: AuditSink }, tx: OrgTx, actor: Doer, action: A, target: { type: string; id: string }, details: AuditEventInput<A>['details']): Promise<void> {
  return env.audit.record(
    {
      orgId: tx.orgId,
      actor: actor ? { type: 'user', id: actor.userId } : { type: 'system', id: null },
      action,
      target,
      outcome: 'success',
      requestId: actor?.meta?.requestId ?? null,
      ip: actor?.meta?.ip ?? null,
      userAgent: actor?.meta?.userAgent ?? null,
      details,
    },
    tx,
  )
}

/** The stays that have nothing left to see end, with their reason. */
export async function endEmptyStays(env: Pick<GuestsEnv, 'audit'>, tx: OrgTx, reason: 'ended' | 'expired', at: Date, actor: Doer): Promise<number> {
  const rows = await tx.named('guests.stays_empty')<{ id: string }>`
    update org_guests g set ended_at = ${at}, end_reason = ${reason}, ended_by = ${actor?.userId ?? null}
    where g.org_id = ${tx.orgId} and g.ended_at is null
      and not exists (select 1 from org_guest_grants gr where gr.org_id = g.org_id and gr.guest_id = g.id and gr.ended_at is null)
    returning g.id`
  for (const r of rows) await recordGuest(env, tx, actor, 'guest.ended', { type: 'guest', id: r.id }, { reason })
  return rows.length
}

/** Somebody left the company, as its directory says: their stay as a guest ends, with the invitations to their addresses. */
export async function endGuestsOfPerson(env: Pick<GuestsEnv, 'audit' | 'now'>, tx: OrgTx, who: { userId: string | null; emails: readonly string[] }): Promise<void> {
  const [found] = await tx.named('guests.of_person')<{ ids: string[] }>`
    select coalesce(array_agg(id::text), '{}') as ids from (
      select id from org_guests where org_id = ${tx.orgId} and ended_at is null and user_id = ${who.userId}::uuid
      union all
      select id from guest_invitations where org_id = ${tx.orgId} and accepted_at is null and revoked_at is null
        and lower(email::text) in (select lower(value) from jsonb_array_elements_text(${JSON.stringify(who.emails)}::text::jsonb))) of_person`
  if (found && found.ids.length > 0) await endGuests(env, tx, null, { guestIds: found.ids })
}

/** End the stay of guests, by id or of a whole mail domain; a domain's open invitations are withdrawn with them. */
export async function endGuests(env: Pick<GuestsEnv, 'audit' | 'now'>, tx: OrgTx, actor: Doer, which: { guestIds?: readonly string[] | undefined; domain?: string | undefined }): Promise<{ ended: number; invitations: number }> {
  await lockGuests(tx)
  const now = new Date(env.now())
  const ids = which.guestIds ? uuidArray(which.guestIds) : null
  const domain = which.domain ?? null
  const rows = await tx.named('guests.end')<{ id: string }>`
    update org_guests set ended_at = ${now}, end_reason = 'ended', ended_by = ${actor?.userId ?? null}
    where org_id = ${tx.orgId} and ended_at is null and (${ids}::uuid[] is null or id = any(${ids}::uuid[])) and (${domain}::text is null or email_domain = ${domain}::text) returning id`
  if (rows.length > 0) {
    const over = await tx.named('guests.end_grants')<{ guestId: string; projectId: string; whole: boolean }>`
      update org_guest_grants set ended_at = ${now}, ended_by = ${actor?.userId ?? null} where org_id = ${tx.orgId} and ended_at is null and guest_id = any(${uuidArray(rows.map((r) => r.id))}::uuid[])
      returning guest_id as "guestId", project_id as "projectId", spec_id is null and document_id is null and question_person_id is null as whole`
    await leaveProjects(env, tx, over.filter((g) => g.whole), now, actor)
  }
  const invitations = await tx.named('guests.end_invitations')<{ id: string }>`
    update guest_invitations set revoked_at = ${now}
    where org_id = ${tx.orgId} and accepted_at is null and revoked_at is null and (id = any(${ids}::uuid[]) or lower(split_part(email::text, '@', 2)) = ${domain}::text) returning id`
  if (invitations.length > 0) await tx.named('guests.end_invitation_grants')`
    update org_guest_grants set ended_at = ${now}, ended_by = ${actor?.userId ?? null}
    where org_id = ${tx.orgId} and ended_at is null and guest_id is null and invitation_id = any(${uuidArray(invitations.map((r) => r.id))}::uuid[])`
  if (rows.length + invitations.length > 0) await stopAsking(tx, now)
  for (const r of rows) await recordGuest(env, tx, actor, 'guest.ended', { type: 'guest', id: r.id }, { reason: 'ended' })
  for (const r of invitations) await recordGuest(env, tx, actor, 'guest.invitation_withdrawn', { type: 'guest_invitation', id: r.id }, {})
  if (rows.length > 0) await notifyOrgRightsChanged(tx)
  return { ended: rows.length, invitations: invitations.length }
}

/** The organisation's rules for guests. A stay they shut out is not ended: it counts again when they let it in. */
export async function updateGuestSettings(env: GuestsEnv, tx: OrgTx, actor: SpecsChangeActor, next: { enabled: boolean; allowedDomains: readonly string[]; allowWithSso: boolean; reviewMonths?: number | undefined; agent?: boolean | undefined; agentAnswers?: number | undefined; expected?: Omit<GuestSettings, 'ssoEnforced'> | undefined }): Promise<GuestSettings> {
  await lockGuests(tx)
  const now = await readGuestSettings(tx)
  const { ssoEnforced: _, ...rules } = now
  requireUnchanged(next.expected, rules)
  const { reviewMonths = now.reviewMonths, agent = now.agent, agentAnswers = now.agentAnswers } = next
  const domains = [...next.allowedDomains].map((d) => d.toLowerCase()).sort()
  await tx.named('guests.settings_put')`
    insert into org_guest_settings (org_id, enabled, allowed_domains, allow_with_sso, review_months, ai_enabled, ai_answers, updated_by, updated_at)
    values (${tx.orgId}, ${next.enabled}, string_to_array(${domains.join(',')}, ','), ${next.allowWithSso}, ${reviewMonths}, ${agent}, ${agentAnswers}, ${actor.userId}, ${new Date(env.now())})
    on conflict (org_id) do update set enabled = excluded.enabled, allowed_domains = excluded.allowed_domains, allow_with_sso = excluded.allow_with_sso,
      review_months = excluded.review_months, ai_enabled = excluded.ai_enabled, ai_answers = excluded.ai_answers,
      updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  await recordGuest(env, tx, actor, 'guest.settings_changed', { type: 'organization', id: tx.orgId }, { enabled: next.enabled, domains: domains.length, allow_with_sso: next.allowWithSso, review_months: reviewMonths, agent, agent_answers: agentAnswers })
  // nobody is asked any more: what waits for an answer goes on, what was paused stays so until somebody says yes
  if (reviewMonths === 0) await tx.named('guests.review_off')`update org_guest_grants set review_asked_at = null where org_id = ${tx.orgId} and ended_at is null and review_asked_at is not null and paused_at is null`
  await notifyOrgRightsChanged(tx)
  return readGuestSettings(tx)
}

// ---- the invited person ----

interface FoundInvitation {
  id: string
  orgId: string
  orgName: string
  inviterName: string | null
  email: string
  message: string | null
  expiresAt: Date
}

/** Finds an open invitation by its token's hash (the system task `guests.lookup`); null when it is not open. */
export async function findOpenInvitation(env: Pick<GuestsEnv, 'db' | 'now'>, hash: Uint8Array): Promise<FoundInvitation | null> {
  const [row] = await env.db.system(
    'guests.lookup',
    (tx) => tx.named('guests.invitation_by_token')<FoundInvitation>`
      select i.id, i.org_id as "orgId", o.name as "orgName", u.display_name as "inviterName", i.email::text as email, i.message, i.expires_at as "expiresAt"
      from guest_invitations i join organizations o on o.id = i.org_id and o.deleted_at is null and o.suspended_at is null and o.key_locked_at is null left join users u on u.id = i.invited_by
      where i.token_hash = ${Buffer.from(hash)} and i.accepted_at is null and i.revoked_at is null and i.expires_at > ${new Date(env.now())}`,
    { name: 'guests.lookup' },
  )
  return row ?? null
}

async function ownEmail(tx: OrgTx, userId: string): Promise<{ email: string | null; verified: boolean }> {
  const [me] = await tx.named('guests.own_email')<{ email: string | null; verified: boolean }>`
    select primary_email::text as email, email_verified as verified from users where id = ${userId} and deleted_at is null`
  return me ?? { email: null, verified: false }
}

interface OpenGrant {
  role: GuestGrantRole
  endsAt: Date
  title: string
  whole: boolean
  /** SGN-7: a feature with everything under it. */
  area: boolean
  /** SCP-6: how many questions, for the ones of a set. */
  questions: number | null
}

/** What an open invitation gives; also to somebody who has a role on another project as a guest, which hides this one from them (SGN-10). */
async function invitationGrants(tx: OrgTx, invitationId: string, now: Date): Promise<OpenGrant[]> {
  return tx.named('guests.invitation_grants')<OpenGrant>`
    select gr.role, gr.ends_at as "endsAt", coalesce(d.title, s.title, q.title, p.name) as title, gr.spec_id is null and gr.document_id is null and gr.question_person_id is null as whole, gr.with_area as area,
      case when gr.question_person_id is not null then (select count(*)::int from question_asks a where a.org_id = gr.org_id and a.person_id = gr.question_person_id) end as questions
    from org_guest_grants gr join spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id left join spec_documents d on d.org_id = gr.org_id and d.id = gr.document_id left join specs s on s.org_id = gr.org_id and s.id = gr.spec_id
      left join question_set_people qp on qp.org_id = gr.org_id and qp.id = gr.question_person_id left join question_sets q on q.org_id = qp.org_id and q.id = qp.set_id
    where gr.org_id = ${tx.orgId} and gr.invitation_id = ${invitationId} and gr.guest_id is null and gr.ended_at is null and gr.ends_at > ${now} order by gr.created_at, gr.id`
}

/** What an invitation says to the person who opens it; what it is about only to the invited address. */
export async function lookupInvitation(env: Pick<GuestsEnv, 'db' | 'now'>, found: FoundInvitation, userId: string): Promise<GuestInvitationLookup> {
  return env.db.withOrg(
    found.orgId,
    async (tx) => {
      const me = await ownEmail(tx, userId)
      const emailMatches = me.verified && me.email?.toLowerCase() === found.email.toLowerCase()
      const grants = await forNobody(tx, () => invitationGrants(tx, found.id, new Date(env.now())))
      const first = grants[0]
      if (!first) throw new ApiError('not_found')
      return {
        orgName: found.orgName.slice(0, 200),
        inviterName: found.inviterName?.slice(0, 200) ?? null,
        ...(first.whole ? { wholeProject: true as const } : {}),
        ...(first.area ? { withArea: true as const } : {}),
        role: first.role,
        endsOn: lastDayOf(first.endsAt),
        expiresAt: new Date(found.expiresAt).toISOString(),
        emailMatches,
        message: emailMatches ? found.message : null,
        titles: emailMatches ? grants.map((g) => g.title.slice(0, 800)).slice(0, GUEST_LIMITS.documentsPerInvitation) : [],
        questions: first.questions,
      }
    },
    { userId, name: 'guests.lookup' },
  )
}

/** The document to open first: the one the current phase of a spec is about, else the first they were given. */
async function firstDocument(tx: OrgTx, userId: string, invitationId: string): Promise<string | null> {
  const [row] = await tx.named('guests.first_document')<{ id: string }>`
    select v.document_id as id from guest_documents(${userId}::uuid) v
    join org_guest_grants gr on gr.org_id = ${tx.orgId} and gr.invitation_id = ${invitationId} and gr.ended_at is null and (gr.document_id = v.document_id or gr.spec_id = v.spec_id)
    left join specs s on s.org_id = ${tx.orgId} and s.id = v.spec_id
    order by (s.workflow -> 'approvals' -> v.kind) is null and v.kind in ('requirements', 'bugfix', 'design', 'tasks') desc,
      array_position(array['requirements', 'bugfix', 'design', 'tasks', 'contract'], v.kind), gr.created_at, gr.id limit 1`
  return row?.id ?? null
}

/** SCP-6: the question set an invitation is about, or null. */
async function questionsOf(tx: OrgTx, invitationId: string): Promise<string | null> {
  const [row] = await tx.named('guests.question_set')<{ id: string }>`
    select p.set_id as id from org_guest_grants gr join question_set_people p on p.org_id = gr.org_id and p.id = gr.question_person_id
    where gr.org_id = ${tx.orgId} and gr.invitation_id = ${invitationId} and gr.ended_at is null order by gr.created_at, gr.id limit 1`
  return row?.id ?? null
}

/** The invited person becomes a guest, with everything the organisation's open invitations for their address give. */
export async function acceptInvitation(env: GuestsEnv, actor: SpecsChangeActor, found: FoundInvitation): Promise<GuestInvitationAccepted> {
  return env.db.withOrg(
    found.orgId,
    async (tx) => {
      const me = await ownEmail(tx, actor.userId)
      // a role on one project (SGN-10) hides the others from them, also those that the next of their invitations is about
      return forNobody(tx, () => accept(env, tx, actor, found, me))
    },
    { userId: actor.userId, name: 'guests.accept' },
  )
}

async function accept(env: GuestsEnv, tx: OrgTx, actor: SpecsChangeActor, found: FoundInvitation, me: { email: string | null; verified: boolean }): Promise<GuestInvitationAccepted> {
  await lockGuests(tx)
  const now = new Date(env.now())
  const open = await tx.named('guests.accept_lock')<{ id: string; email: string; invitedBy: string | null }>`
    select id, email::text as email, invited_by as "invitedBy" from guest_invitations
    where org_id = ${tx.orgId} and email = ${found.email} and accepted_at is null and revoked_at is null and expires_at > ${now} order by created_at, id for update`
  const invitation = open.find((i) => i.id === found.id)
  const [org] = await tx.named('guests.accept_org')<{ slug: string }>`select slug::text as slug from organizations where id = ${tx.orgId} and deleted_at is null and key_locked_at is null and suspended_at is null`
  if (!invitation || !org) throw new ApiError('not_found')
  const target = { org_id: tx.orgId, invitation_id: found.id }
  if (!me.verified || !me.email) {
    throw new AuthzRefusal('guest_invitation.accept', 'email_unverified', 'forbidden', { message: 'Verify your email address to accept this invitation.', details: { reason: 'email_unverified' }, target })
  }
  if (me.email.toLowerCase() !== found.email.toLowerCase()) {
    throw new AuthzRefusal('guest_invitation.accept', 'email_mismatch', 'forbidden', {
      message: 'This invitation is for another email address.',
      details: { reason: 'email_mismatch', invitedEmail: maskEmail(found.email) },
      target,
    })
  }
  const member = await tx.named('guests.accept_member')`select 1 from memberships where org_id = ${tx.orgId} and user_id = ${actor.userId}`
  if (member.length > 0) throw new ApiError('conflict', 'You are already a member of this organisation.', { details: { reason: 'already_member', orgId: tx.orgId } })
  await requireGuestAllowed(tx, found.email)

  const [stay] = await tx.named('guests.accept_stay')<{ id: string }>`select id from org_guests where org_id = ${tx.orgId} and user_id = ${actor.userId} and ended_at is null`
  const guestId = stay?.id ?? Bun.randomUUIDv7()
  if (!stay) await tx.named('guests.insert')`
    insert into org_guests (id, org_id, user_id, email_domain, invited_by, created_at, last_seen_at) values (${guestId}, ${tx.orgId}, ${actor.userId}, ${domainOf(found.email)}, ${invitation.invitedBy}, ${now}, ${now})`
  const ids = uuidArray(open.map((i) => i.id))
  // two invitations about one document, or one they have already: the newest says the role and the day
  const grants = await tx.named('guests.accept_grants')<Target & { id: string; projectId: string; invitationId: string }>`
    select id, project_id as "projectId", invitation_id as "invitationId", spec_id as "specId", document_id as "documentId", question_person_id as "questionPersonId" from org_guest_grants
    where org_id = ${tx.orgId} and invitation_id = any(${ids}::uuid[]) and guest_id is null and ended_at is null order by created_at, id`
  for (const g of grants) {
    await tx.named('guests.accept_replaces')`
      update org_guest_grants gr set ended_at = ${now} where gr.org_id = ${tx.orgId} and gr.guest_id = ${guestId} and gr.ended_at is null
        and ${onTarget(tx, g.projectId, g)}`
    await tx.named('guests.accept_grant')`update org_guest_grants set guest_id = ${guestId} where org_id = ${tx.orgId} and id = ${g.id}`
    if (g.questionPersonId) await questionsAreOf(tx, g.questionPersonId, actor.userId)
  }
  await tx.named('guests.accept_close')`update guest_invitations set accepted_at = ${now}, accepted_by = ${actor.userId} where org_id = ${tx.orgId} and id = any(${ids}::uuid[])`
  await recordGuest(env, tx, actor, 'guest.accepted', { type: 'guest', id: guestId }, { invitations: open.length, again: stay !== undefined })
  await tellInviter(env.notices, tx, { guestId, guestUserId: actor.userId, invitedBy: invitation.invitedBy, invitationId: found.id })
  const whole = grants.find((g) => g.invitationId === found.id && isWhole(g))
  const [project] = whole ? await tx.named('guests.accept_project')<{ key: string }>`select key from spec_projects where org_id = ${tx.orgId} and id = ${whole.projectId}` : []
  return { orgId: tx.orgId, orgSlug: org.slug, documentId: await firstDocument(tx, actor.userId, found.id), ...(project ? { projectKey: project.key } : {}), questionSetId: await questionsOf(tx, found.id) }
}

export { guestsUsed }
