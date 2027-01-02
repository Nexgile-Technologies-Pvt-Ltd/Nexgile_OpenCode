/**
 * Guests of an organisation, as its members keep them (SGN-2, docs/specs/guests.md): the settings, who may be invited
 * now, and the lists of guests and open invitations with what each may see. What a guest may see *now* is one rule in
 * the database (`guest_stay()`, `guest_documents()`, `../../authz/guest.ts`); nothing here decides it again.
 */
import type { OrgTx } from '@nexgile/db'
import { GUEST_LIMITS, type GUEST_BLOCKS, type GuestEntry, type GuestGrant, type GuestGrantRole, type GuestSettings } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { ApiError } from '../../http/errors.ts'
import { DAY_MS, dayOf, endsAtOf, lastDayOf } from '../../modules/orgs/last-day.ts'
import type { Cursor } from '../../modules/orgs/store.ts'
import { notArrived } from '../../notifications/email/not-arrived.ts'

export { DAY_MS, dayOf, endsAtOf, lastDayOf }

export const domainOf = (email: string): string => email.slice(email.lastIndexOf('@') + 1).toLowerCase()

/** A Postgres uuid[] literal (Bun binds a JS array as comma text). */
export function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!/^[0-9a-f-]{36}$/i.test(id)) throw new TypeError('guests: not an id')
  return `{${ids.join(',')}}`
}

// ---- settings ----

/** An organisation without a row has guests on, from every domain, and not beside an enforced sign-in. */
export async function readGuestSettings(tx: OrgTx): Promise<GuestSettings> {
  const [row] = await tx.named('guests.settings')<{ enabled: boolean | null; allowedDomains: string | null; allowWithSso: boolean | null; ssoEnforced: boolean; reviewMonths: number | null; agent: boolean | null; agentAnswers: number | null }>`
    select s.enabled, array_to_string(s.allowed_domains, ',') as "allowedDomains", s.allow_with_sso as "allowWithSso",
      s.review_months as "reviewMonths", s.ai_enabled as agent, s.ai_answers as "agentAnswers",
      exists (select 1 from org_identity_providers p where p.org_id = o.id and p.state = 'active' and p.enforced) as "ssoEnforced"
    from organizations o left join org_guest_settings s on s.org_id = o.id where o.id = ${tx.orgId}`
  return {
    enabled: row?.enabled ?? true,
    allowedDomains: (row?.allowedDomains ?? '').split(',').filter(Boolean),
    allowWithSso: row?.allowWithSso ?? false,
    ssoEnforced: row?.ssoEnforced ?? false,
    reviewMonths: row?.reviewMonths ?? GUEST_LIMITS.reviewMonths,
    agent: row?.agent ?? false,
    agentAnswers: row?.agentAnswers ?? GUEST_LIMITS.agentAnswers,
  }
}

export type GuestBlock = (typeof GUEST_BLOCKS)[number]

/** Why the organisation has no guests now, or null. */
export async function guestBlockOf(tx: OrgTx, settings: GuestSettings): Promise<GuestBlock | null> {
  const [org] = await tx.named('guests.org')<{ personal: boolean }>`select personal from organizations where id = ${tx.orgId}`
  if (org?.personal) return 'personal_space'
  if (!settings.enabled) return 'off'
  return settings.ssoEnforced && !settings.allowWithSso ? 'sso' : null
}

const BLOCKED_WORDS: Readonly<Record<GuestBlock, string>> = {
  off: 'Guests are turned off for this organisation.',
  sso: 'This organisation asks everyone to sign in through its own identity provider, and does not allow guests beside it.',
  personal_space: 'A personal space has no guests.',
}

/** 403 `guest_not_allowed` when the organisation has no guests now, or none from this mail domain (`details.reason`). */
export async function requireGuestAllowed(tx: OrgTx, email: string): Promise<void> {
  const settings = await readGuestSettings(tx)
  const block = await guestBlockOf(tx, settings)
  if (block) throw new ApiError('guest_not_allowed', BLOCKED_WORDS[block], { details: { reason: block } })
  if (settings.allowedDomains.length > 0 && !settings.allowedDomains.includes(domainOf(email))) {
    throw new ApiError('guest_not_allowed', 'This organisation has guests from the listed mail domains only.', { details: { reason: 'domain', domains: settings.allowedDomains } })
  }
}

// ---- how many ----

/** Current guests and addresses with an open invitation: what `guests.max` of the plan counts. */
export async function guestsUsed(tx: OrgTx, now: Date): Promise<number> {
  const [row] = await tx.named('guests.used')<{ n: number }>`
    select ((select count(*) from org_guests where org_id = ${tx.orgId} and ended_at is null)
      + (select count(distinct email) from guest_invitations where org_id = ${tx.orgId} and accepted_at is null and revoked_at is null and expires_at > ${now}))::int as n`
  return row?.n ?? 0
}

// ---- what a guest was given ----

interface GrantRow {
  id: string
  guestId: string | null
  invitationId: string | null
  projectId: string
  projectName: string
  specId: string | null
  specTitle: string | null
  documentId: string | null
  documentTitle: string | null
  documentKind: SpecDocumentKind | null
  /** SGN-7: the feature with everything of its area. */
  withArea: boolean
  /** SCP-6: the person of a question set whose questions were given, and that set. */
  questionPersonId: string | null
  setId: string | null
  setTitle: string | null
  role: GuestGrantRole
  endsAt: Date
  reviewAskedAt: Date | null
  pausedAt: Date | null
  /** The document, or the spec, was deleted. */
  deleted: boolean
}

const GRANTS = (tx: OrgTx) => tx.fragment`
  select gr.id, gr.guest_id as "guestId", gr.invitation_id as "invitationId", gr.project_id as "projectId", p.name as "projectName",
    coalesce(gr.spec_id, d.spec_id) as "specId", s.title as "specTitle", gr.document_id as "documentId", d.title as "documentTitle", d.kind as "documentKind",
    gr.with_area as "withArea", gr.question_person_id as "questionPersonId", q.id as "setId", q.title as "setTitle", gr.role, gr.ends_at as "endsAt", gr.review_asked_at as "reviewAskedAt", gr.paused_at as "pausedAt",
    (d.deleted_at is not null or s.deleted_at is not null) as "deleted"
  from org_guest_grants gr
  join spec_projects p on p.org_id = gr.org_id and p.id = gr.project_id
  left join spec_documents d on d.org_id = gr.org_id and d.id = gr.document_id
  left join specs s on s.org_id = gr.org_id and s.id = case when gr.spec_id is null then d.spec_id else gr.spec_id end
  left join question_set_people qp on qp.org_id = gr.org_id and qp.id = gr.question_person_id
  left join question_sets q on q.org_id = qp.org_id and q.id = qp.set_id`

const cut = (text: string | null, max: number) => (text ?? '').slice(0, max)

/** An access to the whole project (SGN-10) names neither a document nor a spec, nor somebody's questions (SCP-6). */
export const isWhole = (g: { documentId: string | null; specId: string | null; questionPersonId: string | null }): boolean => g.documentId === null && g.specId === null && g.questionPersonId === null

export function grantJson(g: GrantRow, now: number): GuestGrant {
  return {
    id: g.id,
    projectId: g.projectId,
    projectName: cut(g.projectName, 200),
    spec: g.documentId || !g.specId ? null : { id: g.specId, title: cut(g.specTitle, 800) },
    document: g.documentId ? { id: g.documentId, title: cut(g.documentTitle, 800), kind: g.documentKind!, specTitle: g.specTitle === null ? null : cut(g.specTitle, 800) } : null,
    ...(g.withArea ? { withArea: true as const } : {}),
    ...(isWhole(g) ? { wholeProject: true as const } : {}),
    questions: g.setId ? { setId: g.setId, title: cut(g.setTitle, 200) } : null,
    role: g.role,
    endsOn: lastDayOf(g.endsAt),
    over: new Date(g.endsAt).getTime() <= now,
    ...(g.reviewAskedAt && !g.pausedAt ? { confirmBy: dayOf(new Date(g.reviewAskedAt).getTime() + GUEST_LIMITS.reviewDays * DAY_MS) } : {}),
    ...(g.pausedAt ? { pausedAt: new Date(g.pausedAt).toISOString() } : {}),
    ...(g.deleted ? { deleted: true as const } : {}),
  }
}

/** A grant that stands, or null: of the project, when one is named. */
export async function readGrant(tx: OrgTx, id: string, projectId: string): Promise<GrantRow | null> {
  const [row] = await tx.named('guests.grant')<GrantRow>`${GRANTS(tx)} where gr.org_id = ${tx.orgId} and gr.id = ${id} and gr.project_id = ${projectId} and gr.ended_at is null`
  return row ?? null
}

// ---- the lists ----

interface EntryRow {
  id: string
  what: 'guest' | 'invitation'
  userId: string | null
  name: string | null
  /** Their account is deleted. */
  gone: boolean
  email: string | null
  domain: string
  invitedBy: string | null
  invitedByName: string | null
  since: Date
  sinceUs: string
  expiresAt: Date | null
  lastSeenAt: Date | null
  endedAt: Date | null
  end: 'ended' | 'expired' | 'member' | null
}

export interface GuestListQuery {
  state: 'current' | 'ended'
  /** What of one project (and one spec or document of it) they were given; the answer then holds only those grants. */
  projectId?: string | undefined
  specId?: string | undefined
  documentId?: string | undefined
  domain?: string | undefined
  /** One entry. */
  id?: string | undefined
  after?: Cursor | null
  limit: number
}

/** Guests and the open invitations, the newest first, one more than `limit` when there are more. */
export async function listGuestEntries(tx: OrgTx, q: GuestListQuery): Promise<EntryRow[]> {
  const given =
    q.projectId === undefined
      ? tx.fragment``
      : tx.fragment`and exists (
          select 1 from org_guest_grants gr where gr.org_id = ${tx.orgId} and gr.project_id = ${q.projectId} and gr.ended_at is null
            and (gr.guest_id = e.id or (gr.guest_id is null and gr.invitation_id = e.id))
            and (${q.specId ?? null}::uuid is null or gr.spec_id = ${q.specId ?? null}::uuid
              or gr.document_id in (select d.id from spec_documents d where d.org_id = ${tx.orgId} and d.spec_id = ${q.specId ?? null}::uuid))
            and (${q.documentId ?? null}::uuid is null or gr.document_id = ${q.documentId ?? null}::uuid
              or gr.spec_id = (select d.spec_id from spec_documents d where d.org_id = ${tx.orgId} and d.id = ${q.documentId ?? null}::uuid)))`
  const from = q.after ? tx.fragment`and (e.since, e.id) < ('epoch'::timestamptz + ${q.after.us}::bigint * interval '1 microsecond', ${q.after.id}::uuid)` : tx.fragment``
  return tx.named('guests.list')<EntryRow>`
    with e as (
      select g.id, 'guest' as what, g.user_id, u.display_name as name, u.deleted_at is not null as gone, u.primary_email::text as email, g.email_domain as domain, g.invited_by, g.created_at as since,
        null::timestamptz as expires_at, g.last_seen_at, g.ended_at, g.end_reason
      from org_guests g left join users u on u.id = g.user_id
      where g.org_id = ${tx.orgId} and (g.ended_at is not null) = ${q.state === 'ended'}
      union all
      select i.id, 'invitation', null::uuid, null, false, i.email::text, lower(split_part(i.email::text, '@', 2)), i.invited_by, i.created_at, i.expires_at, null, null, null
      from guest_invitations i
      where i.org_id = ${tx.orgId} and i.accepted_at is null and i.revoked_at is null and ${q.state === 'current'})
    select e.id, e.what, e.user_id::text as "userId", e.name, e.gone, e.email, e.domain, e.invited_by::text as "invitedBy", b.display_name as "invitedByName", e.since,
      (extract(epoch from e.since) * 1000000)::bigint::text as "sinceUs", e.expires_at as "expiresAt", e.last_seen_at as "lastSeenAt", e.ended_at as "endedAt", e.end_reason as "end"
    from e left join users b on b.id = e.invited_by
    where (${q.id ?? null}::uuid is null or e.id = ${q.id ?? null}::uuid) and (${q.domain ?? null}::text is null or e.domain = ${q.domain ?? null}::text) ${given} ${from}
    order by e.since desc, e.id desc limit ${q.limit + 1}`
}

/** The entries with what each may see: every grant that stands (an ended stay: what it had), or those of one project. */
export async function guestEntriesJson(tx: OrgTx, rows: readonly EntryRow[], now: number, projectId?: string): Promise<GuestEntry[]> {
  const guests = uuidArray(rows.filter((r) => r.what === 'guest').map((r) => r.id))
  const invitations = uuidArray(rows.filter((r) => r.what === 'invitation').map((r) => r.id))
  const grants = rows.length === 0 ? [] : await tx.named('guests.grants')<GrantRow>`
    ${GRANTS(tx)} left join org_guests g on g.org_id = gr.org_id and g.id = gr.guest_id
    where gr.org_id = ${tx.orgId} and (${projectId ?? null}::uuid is null or gr.project_id = ${projectId ?? null}::uuid)
      and (gr.guest_id = any(${guests}::uuid[]) or (gr.guest_id is null and gr.invitation_id = any(${invitations}::uuid[])))
      and (gr.ended_at is null or gr.ended_at >= g.ended_at)
    order by gr.created_at, gr.id`
  const lost = await notArrived(tx, 'guest.invitation_received', rows.filter((r) => r.what === 'invitation'))
  return rows.map((r) => ({
    id: r.id,
    state: r.what === 'guest' ? (r.endedAt ? 'ended' : 'active') : new Date(r.expiresAt!).getTime() <= now ? 'invitation_over' : 'invited',
    userId: r.userId,
    name: r.name?.slice(0, 200) ?? null,
    ...(r.gone ? { accountDeleted: true as const } : {}),
    email: r.email,
    domain: r.domain,
    invitedBy: r.invitedBy ? { userId: r.invitedBy, name: r.invitedByName?.slice(0, 200) ?? null } : null,
    since: new Date(r.since).toISOString(),
    invitationExpiresAt: r.expiresAt ? new Date(r.expiresAt).toISOString() : null,
    ...(lost.has(r.id) && { notArrived: true as const }),
    lastSeenAt: r.lastSeenAt ? new Date(r.lastSeenAt).toISOString() : null,
    endedAt: r.endedAt ? new Date(r.endedAt).toISOString() : null,
    end: r.end,
    grants: grants.filter((g) => (r.what === 'guest' ? g.guestId === r.id : g.guestId === null && g.invitationId === r.id)).slice(0, 200).map((g) => grantJson(g, now)),
  }))
}

/** One entry of the project's list, as the change that made it answers. */
export async function guestEntry(tx: OrgTx, id: string, projectId: string, now: number): Promise<GuestEntry> {
  const rows = await listGuestEntries(tx, { state: 'current', id, projectId, limit: 1 })
  const [entry] = await guestEntriesJson(tx, rows, now, projectId)
  if (!entry) throw new ApiError('not_found')
  return entry
}

/** The mail domains of the current guests and the open invitations, as the list has them, the most used first. */
export async function guestDomains(tx: OrgTx): Promise<Array<{ domain: string; guests: number }>> {
  return tx.named('guests.domains')<{ domain: string; guests: number }>`
    select e.domain, count(*)::int as guests from (
      select g.email_domain as domain from org_guests g where g.org_id = ${tx.orgId} and g.ended_at is null
      union all
      select lower(split_part(i.email::text, '@', 2)) from guest_invitations i where i.org_id = ${tx.orgId} and i.accepted_at is null and i.revoked_at is null) e
    group by e.domain order by count(*) desc, e.domain limit 100`
}

/** 422 for a last day that is over, or more than `GUEST_LIMITS.maxDays` away. */
export function requireEndDay(day: string, now: number): Date {
  const at = endsAtOf(day)
  if (at.getTime() <= now) throw new ApiError('validation_failed', 'The access must end today or later.', { details: [{ path: 'body.endsOn', message: 'is over' }] })
  if (at.getTime() > now + (GUEST_LIMITS.maxDays + 1) * DAY_MS) throw new ApiError('validation_failed', 'An access lasts at most a year.', { details: [{ path: 'body.endsOn', message: `must be at most ${GUEST_LIMITS.maxDays} days away` }] })
  return at
}
