/**
 * Guests of a project in the web app (SGN-2.2, docs/specs/guests.md), without React: what an invitation says the
 * person will see, the days it can have, the rows' words, and the sentence of each refusal.
 */
import { GUEST_LIMITS, GUEST_PROJECT_ROLES, GUEST_ROLES, isSpecPhase, type GuestEntry, type GuestGrant, type GuestGrantRole } from '@nexgile/platform-client'
import { codeOf, detailString, invalidFields, isHandledBySession, reasonOf } from '../../shell/errors'
import { nameInWhole } from '../by-name'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export const GUESTS_FLAG = 'specs.guests'
/** SGN-10: roles on a whole project, and members with a last day. */
export const PROJECT_GUESTS_FLAG = 'specs.project_guests'

type Translate = (key: string, values?: Record<string, string | number>) => string

/** What an invitation gives: one document, chosen ones of a spec, a spec with every document it has and gets, one feature or several with everything under them (SGN-7), or all of the project (SGN-10). */
export type InviteWhat =
  | { kind: 'project' }
  | { kind: 'document'; title: string }
  | { kind: 'documents'; count: number; specTitle: string }
  | { kind: 'spec'; title: string }
  | { kind: 'feature'; title: string }
  | { kind: 'features'; count: number }

export const WILL_SEE_KEYS: Readonly<Record<GuestGrantRole, string>> = {
  approver: 'specs.guests.invite.will.approver',
  commenter: 'specs.guests.invite.will.commenter',
  viewer: 'specs.guests.invite.will.viewer',
  editor: 'specs.guests.invite.will.editor',
}

/**
 * The roles an access may have: an Editor works on a whole project, an Approver decides about a spec or the text of one of its
 * phases. An access from before that rule keeps the role it has (`role`).
 */
export function rolesOf(what: { wholeProject?: boolean | undefined; withArea?: boolean | undefined; document?: Pick<NonNullable<GuestGrant['document']>, 'kind'> | null | undefined; role?: GuestGrantRole | undefined }): readonly GuestGrantRole[] {
  if (what.wholeProject) return GUEST_PROJECT_ROLES
  const isApproved = !what.withArea && (!what.document || isSpecPhase(what.document.kind))
  return GUEST_ROLES.filter(role => role !== 'approver' || isApproved || (!what.withArea && what.role === 'approver'))
}

function seen(t: Translate, what: InviteWhat): string {
  switch (what.kind) {
    case 'project':
      return t('specs.guests.invite.what.project')
    case 'spec':
      return t('specs.guests.invite.what.spec', { title: what.title })
    case 'feature':
      return t('specs.guests.invite.what.feature', { title: what.title })
    case 'features':
      return t('specs.guests.invite.what.features', { count: what.count })
    case 'document':
      return t('specs.guests.invite.what.document', { title: what.title })
    case 'documents':
      return t('specs.guests.invite.what.documents', { count: what.count, title: what.specTitle })
  }
}

/** The one sentence of the dialog: what the person will see, until when, and what they can do. */
export function willSee(t: Translate, role: GuestGrantRole, what: InviteWhat, date: string): string {
  return t(WILL_SEE_KEYS[role], { what: seen(t, what), date })
}

const DAY_MS = 86_400_000

/** A day (`2027-03-23`) of UTC, as the server counts them. */
export function dayOf(at: number): string {
  return new Date(at).toISOString().slice(0, 10)
}

/** The first, the usual and the last day an access may end on. */
export function endDays(now: number): { min: string; usual: string; max: string } {
  return { min: dayOf(now), usual: dayOf(now + GUEST_LIMITS.defaultDays * DAY_MS), max: dayOf(now + GUEST_LIMITS.maxDays * DAY_MS) }
}

export type EndFault = 'required' | 'over' | 'tooLate'
export const END_FAULT_KEYS: Readonly<Record<EndFault, string>> = {
  required: 'specs.guests.invite.endsOnRequired',
  over: 'specs.guests.invite.endsOnOver',
  tooLate: 'specs.guests.invite.endsOnTooLate',
}

/** What is wrong with a last day; undefined for one the server takes. */
export function endFault(value: string, now: number): EndFault | undefined {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.parse(`${value}T00:00:00Z`) : NaN
  // a day the month does not have reads as one of the next month
  if (!Number.isFinite(at) || dayOf(at) !== value) return 'required'
  const { min, max } = endDays(now)
  return value < min ? 'over' : value > max ? 'tooLate' : undefined
}

export interface GuestsProblem extends SpecsProblem {
  /** The field of the invitation the sentence belongs under. */
  at?: 'email' | 'endsOn'
}

/** Why an organisation has no guests now (`ProjectGuests.blocked`, `details.reason` of 403 `guest_not_allowed`). */
export const BLOCKED_KEYS: Readonly<Record<string, string>> = {
  off: 'specs.guests.blocked.off',
  sso: 'specs.guests.blocked.sso',
  personal_space: 'specs.guests.blocked.personalSpace',
}

/** The sentence of a refused invitation, change or end. */
export function guestsProblem(error: unknown): GuestsProblem {
  if (isHandledBySession(error)) return specsProblem(error)
  const code = codeOf(error)
  const reason = reasonOf(error)
  if (code === 'guest_not_allowed') return reason === 'domain' ? { key: 'specs.guests.errors.domain', at: 'email' } : { key: (reason && BLOCKED_KEYS[reason]) || 'specs.guests.errors.notAllowed' }
  if (code === 'conflict' && reason === 'already_member') return { key: 'specs.guests.errors.alreadyMember', at: 'email' }
  if (code === 'conflict' && reason === 'access_over') return { key: 'specs.guests.errors.accessOver' }
  if (code === 'limit_reached') return detailString(error, 'limit') === 'guests_per_project' ? { key: 'specs.guests.errors.limitPerProject', values: { max: GUEST_LIMITS.perProject } } : { key: 'specs.guests.errors.limitPerDocument', values: { max: GUEST_LIMITS.perTarget } }
  if (code === 'quota_exceeded') return { key: 'specs.guests.errors.limitOfPlan' }
  if (code === 'validation_failed') {
    const fields = invalidFields(error)
    if (fields.some(f => f.endsWith('email'))) return { key: 'web.settings.members.emailInvalid', at: 'email' }
    if (fields.some(f => f.endsWith('endsOn'))) return { key: 'specs.guests.invite.endsOnTooLate', at: 'endsOn' }
  }
  return specsProblem(error)
}

export const GUEST_STATE_KEYS: Readonly<Record<GuestEntry['state'], string>> = {
  invited: 'specs.guests.state.invited',
  invitation_over: 'specs.guests.state.invitationOver',
  active: 'specs.guests.state.active',
  ended: 'specs.guests.state.ended',
}

/** How a stay ended. */
export const GUEST_END_KEYS: Readonly<Record<NonNullable<GuestEntry['end']>, string>> = {
  ended: 'specs.guests.end.ended',
  expired: 'specs.guests.end.expired',
  member: 'specs.guests.end.member',
}

/** An invitation nobody accepted: it is sent again or withdrawn, and has no access to change. */
export function isInvitation(entry: Pick<GuestEntry, 'state'>): boolean {
  return entry.state === 'invited' || entry.state === 'invitation_over'
}

/** How a guest is called: their name, else their address, else the domain they came from. */
export function guestName(entry: Pick<GuestEntry, 'name' | 'email' | 'domain'>): string {
  return entry.name || entry.email || entry.domain
}

/** Whether the organisation takes no guests from an entry's mail domain any more: then they can open nothing, whatever their accesses say. */
export function domainShutOut(entry: Pick<GuestEntry, 'state' | 'domain'>, allowed: readonly string[]): boolean {
  return entry.state !== 'ended' && allowed.length > 0 && !allowed.includes(entry.domain)
}

/** The accesses of an entry that open this document: to it, or to the specification it belongs to. */
export function grantsFor(entry: GuestEntry, document: { documentId: string; specId: string | null }): GuestEntry {
  return { ...entry, grants: entry.grants.filter(grant => grant.document?.id === document.documentId || (grant.spec !== null && grant.spec.id === document.specId)) }
}

/** The accesses of these guests that somebody is to confirm, also those nobody confirmed in time (SGN-10). */
export function toConfirm(items: readonly GuestEntry[]): GuestGrant[] {
  return items.filter(entry => entry.state === 'active' && !entry.accountDeleted).flatMap(entry => entry.grants.filter(grant => !grant.over && (grant.confirmBy !== undefined || grant.pausedAt !== undefined)))
}

/** Until when **Extend** gives an access that is nearly over; null while it has more than two weeks. */
export function extendTo(grant: Pick<GuestGrant, 'endsOn'>, now: number): string | null {
  return grant.endsOn <= dayOf(now + GUEST_LIMITS.askDays[0] * DAY_MS) ? endDays(now).usual : null
}

/** What an access is to, inside a sentence: "this whole project" has no capital there. */
export function grantInSentence(t: Translate, grant: Parameters<typeof grantTitle>[1]): string {
  return grant.wholeProject ? t('specs.guests.invite.what.project') : grantTitle(t, grant)
}

/** What an access is to. */
export function grantTitle(t: Translate, grant: Pick<GuestGrant, 'spec' | 'document' | 'withArea' | 'wholeProject' | 'questions'>): string {
  if (grant.wholeProject) return t('specs.guests.grant.project')
  if (grant.questions) return t('specs.guests.grant.questions', { title: grant.questions.title })
  if (grant.spec) return t('specs.guests.grant.spec', { title: grant.spec.title })
  const document = grant.document
  if (!document) return ''
  if (grant.withArea) return t('specs.guests.grant.feature', { title: document.title })
  return document.specTitle && document.specTitle !== document.title ? nameInWhole(document.specTitle, document.title) : document.title
}
